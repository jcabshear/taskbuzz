import { formatComp, formatDuration, formatMoney } from '../../shared/constants';
import type { Env, OrgRow } from '../env';
import { bad, conflict, deriveToken, formatWhen, HttpError, newId, notFound, orgSettings, sha256Hex } from '../lib/util';
import { activityStmt } from './activity';
import { buildJobSms, linkExpiry, type JobRow } from './dispatch';
import { notifyStaff } from './email';
import { enqueue, LINK_PLACEHOLDER, queueStmt } from './outbox';
import { cancelTasksStmt, scheduleJobReminders, scheduleTaskStmt } from './tasks';

type Ctx = { waitUntil(p: Promise<unknown>): void } | null;

export interface RecipientCtx {
  id: string; org_id: string; job_id: string; contractor_id: string; token_expires_at: number; revoked_at: number | null;
  response_status: string; responded_at: number | null; first_viewed_at: number | null; quote_amount_cents: number | null; quote_note: string | null;
  c_first_name: string; c_last_name: string; c_phone: string | null; c_archived_at: number | null; c_is_active: number;
  a_id: string | null; a_status: string | null;
}

export async function loadRecipientByToken(env: Env, token: string): Promise<{ r: RecipientCtx; job: JobRow; org: OrgRow } | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const hash = await sha256Hex(token);
  const r = await env.DB.prepare(
    `SELECT r.*, c.first_name AS c_first_name, c.last_name AS c_last_name, c.phone AS c_phone, c.archived_at AS c_archived_at, c.is_active AS c_is_active,
            a.id AS a_id, a.status AS a_status
     FROM job_recipients r JOIN contractors c ON c.id = r.contractor_id
     LEFT JOIN job_assignments a ON a.job_id = r.job_id AND a.contractor_id = r.contractor_id AND a.status <> 'canceled'
     WHERE r.token_hash = ?`,
  ).bind(hash).first<RecipientCtx>();
  if (!r) return null;
  const [job, org] = await Promise.all([
    env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(r.job_id).first<JobRow>(),
    env.DB.prepare('SELECT * FROM organizations WHERE id = ?').bind(r.org_id).first<OrgRow>(),
  ]);
  if (!job || !org) return null;
  return { r, job, org };
}

export type PublicState = 'open' | 'accepted' | 'needs_reconfirmation' | 'filled' | 'canceled' | 'expired' | 'completed' | 'unavailable';

/** What this contractor may see and do right now. The single source of truth for the public job page. */
export function publicState(r: RecipientCtx, job: JobRow, org: OrgRow, t = Date.now()): { state: PublicState; actions: string[] } {
  if (org.status !== 'active' || r.revoked_at || r.token_expires_at <= t || r.c_archived_at) return { state: 'unavailable', actions: [] };
  if (r.a_id) {
    if (job.status === 'canceled') return { state: 'canceled', actions: [] };
    if (job.status === 'completed' || r.a_status === 'completed') return { state: 'completed', actions: [] };
    if (r.a_status === 'needs_reconfirmation') return { state: 'needs_reconfirmation', actions: ['reconfirm', 'withdraw'] };
    return { state: 'accepted', actions: job.status === 'in_progress' ? [] : ['withdraw'] };
  }
  if (job.status === 'canceled') return { state: 'canceled', actions: [] };
  if (job.status === 'expired' || job.status === 'draft') return { state: 'expired', actions: [] };
  if (job.status === 'completed') return { state: 'filled', actions: [] };
  if (job.status === 'assigned' || job.status === 'in_progress') {
    return { state: 'filled', actions: r.response_status === 'backup' ? ['leave_backup'] : job.allow_backups && job.status === 'assigned' ? ['backup'] : [] };
  }
  if (job.response_deadline_at && job.response_deadline_at <= t) return { state: 'expired', actions: [] };
  // open / partially_filled
  if (job.mode === 'manual') {
    const acts = job.comp_type === 'quote' ? ['quote', 'interested', 'decline'] : ['interested', 'quote', 'decline'];
    return { state: 'open', actions: acts };
  }
  return { state: 'open', actions: ['accept', 'decline'] };
}

const cName = (r: RecipientCtx) => `${r.c_first_name} ${r.c_last_name}`.trim() || 'Contractor';

/**
 * The one place an assignment is created.
 *
 * Concurrency safety does not depend on application-level checks:
 *   • The INSERT … SELECT is a single SQL statement, so its eligibility test and its write are atomic.
 *   • trg_assignment_insert increments jobs.filled_count inside that same statement.
 *   • jobs has CHECK (filled_count <= positions_needed): an overbooking insert aborts as a whole.
 *   • A partial UNIQUE index allows one live assignment per (job, contractor).
 * D1 executes writes serially on a single primary, so two simultaneous accepts are ordered and the
 * second one simply finds `filled_count < positions_needed` false. No Durable Object is required.
 *
 * Every side effect (response status, history, confirmation SMS, activity) is in the same batch and is
 * conditional on the assignment row having been created by THIS call, which makes retries harmless.
 */
async function createAssignment(env: Env, org: OrgRow, job: JobRow, p: {
  recipientId: string; contractorId: string; contractorName: string; contractorPhone: string | null;
  source: 'contractor_accept' | 'staff_selected' | 'staff_recorded'; userId?: string | null; viaToken: boolean;
}): Promise<{ created: boolean; assignmentId: string; messageIds: string[] }> {
  const t = Date.now();
  const aid = newId('asg');
  const mine = { sql: 'EXISTS (SELECT 1 FROM job_assignments WHERE id = ?)', binds: [aid] };
  const tokenGuards = p.viaToken
    ? `AND r.revoked_at IS NULL AND r.token_expires_at > ?5 AND (j.response_deadline_at IS NULL OR j.response_deadline_at > ?5)
       AND j.mode IN ('first_to_accept','multiple','direct') AND r.response_status IN ('pending','declined','backup','interested','withdrawn')`
    : `AND ?5 = ?5`;
  const insert = env.DB.prepare(
    `INSERT INTO job_assignments (id, org_id, job_id, contractor_id, recipient_id, status, source, confirmed_version, created_by, created_at)
     SELECT ?1, j.org_id, j.id, r.contractor_id, r.id, 'confirmed', ?2, j.details_version, ?3, ?5
     FROM job_recipients r
     JOIN jobs j ON j.id = r.job_id
     JOIN contractors c ON c.id = r.contractor_id
     JOIN organizations o ON o.id = j.org_id
     WHERE r.id = ?4 AND j.org_id = ?6
       AND j.status IN ('open','partially_filled') AND j.filled_count < j.positions_needed
       AND c.archived_at IS NULL AND c.is_active = 1 AND o.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM job_assignments x WHERE x.job_id = j.id AND x.contractor_id = r.contractor_id AND x.status <> 'canceled')
       ${tokenGuards}`,
  ).bind(aid, p.source, p.userId ?? null, p.recipientId, t, org.id);

  const stmts: D1PreparedStatement[] = [
    insert,
    env.DB.prepare(`UPDATE job_recipients SET response_status = 'accepted', responded_at = ?1 WHERE id = ?2 AND ${mine.sql}`).bind(t, p.recipientId, aid),
    env.DB.prepare(`INSERT INTO job_responses (id, org_id, job_id, recipient_id, contractor_id, action, data, created_at) SELECT ?,?,?,?,?,?,?,? WHERE ${mine.sql}`)
      .bind(newId('rsp'), org.id, job.id, p.recipientId, p.contractorId, p.source === 'contractor_accept' ? 'accepted' : 'assigned', JSON.stringify({ source: p.source }), t, aid),
    env.DB.prepare(`UPDATE jobs SET first_response_at = COALESCE(first_response_at, ?1) WHERE id = ?2 AND ${mine.sql}`).bind(t, job.id, aid),
    env.DB.prepare(`UPDATE contractors SET last_active_at = ?1 WHERE id = ?2 AND ${mine.sql}`).bind(t, p.contractorId, aid),
    activityStmt(env, {
      orgId: org.id, jobId: job.id, contractorId: p.contractorId, at: t,
      actorType: p.source === 'contractor_accept' ? 'contractor' : 'user', actorId: p.source === 'contractor_accept' ? p.contractorId : p.userId ?? null,
      action: 'assignment.created',
      summary: p.source === 'contractor_accept' ? `${p.contractorName} accepted the job` : p.source === 'staff_selected' ? `${p.contractorName} was selected for the job` : `${p.contractorName} was assigned (confirmed outside TaskBuzz)`,
    }, mine),
    // The job no longer needs the "still unfilled" alert once it is full.
    env.DB.prepare(`UPDATE scheduled_tasks SET status = 'canceled' WHERE job_id = ?1 AND kind IN ('unfilled_alert','priority_wave') AND status = 'pending'
                    AND (SELECT filled_count >= positions_needed FROM jobs WHERE id = ?1) AND ${mine.sql}`).bind(job.id, aid),
  ];
  const messageIds: string[] = [];
  if (p.contractorPhone) {
    const body = await buildJobSms(env, org, job, 'assignment_confirmation');
    const q = queueStmt(env, { org, contractorId: p.contractorId, toPhone: p.contractorPhone, kind: 'assignment_confirmation', body, jobId: job.id, recipientId: p.recipientId, dedupeKey: `confirm:${aid}`, onlyIf: mine });
    stmts.push(q.stmt);
    messageIds.push(q.id);
  }
  try {
    await env.DB.batch(stmts);
  } catch (err) {
    // CHECK / UNIQUE violation = someone else took the last slot in the same instant. The batch rolled back.
    if (!/constraint/i.test(String(err))) throw err;
    return { created: false, assignmentId: aid, messageIds: [] };
  }
  const row = await env.DB.prepare('SELECT 1 AS ok FROM job_assignments WHERE id = ?').bind(aid).first();
  return { created: !!row, assignmentId: aid, messageIds: row ? messageIds : [] };
}

async function afterAssignment(env: Env, ctx: Ctx, org: OrgRow, jobId: string, contractorId: string, contractorName: string, messageIds: string[], notify: boolean) {
  await enqueue(env, ctx, messageIds);
  const job = (await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(jobId).first<JobRow>())!;
  await scheduleJobReminders(env, org, job, contractorId);
  if (notify) {
    const full = job.filled_count >= job.positions_needed;
    const work = notifyStaff(env, org.id, job, 'job_accepted_email', `${contractorName} accepted: ${job.title}`,
      `${contractorName} accepted "${job.title}" (${formatWhen(job)}).\n${full ? 'The job is now filled.' : `${job.filled_count} of ${job.positions_needed} positions filled.`}\n\nView the job: ${env.APP_URL}/app/jobs/${job.id}`);
    if (ctx) ctx.waitUntil(work); else await work;
  }
}

export type RespondAction = 'accept' | 'decline' | 'interested' | 'quote' | 'backup' | 'leave_backup' | 'withdraw' | 'reconfirm';
export interface RespondResult { ok: boolean; outcome: string; message: string }

/** Contractor acting on their personal link. Always an explicit POST; a GET never changes anything. */
export async function respond(env: Env, ctx: Ctx, token: string, action: RespondAction, payload: { amount_cents?: number | null; note?: string | null } = {}): Promise<RespondResult> {
  const loaded = await loadRecipientByToken(env, token);
  if (!loaded) throw notFound('This link is not valid.');
  const { r, job, org } = loaded;
  const { state, actions } = publicState(r, job, org);
  const t = Date.now();
  const name = cName(r);

  if (action === 'accept') {
    if (r.a_id) return { ok: true, outcome: 'accepted', message: 'You already have this job.' }; // idempotent repeat
    if (!actions.includes('accept')) return { ok: false, outcome: state, message: state === 'filled' ? 'Another contractor has already accepted this job.' : 'This job is no longer available.' };
    const res = await createAssignment(env, org, job, { recipientId: r.id, contractorId: r.contractor_id, contractorName: name, contractorPhone: r.c_phone, source: 'contractor_accept', viaToken: true });
    if (!res.created) {
      // Lost the race (or a duplicate tap that the other request won).
      const again = await loadRecipientByToken(env, token);
      if (again?.r.a_id) return { ok: true, outcome: 'accepted', message: 'You already have this job.' };
      const st = again ? publicState(again.r, again.job, again.org).state : 'unavailable';
      return { ok: false, outcome: st === 'open' ? 'unavailable' : st, message: st === 'filled' ? 'Another contractor accepted this job just before you.' : 'This job is no longer available.' };
    }
    await afterAssignment(env, ctx, org, job.id, r.contractor_id, name, res.messageIds, true);
    return { ok: true, outcome: 'accepted', message: 'The job is yours.' };
  }

  if (!actions.includes(action)) {
    // Repeat submissions of the same answer are fine; anything else is refused.
    const same = (action === 'decline' && r.response_status === 'declined') || (action === 'backup' && r.response_status === 'backup') || (action === 'interested' && r.response_status === 'interested');
    if (same) return { ok: true, outcome: r.response_status, message: 'Your response is already recorded.' };
    return { ok: false, outcome: state, message: 'That action is no longer available for this job.' };
  }

  const history = (act: string, data?: unknown) => env.DB.prepare('INSERT INTO job_responses (id, org_id, job_id, recipient_id, contractor_id, action, data, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(newId('rsp'), org.id, job.id, r.id, r.contractor_id, act, data ? JSON.stringify(data) : null, t);
  const touch = [
    env.DB.prepare('UPDATE jobs SET first_response_at = COALESCE(first_response_at, ?) WHERE id = ?').bind(t, job.id),
    env.DB.prepare('UPDATE contractors SET last_active_at = ? WHERE id = ?').bind(t, r.contractor_id),
  ];
  const act = (action_: string, summary: string, data?: unknown) => activityStmt(env, { orgId: org.id, jobId: job.id, contractorId: r.contractor_id, actorType: 'contractor', actorId: r.contractor_id, action: action_, summary, data, at: t });
  const setStatus = (status: string, extra = '') => env.DB.prepare(`UPDATE job_recipients SET response_status = ?, responded_at = ? ${extra} WHERE id = ?`);

  switch (action) {
    case 'decline':
      await env.DB.batch([setStatus('declined').bind('declined', t, r.id), history('declined'), act('response.declined', `${name} declined`), ...touch]);
      return { ok: true, outcome: 'declined', message: 'Thanks for letting us know.' };
    case 'interested':
      await env.DB.batch([setStatus('interested').bind('interested', t, r.id), history('interested', { note: payload.note }), act('response.interested', `${name} is interested`), ...touch]);
      if (ctx) ctx.waitUntil(notifyStaff(env, org.id, job, 'job_accepted_email', `${name} is interested: ${job.title}`, `${name} is interested in "${job.title}".\n\nReview responses: ${env.APP_URL}/app/jobs/${job.id}`));
      return { ok: true, outcome: 'interested', message: `${org.name} will be in touch if you are selected.` };
    case 'quote': {
      const amount = payload.amount_cents;
      if (!amount || amount <= 0 || amount > 100_000_000) throw bad('Enter a quote amount.');
      const note = (payload.note ?? '').slice(0, 500);
      await env.DB.batch([
        env.DB.prepare(`UPDATE job_recipients SET response_status = 'quote_submitted', responded_at = ?, quote_amount_cents = ?, quote_note = ? WHERE id = ?`).bind(t, amount, note, r.id),
        history('quote_submitted', { amount_cents: amount, note }), act('response.quote', `${name} sent a quote of ${formatMoney(amount)}`, { amount_cents: amount }), ...touch,
      ]);
      if (ctx) ctx.waitUntil(notifyStaff(env, org.id, job, 'job_accepted_email', `New quote from ${name}: ${job.title}`, `${name} quoted ${formatMoney(amount)} for "${job.title}".\n\nReview quotes: ${env.APP_URL}/app/jobs/${job.id}`));
      return { ok: true, outcome: 'quote_submitted', message: `Your quote was sent to ${org.name}.` };
    }
    case 'backup':
      await env.DB.batch([setStatus('backup').bind('backup', t, r.id), history('backup'), act('response.backup', `${name} joined the backup list`), ...touch]);
      return { ok: true, outcome: 'backup', message: 'You are on the backup list. We will text you if the job opens up.' };
    case 'leave_backup':
      await env.DB.batch([setStatus('pending').bind('pending', t, r.id), history('left_backup'), act('response.left_backup', `${name} left the backup list`), ...touch]);
      return { ok: true, outcome: 'pending', message: 'You are off the backup list.' };
    case 'reconfirm':
      await env.DB.batch([
        env.DB.prepare(`UPDATE job_assignments SET status = 'confirmed', confirmed_version = ? WHERE id = ? AND status = 'needs_reconfirmation'`).bind(job.details_version, r.a_id),
        history('reconfirmed'), act('assignment.reconfirmed', `${name} confirmed the updated details`),
        cancelTasksStmt(env, job.id, ['reconfirm_nudge'], r.contractor_id), ...touch,
      ]);
      return { ok: true, outcome: 'accepted', message: 'Thanks — you are confirmed for the updated details.' };
    case 'withdraw': {
      await cancelAssignment(env, ctx, org, job, r.a_id!, { by: 'contractor', contractorId: r.contractor_id, contractorName: name, recipientId: r.id });
      return { ok: true, outcome: 'withdrawn', message: `${org.name} has been notified that you can no longer do this job.` };
    }
  }
  throw new HttpError(400, 'bad_action', 'Unknown action');
}

/** Cancel one assignment. trg_assignment_cancel frees the slot and reopens the job atomically. */
export async function cancelAssignment(env: Env, ctx: Ctx, org: OrgRow, job: JobRow, assignmentId: string, p: { by: 'contractor' | 'staff'; contractorId: string; contractorName: string; recipientId?: string | null; userId?: string | null; reason?: string; notifyContractor?: boolean }) {
  const t = Date.now();
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(`UPDATE job_assignments SET status = 'canceled', canceled_at = ?, canceled_by = ?, cancel_reason = ? WHERE id = ? AND org_id = ? AND status <> 'canceled'`).bind(t, p.by, p.reason ?? null, assignmentId, org.id),
    env.DB.prepare(`UPDATE job_recipients SET response_status = 'withdrawn', responded_at = ? WHERE job_id = ? AND contractor_id = ?`).bind(t, job.id, p.contractorId),
    cancelTasksStmt(env, job.id, ['job_reminder', 'reconfirm_nudge'], p.contractorId),
    activityStmt(env, {
      orgId: org.id, jobId: job.id, contractorId: p.contractorId, actorType: p.by === 'contractor' ? 'contractor' : 'user', actorId: p.by === 'contractor' ? p.contractorId : p.userId ?? null, at: t,
      action: 'assignment.canceled', summary: p.by === 'contractor' ? `${p.contractorName} can no longer do the job — it is open again` : `${p.contractorName} was removed from the job`,
    }),
  ];
  const ids: string[] = [];
  if (p.by === 'staff' && p.notifyContractor !== false) {
    const c = await env.DB.prepare('SELECT phone FROM contractors WHERE id = ?').bind(p.contractorId).first<{ phone: string | null }>();
    if (c?.phone) {
      const q = queueStmt(env, { org, contractorId: p.contractorId, toPhone: c.phone, kind: 'job_canceled', body: `TaskBuzz: ${org.name} has removed you from "${job.title}" (${formatWhen(job, true)}). You no longer need to attend.`, jobId: job.id, recipientId: p.recipientId ?? null, dedupeKey: `unassign:${assignmentId}` });
      stmts.push(q.stmt); ids.push(q.id);
    }
  }
  await env.DB.batch(stmts);
  await enqueue(env, ctx, ids);
  if (p.by === 'contractor') {
    const backups = await env.DB.prepare(`SELECT COUNT(*) AS n FROM job_recipients WHERE job_id = ? AND response_status = 'backup'`).bind(job.id).first<{ n: number }>();
    const work = notifyStaff(env, org.id, job, 'job_unfilled_email', `Needs attention: ${p.contractorName} withdrew from ${job.title}`,
      `${p.contractorName} can no longer do "${job.title}" (${formatWhen(job)}). The job is open again.\n${backups?.n ? `${backups.n} contractor(s) are on the backup list.` : 'There are no backups on the list.'}\n\nManage the job: ${env.APP_URL}/app/jobs/${job.id}`);
    if (ctx) ctx.waitUntil(work); else await work;
  }
}

/** Staff picks a contractor (manual mode) or records an agreement reached outside TaskBuzz. */
export async function staffAssign(env: Env, ctx: Ctx, org: OrgRow, jobId: string, contractorId: string, userId: string, source: 'staff_selected' | 'staff_recorded') {
  const job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ? AND org_id = ?').bind(jobId, org.id).first<JobRow>();
  if (!job) throw notFound('Job not found');
  const c = await env.DB.prepare('SELECT id, first_name, last_name, phone, sms_consent, archived_at FROM contractors WHERE id = ? AND org_id = ?').bind(contractorId, org.id)
    .first<{ id: string; first_name: string; last_name: string; phone: string | null; sms_consent: string; archived_at: number | null }>();
  if (!c || c.archived_at) throw notFound('Contractor not found');
  if (!['open', 'partially_filled'].includes(job.status)) throw conflict(job.status === 'draft' ? 'Publish the job before assigning it.' : 'This job is not open.');
  // Ensure an invitation row exists (it is what the contractor's link hangs off). No SMS is sent for creating it.
  let rid = (await env.DB.prepare('SELECT id FROM job_recipients WHERE job_id = ? AND contractor_id = ?').bind(job.id, c.id).first<{ id: string }>())?.id;
  if (!rid) {
    rid = newId('rcp');
    await env.DB.prepare(`INSERT OR IGNORE INTO job_recipients (id, org_id, job_id, contractor_id, token_hash, token_expires_at, wave, created_at) VALUES (?,?,?,?,?,?,0,?)`)
      .bind(rid, org.id, job.id, c.id, await sha256Hex(await deriveToken(env, 'job', rid, 1)), linkExpiry(org, job), Date.now()).run();
    rid = (await env.DB.prepare('SELECT id FROM job_recipients WHERE job_id = ? AND contractor_id = ?').bind(job.id, c.id).first<{ id: string }>())!.id;
  }
  const name = `${c.first_name} ${c.last_name}`.trim();
  const res = await createAssignment(env, org, job, { recipientId: rid, contractorId: c.id, contractorName: name, contractorPhone: c.sms_consent === 'granted' ? c.phone : null, source, userId, viaToken: false });
  if (!res.created) throw conflict('This job is already filled, or this contractor is already assigned.', 'job_full');
  await afterAssignment(env, ctx, org, job.id, c.id, name, res.messageIds, false);
  // Contractors who offered to do it deserve an answer. One short text each, once, only when the job is now full.
  if (job.mode === 'manual') {
    const now = (await env.DB.prepare('SELECT filled_count, positions_needed FROM jobs WHERE id = ?').bind(job.id).first<{ filled_count: number; positions_needed: number }>())!;
    if (now.filled_count >= now.positions_needed) {
      const others = await env.DB.prepare(
        `SELECT r.id, r.contractor_id, c.phone FROM job_recipients r JOIN contractors c ON c.id = r.contractor_id
         WHERE r.job_id = ? AND r.response_status IN ('interested','quote_submitted') AND c.sms_consent = 'granted' AND c.phone IS NOT NULL AND c.archived_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id = r.job_id AND a.contractor_id = r.contractor_id AND a.status <> 'canceled')`).bind(job.id).all<{ id: string; contractor_id: string; phone: string }>();
      const qs = others.results.map((o) => queueStmt(env, { org, contractorId: o.contractor_id, toPhone: o.phone, kind: 'job_filled', body: `TaskBuzz: ${org.name} chose another contractor for "${job.title}". Thanks for responding - we'll keep you in mind for the next one.`, jobId: job.id, recipientId: o.id, dedupeKey: `notchosen:${o.id}`, createdBy: userId }));
      if (qs.length) { await env.DB.batch(qs.map((q) => q.stmt)); await enqueue(env, ctx, qs.map((q) => q.id)); }
    }
  }
  return { assignment_id: res.assignmentId };
}

/** Offer a reopened job to the backup list: `next` = the earliest backup only, `all` = everyone. Nobody is auto-assigned. */
export async function offerToBackups(env: Env, ctx: Ctx, org: OrgRow, job: JobRow, which: 'next' | 'all', userId: string) {
  if (!['open', 'partially_filled'].includes(job.status)) throw conflict('The job is not open.');
  const rows = await env.DB.prepare(
    `SELECT r.id, r.contractor_id, c.phone, c.first_name, c.last_name FROM job_recipients r JOIN contractors c ON c.id = r.contractor_id
     WHERE r.job_id = ? AND r.org_id = ? AND r.response_status = 'backup' AND r.revoked_at IS NULL AND c.sms_consent = 'granted' AND c.phone IS NOT NULL AND c.archived_at IS NULL
     ORDER BY r.responded_at ${which === 'next' ? 'LIMIT 1' : ''}`,
  ).bind(job.id, org.id).all<{ id: string; contractor_id: string; phone: string; first_name: string; last_name: string }>();
  if (!rows.results.length) throw bad('There are no backups to contact.');
  const t = Date.now();
  const stmts: D1PreparedStatement[] = [], ids: string[] = [];
  const body = `TaskBuzz: "${job.title}" with ${org.name} is available again (${formatWhen(job, true)}). Still interested? ${which === 'all' ? 'First to accept gets it: ' : 'Accept here: '}${LINK_PLACEHOLDER}`;
  for (const r of rows.results) {
    const q = queueStmt(env, { org, contractorId: r.contractor_id, toPhone: r.phone, kind: 'backup_offer', body, jobId: job.id, recipientId: r.id, dedupeKey: `backup:${r.id}:${Math.floor(t / 600_000)}`, createdBy: userId });
    stmts.push(q.stmt, env.DB.prepare('UPDATE job_recipients SET token_expires_at = MAX(token_expires_at, ?) WHERE id = ?').bind(linkExpiry(org, job, t), r.id));
    ids.push(q.id);
  }
  stmts.push(activityStmt(env, { orgId: org.id, jobId: job.id, actorType: 'user', actorId: userId, action: 'backup.offered', summary: which === 'next' ? `Offered the job to the next backup (${rows.results[0]!.first_name} ${rows.results[0]!.last_name})` : `Offered the job to ${rows.results.length} backup contractor${rows.results.length === 1 ? '' : 's'}` }));
  await env.DB.batch(stmts);
  await enqueue(env, ctx, ids);
  return { contacted: rows.results.length };
}

export async function cancelJob(env: Env, ctx: Ctx, org: OrgRow, job: JobRow, userId: string | null, reason: string, system = false) {
  if (['canceled', 'completed'].includes(job.status)) throw conflict('This job is already closed.');
  const t = Date.now();
  const assigned = await env.DB.prepare(
    `SELECT a.id, a.contractor_id, a.recipient_id, c.phone, c.sms_consent FROM job_assignments a JOIN contractors c ON c.id = a.contractor_id WHERE a.job_id = ? AND a.status <> 'canceled'`,
  ).bind(job.id).all<{ id: string; contractor_id: string; recipient_id: string | null; phone: string | null; sms_consent: string }>();
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(`UPDATE jobs SET status = 'canceled', canceled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ? AND org_id = ? AND status NOT IN ('canceled','completed')`).bind(t, reason.slice(0, 300), t, job.id, org.id),
    // Release everyone (the job is already 'canceled', so the trigger frees the slots without reopening it).
    // They are told it is off, so a later reopen must not silently put them back on the job.
    env.DB.prepare(`UPDATE job_assignments SET status = 'canceled', canceled_at = ?, canceled_by = 'staff', cancel_reason = 'Job canceled' WHERE job_id = ? AND status <> 'canceled'`).bind(t, job.id),
    env.DB.prepare(`UPDATE job_recipients SET response_status = 'pending', responded_at = NULL WHERE job_id = ? AND response_status IN ('accepted','backup')`).bind(job.id),
    env.DB.prepare(`UPDATE scheduled_tasks SET status = 'canceled' WHERE job_id = ? AND status = 'pending'`).bind(job.id),
    // Unsent notifications for a canceled job are stopped here as well as by the send-time guard.
    env.DB.prepare(`UPDATE messages SET status = 'canceled', status_detail = 'job_canceled' WHERE job_id = ? AND status = 'queued' AND kind IN ('job_notification','backup_offer','reminder')`).bind(job.id),
    activityStmt(env, { orgId: org.id, jobId: job.id, actorType: system ? 'system' : 'user', actorId: userId, action: 'job.canceled', summary: `Job canceled${reason ? `: ${reason}` : ''}`, at: t }),
  ];
  const ids: string[] = [];
  for (const a of assigned.results) {
    if (!a.phone) continue;
    const q = queueStmt(env, { org, contractorId: a.contractor_id, toPhone: a.phone, kind: 'job_canceled', body: `TaskBuzz: ${org.name} has canceled "${job.title}" (${formatWhen(job, true)}). You no longer need to attend.`, jobId: job.id, recipientId: a.recipient_id, dedupeKey: `jobcancel:${job.id}:${a.contractor_id}:${t}` });
    stmts.push(q.stmt); ids.push(q.id);
  }
  await env.DB.batch(stmts);
  await enqueue(env, ctx, ids);
}

/** Contractor-visible fields. A change to any of them after assignment requires reconfirmation. */
export const MATERIAL_FIELDS = ['title', 'address_line', 'city', 'region', 'postal_code', 'schedule_type', 'scheduled_date', 'scheduled_time', 'scheduled_end_date', 'duration_minutes', 'comp_type', 'comp_amount_cents'] as const;

export async function afterJobEdit(env: Env, ctx: Ctx, org: OrgRow, before: JobRow, after: JobRow, userId: string) {
  const changed = MATERIAL_FIELDS.filter((f) => (before[f] ?? '') !== (after[f] ?? ''));
  const scheduleChanged = before.scheduled_at !== after.scheduled_at;
  if (!changed.length) return { reconfirmation_requested: 0, changed };
  const t = Date.now();
  const diff: { label: string; from: string; to: string }[] = [];
  const add = (label: string, from: string, to: string) => { if (from !== to) diff.push({ label, from: from || '—', to: to || '—' }); };
  add('When', formatWhen(before), formatWhen(after));
  add('Address', [before.address_line, before.city, before.region, before.postal_code].filter(Boolean).join(', '), [after.address_line, after.city, after.region, after.postal_code].filter(Boolean).join(', '));
  add('Pay', formatComp(before.comp_type, before.comp_amount_cents), formatComp(after.comp_type, after.comp_amount_cents));
  add('Job', before.title, after.title);
  add('Duration', formatDuration(before.duration_minutes), formatDuration(after.duration_minutes));
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare('UPDATE jobs SET details_version = details_version + 1 WHERE id = ?').bind(after.id),
    activityStmt(env, { orgId: org.id, jobId: after.id, actorType: 'user', actorId: userId, action: 'job.details_changed', summary: `Details changed: ${diff.map((d) => `${d.label.toLowerCase()} (${d.from} → ${d.to})`).join('; ') || changed.join(', ')}`, data: { changed, diff, before: Object.fromEntries(changed.map((f) => [f, before[f]])), after: Object.fromEntries(changed.map((f) => [f, after[f]])) }, at: t }),
  ];
  const ids: string[] = [];
  const assigned = ['assigned', 'partially_filled', 'in_progress'].includes(after.status)
    ? (await env.DB.prepare(`SELECT a.id, a.contractor_id, a.recipient_id, c.phone, c.sms_consent FROM job_assignments a JOIN contractors c ON c.id = a.contractor_id WHERE a.job_id = ? AND a.status IN ('confirmed','needs_reconfirmation')`).bind(after.id)
        .all<{ id: string; contractor_id: string; recipient_id: string | null; phone: string | null; sms_consent: string }>()).results
    : [];
  const nudge = orgSettings(org).reminders.reconfirm_nudge_minutes;
  for (const a of assigned) {
    stmts.push(env.DB.prepare(`UPDATE job_assignments SET status = 'needs_reconfirmation' WHERE id = ?`).bind(a.id));
    if (a.recipient_id) stmts.push(env.DB.prepare('UPDATE job_recipients SET token_expires_at = MAX(token_expires_at, ?) WHERE id = ?').bind(linkExpiry(org, after, t), a.recipient_id));
    if (a.phone && a.recipient_id) {
      const q = queueStmt(env, { org, contractorId: a.contractor_id, toPhone: a.phone, kind: 'job_updated', body: `TaskBuzz: ${org.name} updated "${after.title}". Now: ${formatWhen(after, true)}. Please review and confirm: ${LINK_PLACEHOLDER}`, jobId: after.id, recipientId: a.recipient_id, dedupeKey: `updated:${a.id}:${before.details_version + 1}`, createdBy: userId });
      stmts.push(q.stmt); ids.push(q.id);
    }
    if (nudge > 0) stmts.push(scheduleTaskStmt(env, { orgId: org.id, kind: 'reconfirm_nudge', jobId: after.id, contractorId: a.contractor_id, runAt: t + nudge * 60_000, dedupeKey: `renudge:${a.id}:${before.details_version + 1}` }));
  }
  await env.DB.batch(stmts);
  await enqueue(env, ctx, ids);
  if (scheduleChanged) {
    // Reminders are tied to the old time: cancel and re-create them for the new one.
    await env.DB.prepare(`UPDATE scheduled_tasks SET status = 'canceled' WHERE job_id = ? AND kind = 'job_reminder' AND status = 'pending'`).bind(after.id).run();
    for (const a of assigned) await scheduleJobReminders(env, org, after, a.contractor_id);
  }
  return { reconfirmation_requested: assigned.length, changed };
}
