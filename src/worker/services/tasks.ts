import type { Env, OrgRow } from '../env';
import { afterQuietHours, formatWhen, localDate, newId, orgSettings, recordError } from '../lib/util';
import { activityStmt } from './activity';
import { buildJobSms, publishJob, type JobRow, type RecipientSpec } from './dispatch';
import { notifyStaff, sendEmail } from './email';
import { backfillPrices, enqueue, LINK_PLACEHOLDER, queueStmt, reconcileAmbiguous, sweepOutbox } from './outbox';

type Ctx = { waitUntil(p: Promise<unknown>): void } | null;

export interface TaskInput { orgId: string; kind: string; jobId?: string | null; contractorId?: string | null; runAt: number; dedupeKey: string; payload?: unknown }

/** Durable scheduled action. dedupe_key is UNIQUE, so the same reminder can never be stored — or fire — twice. */
export function scheduleTaskStmt(env: Env, t: TaskInput): D1PreparedStatement {
  return env.DB.prepare(`INSERT OR IGNORE INTO scheduled_tasks (id, org_id, kind, job_id, contractor_id, run_at, dedupe_key, payload, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .bind(newId('tsk'), t.orgId, t.kind, t.jobId ?? null, t.contractorId ?? null, t.runAt, t.dedupeKey, t.payload ? JSON.stringify(t.payload) : null, Date.now());
}
export function cancelTasksStmt(env: Env, jobId: string, kinds: string[], contractorId?: string): D1PreparedStatement {
  const k = kinds.map(() => '?').join(',');
  return contractorId
    ? env.DB.prepare(`UPDATE scheduled_tasks SET status = 'canceled' WHERE job_id = ? AND status = 'pending' AND kind IN (${k}) AND contractor_id = ?`).bind(jobId, ...kinds, contractorId)
    : env.DB.prepare(`UPDATE scheduled_tasks SET status = 'canceled' WHERE job_id = ? AND status = 'pending' AND kind IN (${k})`).bind(jobId, ...kinds);
}

/** Upcoming-job reminders for one assigned contractor, at the organisation's configured lead times. */
export async function scheduleJobReminders(env: Env, org: OrgRow, job: JobRow, contractorId: string): Promise<void> {
  if (!job.scheduled_at || job.schedule_type !== 'specific') return;
  const t = Date.now();
  const stmts = orgSettings(org).reminders.job_upcoming_minutes
    .map((mins) => ({ mins, runAt: job.scheduled_at! - mins * 60_000 }))
    .filter((x) => x.runAt > t + 5 * 60_000)   // a reminder moments after accepting is noise
    .map((x) => scheduleTaskStmt(env, { orgId: org.id, kind: 'job_reminder', jobId: job.id, contractorId, runAt: x.runAt, dedupeKey: `remind:${job.id}:${contractorId}:${job.scheduled_at}:${x.mins}`, payload: { minutes: x.mins } }));
  if (stmts.length) await env.DB.batch(stmts);
}

interface TaskRow { id: string; org_id: string; kind: string; job_id: string | null; contractor_id: string | null; run_at: number; payload: string | null; attempts: number }

async function runTask(env: Env, ctx: Ctx, task: TaskRow): Promise<string> {
  const org = await env.DB.prepare(`SELECT * FROM organizations WHERE id = ?`).bind(task.org_id).first<OrgRow>();
  if (!org || org.status !== 'active') return 'org_inactive';
  const job = task.job_id ? await env.DB.prepare('SELECT * FROM jobs WHERE id = ? AND org_id = ?').bind(task.job_id, org.id).first<JobRow>() : null;
  const s = orgSettings(org);
  const t = Date.now();

  switch (task.kind) {
    case 'job_reminder': {
      if (!job || !['assigned', 'partially_filled', 'in_progress'].includes(job.status)) return 'job_not_active';
      const a = await env.DB.prepare(
        `SELECT a.id, a.recipient_id, c.phone FROM job_assignments a JOIN contractors c ON c.id = a.contractor_id
         WHERE a.job_id = ? AND a.contractor_id = ? AND a.status IN ('confirmed','needs_reconfirmation') AND c.sms_consent = 'granted'`,
      ).bind(job.id, task.contractor_id).first<{ id: string; recipient_id: string | null; phone: string | null }>();
      if (!a?.phone || !a.recipient_id) return 'not_assigned';
      // Quiet hours: defer, unless that would push the reminder past the job itself.
      const sendAfter = afterQuietHours(t, org.timezone, s.quiet_hours);
      if (sendAfter > t && job.scheduled_at && sendAfter >= job.scheduled_at) return 'skipped_quiet_hours';
      const q = queueStmt(env, { org, contractorId: task.contractor_id!, toPhone: a.phone, kind: 'reminder', body: await buildJobSms(env, org, job, 'reminder'), jobId: job.id, recipientId: a.recipient_id, dedupeKey: `task:${task.id}`, sendAfter: sendAfter > t ? sendAfter : 0 });
      await q.stmt.run();
      await enqueue(env, ctx, [q.id]);
      return 'queued';
    }
    case 'unfilled_alert': {
      if (!job || !['open', 'partially_filled'].includes(job.status)) return 'job_not_open';
      const pending = await env.DB.prepare(
        `SELECT r.id, r.contractor_id, c.phone FROM job_recipients r JOIN contractors c ON c.id = r.contractor_id
         WHERE r.job_id = ? AND r.response_status = 'pending' AND r.revoked_at IS NULL AND c.sms_consent = 'granted' AND c.phone IS NOT NULL`,
      ).bind(job.id).all<{ id: string; contractor_id: string; phone: string }>();
      const stmts: D1PreparedStatement[] = [activityStmt(env, { orgId: org.id, jobId: job.id, actorType: 'system', action: 'job.unfilled_alert', summary: `Still unfilled after ${s.reminders.unfilled_alert_minutes} minutes` })];
      const ids: string[] = [];
      if (s.reminders.renotify_pending) {
        const sendAfter = afterQuietHours(t, org.timezone, s.quiet_hours);
        for (const r of pending.results) {
          const q = queueStmt(env, { org, contractorId: r.contractor_id, toPhone: r.phone, kind: 'reminder', body: `TaskBuzz: Still available from ${org.name}: ${job.title}, ${formatWhen(job, true)}. Respond: ${LINK_PLACEHOLDER}`, jobId: job.id, recipientId: r.id, dedupeKey: `task:${task.id}:${r.id}`, sendAfter: sendAfter > t ? sendAfter : 0 });
          stmts.push(q.stmt); ids.push(q.id);
        }
      }
      await env.DB.batch(stmts);
      await enqueue(env, ctx, ids);
      await notifyStaff(env, org.id, job, 'job_unfilled_email', `Still unfilled: ${job.title}`,
        `"${job.title}" (${formatWhen(job)}) has not been filled yet. ${pending.results.length} contractor(s) have not responded.\n\nSend it to more contractors or adjust the job: ${env.APP_URL}/app/jobs/${job.id}`);
      return 'alerted';
    }
    case 'priority_wave': {
      if (!job || !['open', 'partially_filled'].includes(job.status) || !job.priority_spec) return 'job_not_open';
      const p = JSON.parse(job.priority_spec) as { spec: RecipientSpec };
      try {
        const res = await publishJob(env, ctx, org, job.id, { spec: p.spec, wave: 2, system: true });
        return `wave2:${res.recipients}`;
      } catch (err) {
        return `wave2_none:${err instanceof Error ? err.message : ''}`.slice(0, 120);
      }
    }
    case 'reconfirm_nudge': {
      if (!job || ['canceled', 'completed', 'expired'].includes(job.status)) return 'job_closed';
      const a = await env.DB.prepare(
        `SELECT a.recipient_id, c.phone, c.first_name, c.last_name FROM job_assignments a JOIN contractors c ON c.id = a.contractor_id
         WHERE a.job_id = ? AND a.contractor_id = ? AND a.status = 'needs_reconfirmation' AND c.sms_consent = 'granted'`,
      ).bind(job.id, task.contractor_id).first<{ recipient_id: string | null; phone: string | null; first_name: string; last_name: string }>();
      if (!a) return 'already_confirmed';
      if (a.phone && a.recipient_id) {
        const sendAfter = afterQuietHours(t, org.timezone, s.quiet_hours);
        const q = queueStmt(env, { org, contractorId: task.contractor_id!, toPhone: a.phone, kind: 'reminder', body: `TaskBuzz: Please confirm the updated details for "${job.title}" with ${org.name}: ${LINK_PLACEHOLDER}`, jobId: job.id, recipientId: a.recipient_id, dedupeKey: `task:${task.id}`, sendAfter: sendAfter > t ? sendAfter : 0 });
        await q.stmt.run();
        await enqueue(env, ctx, [q.id]);
      }
      await notifyStaff(env, org.id, job, 'job_unfilled_email', `Not yet reconfirmed: ${job.title}`, `${a.first_name} ${a.last_name} has not confirmed the updated details for "${job.title}".\n\n${env.APP_URL}/app/jobs/${job.id}`);
      return 'nudged';
    }
    case 'onboarding_reminder': {
      // Email only. We never text someone who has not consented.
      const c = await env.DB.prepare(`SELECT id, first_name, email, onboarding_status, archived_at FROM contractors WHERE id = ? AND org_id = ?`).bind(task.contractor_id, org.id)
        .first<{ id: string; first_name: string; email: string | null; onboarding_status: string; archived_at: number | null }>();
      if (!c || c.archived_at || c.onboarding_status !== 'invited' || !c.email) return 'not_applicable';
      const payload = JSON.parse(task.payload ?? '{}') as { url?: string };
      if (!payload.url) return 'no_link';
      await sendEmail(env, { to: c.email, fromName: org.name, subject: `Reminder: join ${org.name}'s contractor network`, text: `Hi ${c.first_name || 'there'},\n\n${org.name} invited you to receive job opportunities through TaskBuzz. It takes about a minute:\n${payload.url}\n\nIf you'd rather not, just ignore this email.` });
      return 'emailed';
    }
    default:
      return 'unknown_kind';
  }
}

export async function runDueTasks(env: Env, ctx: Ctx, limit = 50): Promise<number> {
  const t = Date.now();
  // Tasks left 'running' by a crashed invocation are released after 10 minutes.
  await env.DB.prepare(`UPDATE scheduled_tasks SET status = 'pending' WHERE status = 'running' AND started_at < ?`).bind(t - 600_000).run();
  const due = await env.DB.prepare(`SELECT id FROM scheduled_tasks WHERE status = 'pending' AND run_at <= ? ORDER BY run_at LIMIT ?`).bind(t, limit).all<{ id: string }>();
  let ran = 0;
  for (const { id } of due.results) {
    // Claim (pending → running) so overlapping cron invocations cannot run the same task twice.
    const task = await env.DB.prepare(`UPDATE scheduled_tasks SET status = 'running', started_at = ?, attempts = attempts + 1 WHERE id = ? AND status = 'pending' RETURNING *`).bind(Date.now(), id).first<TaskRow>();
    if (!task) continue;
    try {
      const result = await runTask(env, ctx, task);
      await env.DB.prepare(`UPDATE scheduled_tasks SET status = 'done', finished_at = ?, last_error = ? WHERE id = ?`).bind(Date.now(), result, id).run();
      ran++;
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      // Message creation is deduplicated by task id, so re-running a failed task cannot double-send.
      await env.DB.prepare(`UPDATE scheduled_tasks SET status = ?, run_at = ?, last_error = ? WHERE id = ?`).bind(task.attempts >= 3 ? 'failed' : 'pending', Date.now() + 5 * 60_000, msg, id).run();
      await recordError(env, 'task.failed', err, { taskId: id, kind: task.kind }, task.org_id);
    }
  }
  return ran;
}

/** Open jobs whose response deadline has passed (or whose scheduled time is long gone) become 'expired'. */
export async function expireJobs(env: Env): Promise<number> {
  const t = Date.now();
  const rows = await env.DB.prepare(
    `SELECT id, org_id, title, assigned_user_id, created_by FROM jobs WHERE status = 'open'
       AND ((response_deadline_at IS NOT NULL AND response_deadline_at <= ?1) OR (schedule_type = 'specific' AND scheduled_at IS NOT NULL AND scheduled_at < ?2)) LIMIT 50`,
  ).bind(t, t - 12 * 3600_000).all<{ id: string; org_id: string; title: string; assigned_user_id: string | null; created_by: string | null }>();
  for (const j of rows.results) {
    const res = await env.DB.batch([
      env.DB.prepare(`UPDATE jobs SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'open'`).bind(t, j.id),
      env.DB.prepare(`UPDATE scheduled_tasks SET status = 'canceled' WHERE job_id = ? AND status = 'pending'`).bind(j.id),
      env.DB.prepare(`UPDATE messages SET status = 'canceled', status_detail = 'job_expired' WHERE job_id = ? AND status = 'queued' AND kind IN ('job_notification','backup_offer','reminder')`).bind(j.id),
      activityStmt(env, { orgId: j.org_id, jobId: j.id, actorType: 'system', action: 'job.expired', summary: 'Expired without being filled' }),
    ]);
    if (res[0]!.meta.changes) await notifyStaff(env, j.org_id, j, 'job_unfilled_email', `Expired unfilled: ${j.title}`, `"${j.title}" expired without being filled.\n\nReopen or duplicate it: ${env.APP_URL}/app/jobs/${j.id}`);
  }
  return rows.results.length;
}

/** Once a day per organisation (in its own time zone): insurance expiry notices. */
export async function dailyScans(env: Env): Promise<void> {
  const orgs = await env.DB.prepare(`SELECT * FROM organizations WHERE status = 'active'`).all<OrgRow>();
  const t = Date.now();
  for (const org of orgs.results) {
    const days = orgSettings(org).reminders.insurance_expiry_days;
    if (!days) continue;
    const today = localDate(t, org.timezone), horizon = localDate(t + days * 86400_000, org.timezone);
    const marker = await env.DB.prepare(`INSERT OR IGNORE INTO scheduled_tasks (id, org_id, kind, run_at, status, dedupe_key, created_at, finished_at) VALUES (?,?,?,?,'done',?,?,?)`)
      .bind(newId('tsk'), org.id, 'insurance_scan', t, `insurance_scan:${org.id}:${today}`, t, t).run();
    if (!marker.meta.changes) continue; // already scanned today
    await env.DB.prepare(`UPDATE contractors SET insurance_status = 'expired', updated_at = ? WHERE org_id = ? AND insurance_status = 'insured' AND insurance_expires_on IS NOT NULL AND insurance_expires_on < ?`).bind(t, org.id, today).run();
    const expiring = await env.DB.prepare(
      `SELECT first_name, last_name, insurance_expires_on FROM contractors WHERE org_id = ? AND archived_at IS NULL AND insurance_expires_on = ?`,
    ).bind(org.id, horizon).all<{ first_name: string; last_name: string; insurance_expires_on: string }>();
    if (expiring.results.length) {
      await notifyStaff(env, org.id, null, 'insurance_expiry_email', `Insurance expiring in ${days} days`,
        `These contractors have liability insurance expiring on ${horizon}:\n\n${expiring.results.map((c) => `• ${c.first_name} ${c.last_name}`).join('\n')}\n\n${env.APP_URL}/app/contractors?insurance=expiring`);
    }
  }
}

/** Entry point for the every-minute Cron Trigger. Each step is independent and individually guarded. */
export async function runCron(env: Env, ctx: Ctx): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { out[name] = await fn(); } catch (err) { out[name] = 'error'; await recordError(env, `cron.${name}`, err); }
  };
  await step('tasks', () => runDueTasks(env, ctx));
  await step('expire', () => expireJobs(env));
  await step('outbox', () => sweepOutbox(env, ctx));
  await step('reconcile', () => reconcileAmbiguous(env));
  const minute = new Date().getUTCMinutes();
  if (minute % 15 === 0) {
    await step('daily', () => dailyScans(env));
    await step('prices', () => backfillPrices(env));
    await step('cleanup', async () => {
      const t = Date.now();
      await env.DB.batch([
        env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
        env.DB.prepare('DELETE FROM auth_tokens WHERE expires_at < ?').bind(t - 86400_000),
        env.DB.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(t),
        env.DB.prepare('DELETE FROM webhook_events WHERE received_at < ?').bind(t - 30 * 86400_000),
        env.DB.prepare('DELETE FROM error_logs WHERE created_at < ?').bind(t - 30 * 86400_000),
      ]);
    });
  }
  return out;
}
