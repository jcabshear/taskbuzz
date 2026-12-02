import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, Env, OrgRow } from '../env';
import { rateLimit, requireCap, requireOrg } from '../lib/auth';
import { bad, conflict, escapeLike, HttpError, newId, notFound, zonedToUtc, files, checkedBytes } from '../lib/util';
import { body, date, idList, pageParams, str, time } from '../lib/validate';
import { activityStmt } from '../services/activity';
import { afterJobEdit, cancelAssignment, cancelJob, offerToBackups, staffAssign } from '../services/assignments';
import { previewDispatch, publishJob, type JobRow, type RecipientSpec } from '../services/dispatch';
import { enqueue, LINK_PLACEHOLDER, queueStmt } from '../services/outbox';
import { formatWhen } from '../lib/util';

export const jobs = new Hono<AppEnv>();
jobs.use('*', requireOrg);

const recipientSpec = z.object({
  type: z.enum(['all', 'categories', 'contractors', 'group']),
  category_ids: idList.optional(), contractor_ids: idList.optional(), group_id: z.string().max(40).optional(),
  service_area: z.string().trim().max(80).optional(), only_available: z.boolean().optional(), preferred_only: z.boolean().optional(),
});
export const jobFields = z.object({
  title: z.string().trim().min(1, 'is required').max(120), reference: str(80),
  description: str(4000), address_line: str(200), city: str(80), region: str(40), postal_code: str(12),
  access_instructions: str(1000), special_instructions: str(2000), required_specialties: str(300), internal_notes: str(4000),
  schedule_type: z.enum(['specific', 'flexible', 'range', 'asap', 'coordinate']),
  scheduled_date: date.nullable().or(z.literal('')), scheduled_time: time.nullable().or(z.literal('')), scheduled_end_date: date.nullable().or(z.literal('')),
  duration_minutes: z.number().int().min(0).max(60 * 24 * 14).nullable(),
  comp_type: z.enum(['fixed', 'hourly', 'quote', 'discuss']), comp_amount_cents: z.number().int().min(0).max(100_000_000).nullable(),
  urgency: z.enum(['normal', 'urgent']), mode: z.enum(['first_to_accept', 'manual', 'multiple', 'direct']),
  positions_needed: z.number().int().min(1).max(50), allow_backups: z.boolean(),
  response_deadline_at: z.number().int().nullable(), assigned_user_id: z.string().max(40).nullable(),
  category_ids: idList.max(30), recipient_spec: recipientSpec.nullable(),
  priority: z.object({ delay_minutes: z.number().int().min(5).max(7 * 1440), spec: recipientSpec }).nullable(),
  template_id: z.string().max(40).nullable(),
}).partial();
type JobInput = z.infer<typeof jobFields>;

const COLS = ['title', 'reference', 'description', 'address_line', 'city', 'region', 'postal_code', 'access_instructions', 'special_instructions', 'required_specialties', 'internal_notes',
  'schedule_type', 'scheduled_date', 'scheduled_time', 'scheduled_end_date', 'duration_minutes', 'comp_type', 'comp_amount_cents', 'urgency', 'mode', 'positions_needed', 'response_deadline_at', 'assigned_user_id'] as const;

/** Merge input over the current row and apply the rules that keep a job internally consistent. */
function normalize(org: OrgRow, cur: Partial<JobRow>, b: JobInput): Record<string, unknown> {
  const j: Record<string, unknown> = {};
  for (const k of COLS) j[k] = b[k] !== undefined ? (b[k] === '' && k.startsWith('scheduled') ? null : b[k]) : cur[k] ?? null;
  j.allow_backups = b.allow_backups !== undefined ? (b.allow_backups ? 1 : 0) : cur.allow_backups ?? 1;
  const st = (j.schedule_type as string) ?? 'specific';
  j.schedule_type = st;
  if (st === 'asap' || st === 'coordinate') { j.scheduled_date = null; j.scheduled_time = null; j.scheduled_end_date = null; }
  if (st !== 'range') j.scheduled_end_date = null;
  if (st === 'range' && j.scheduled_date && j.scheduled_end_date && (j.scheduled_end_date as string) < (j.scheduled_date as string)) throw bad('The end date must be after the start date.');
  if (st !== 'specific') j.scheduled_time = st === 'flexible' ? j.scheduled_time : null;
  j.scheduled_at = j.scheduled_date ? zonedToUtc(j.scheduled_date as string, (j.scheduled_time as string) || (st === 'specific' ? '09:00' : '12:00'), org.timezone) : null;
  const comp = (j.comp_type as string) ?? 'discuss';
  j.comp_type = comp;
  if (comp === 'quote' || comp === 'discuss') j.comp_amount_cents = null;
  const mode = (j.mode as string) ?? 'first_to_accept';
  j.mode = mode;
  if (mode === 'first_to_accept' || mode === 'direct') j.positions_needed = 1;
  j.positions_needed = Math.max(1, Number(j.positions_needed ?? 1));
  j.urgency = j.urgency ?? 'normal';
  for (const k of ['reference', 'description', 'address_line', 'city', 'region', 'postal_code', 'access_instructions', 'special_instructions', 'required_specialties', 'internal_notes']) j[k] = j[k] ?? '';
  return j;
}

async function getJob(env: Env, orgId: string, id: string): Promise<JobRow> {
  const job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ? AND org_id = ?').bind(id, orgId).first<JobRow>();
  if (!job) throw notFound('Job not found');
  return job;
}
async function checkAssignee(env: Env, orgId: string, userId: unknown) {
  if (!userId) return;
  const m = await env.DB.prepare('SELECT 1 FROM memberships WHERE org_id = ? AND user_id = ?').bind(orgId, userId).first();
  if (!m) throw bad('The assigned team member is not part of this organization.');
}
function categoryStmts(env: Env, orgId: string, jobId: string, ids: string[]) {
  return [
    env.DB.prepare('DELETE FROM job_categories WHERE job_id = ?').bind(jobId),
    ...[...new Set(ids)].map((cid) => env.DB.prepare('INSERT OR IGNORE INTO job_categories (job_id, category_id) SELECT ?, id FROM categories WHERE id = ? AND org_id = ?').bind(jobId, cid, orgId)),
  ];
}

const LIST_SELECT = `SELECT j.id, j.title, j.reference, j.status, j.mode, j.urgency, j.city, j.region, j.schedule_type, j.scheduled_date, j.scheduled_time, j.scheduled_end_date, j.scheduled_at,
  j.comp_type, j.comp_amount_cents, j.positions_needed, j.filled_count, j.published_at, j.created_at, j.response_deadline_at, j.assigned_user_id, j.archived_at,
  (SELECT json_group_array(json_object('id', k.id, 'name', k.name)) FROM job_categories jc JOIN categories k ON k.id = jc.category_id WHERE jc.job_id = j.id) AS categories,
  (SELECT COUNT(*) FROM job_recipients r WHERE r.job_id = j.id AND r.wave > 0) AS recipient_count,
  (SELECT COUNT(*) FROM job_recipients r WHERE r.job_id = j.id AND r.response_status <> 'pending') AS response_count,
  (SELECT COUNT(*) FROM job_recipients r WHERE r.job_id = j.id AND r.response_status IN ('interested','quote_submitted')) AS interest_count,
  (SELECT json_group_array(json_object('id', c.id, 'name', COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company), 'status', a.status)) FROM job_assignments a JOIN contractors c ON c.id = a.contractor_id WHERE a.job_id = j.id AND a.status <> 'canceled') AS assigned,
  (SELECT r.quote_amount_cents FROM job_assignments a JOIN job_recipients r ON r.id = a.recipient_id WHERE a.job_id = j.id AND a.status <> 'canceled' AND r.quote_amount_cents IS NOT NULL AND j.positions_needed = 1 LIMIT 1) AS agreed_quote_cents,
  (SELECT u.name FROM users u WHERE u.id = j.assigned_user_id) AS assignee_name`;
const parseList = (r: Record<string, unknown>) => ({ ...r, categories: JSON.parse((r.categories as string) || '[]'), assigned: JSON.parse((r.assigned as string) || '[]') });

jobs.get('/', async (c) => {
  const o = c.get('org');
  const { page, size, offset } = pageParams(c);
  const where = ['j.org_id = ?1'];
  const binds: unknown[] = [o.id];
  const add = (v: unknown) => { binds.push(v); return `?${binds.length}`; };
  const t = Date.now();
  const status = c.req.query('status');
  const groups: Record<string, string> = {
    awaiting: `j.status IN ('open','partially_filled')`,
    upcoming: `j.status IN ('assigned','partially_filled','in_progress') AND j.scheduled_at >= ${t}`,
    active: `j.status IN ('open','partially_filled','assigned','in_progress')`,
    closed: `j.status IN ('completed','canceled','expired')`,
    attention: `(
      (j.status IN ('open','partially_filled') AND EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id = j.id AND a.status = 'canceled' AND a.canceled_by = 'contractor'))
      OR (j.status IN ('open','partially_filled') AND j.published_at < ${t - 3600_000})
      OR EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id = j.id AND a.status = 'needs_reconfirmation')
      OR (j.status IN ('assigned','in_progress') AND j.schedule_type = 'specific' AND j.scheduled_at < ${t - 6 * 3600_000})
      OR (j.status = 'expired' AND j.updated_at > ${t - 7 * 86400_000}))`,
  };
  if (status && groups[status]) where.push(groups[status]!);
  else if (status) where.push(`j.status = ${add(status)}`);
  if (c.req.query('archived') === '1') where.push('j.archived_at IS NOT NULL'); else where.push('j.archived_at IS NULL');
  const q = c.req.query('q')?.trim();
  if (q) { const like = add(`%${escapeLike(q)}%`); where.push(`(j.title LIKE ${like} ESCAPE '\\' OR j.reference LIKE ${like} ESCAPE '\\' OR j.address_line LIKE ${like} ESCAPE '\\' OR j.city LIKE ${like} ESCAPE '\\')`); }
  const cat = c.req.query('category');
  if (cat) where.push(`EXISTS (SELECT 1 FROM job_categories jc WHERE jc.job_id = j.id AND jc.category_id = ${add(cat)})`);
  const assignee = c.req.query('assignee');
  if (assignee) where.push(`j.assigned_user_id = ${add(assignee === 'me' ? c.get('user').id : assignee)}`);
  const contractor = c.req.query('contractor');
  if (contractor) where.push(`EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id = j.id AND a.contractor_id = ${add(contractor)} AND a.status <> 'canceled')`);
  const from = c.req.query('from'), to = c.req.query('to'); // calendar window on the local scheduled date
  if (from && to) where.push(`j.scheduled_date IS NOT NULL AND j.scheduled_date <= ${add(to)} AND COALESCE(j.scheduled_end_date, j.scheduled_date) >= ${add(from)}`);
  const order = from ? 'j.scheduled_at' : status === 'upcoming' ? 'j.scheduled_at' : 'COALESCE(j.published_at, j.created_at) DESC';
  const sql = `FROM jobs j WHERE ${where.join(' AND ')}`;
  const [rows, total] = await Promise.all([
    c.env.DB.prepare(`${LIST_SELECT} ${sql} ORDER BY ${order} LIMIT ${from ? 500 : size} OFFSET ${from ? 0 : offset}`).bind(...binds).all<Record<string, unknown>>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n ${sql}`).bind(...binds).first<{ n: number }>(),
  ]);
  return c.json({ items: rows.results.map(parseList), total: total?.n ?? 0, page, page_size: size });
});

jobs.post('/', requireCap('jobs.write'), async (c) => {
  const o = c.get('org'), u = c.get('user');
  const b = await body(c, jobFields.extend({ title: z.string().trim().min(1, 'is required').max(120) }));
  if (!b.assigned_user_id) b.assigned_user_id = u.id; // the creator is responsible unless someone else is chosen
  await checkAssignee(c.env, o.id, b.assigned_user_id);
  const j = normalize(o, {}, b);
  const id = newId('job');
  const t = Date.now();
  const stmts = [
    c.env.DB.prepare(`INSERT INTO jobs (id, org_id, ${COLS.join(', ')}, scheduled_at, allow_backups, recipient_spec, priority_spec, template_id, created_by, created_at, updated_at) VALUES (?,?,${COLS.map(() => '?').join(',')},?,?,?,?,?,?,?,?)`)
      .bind(id, o.id, ...COLS.map((k) => j[k]), j.scheduled_at, j.allow_backups, JSON.stringify(b.recipient_spec ?? {}), b.priority ? JSON.stringify(b.priority) : null, null, u.id, t, t),
    ...categoryStmts(c.env, o.id, id, b.category_ids ?? []).slice(1),
    activityStmt(c.env, { orgId: o.id, jobId: id, actorType: 'user', actorId: u.id, action: 'job.created', summary: 'Job created', at: t }),
  ];
  if (b.template_id) stmts.push(
    c.env.DB.prepare('UPDATE jobs SET template_id = (SELECT id FROM job_templates WHERE id = ? AND org_id = ?) WHERE id = ?').bind(b.template_id, o.id, id),
    c.env.DB.prepare('UPDATE job_templates SET use_count = use_count + 1, last_used_at = ? WHERE id = ? AND org_id = ?').bind(t, b.template_id, o.id));
  await c.env.DB.batch(stmts);
  return c.json({ id }, 201);
});

jobs.get('/:id', async (c) => {
  const o = c.get('org'), id = c.req.param('id');
  const job = await getJob(c.env, o.id, id);
  const [cats, recipients, assignments, messages, attachments, activity, assignee] = await Promise.all([
    c.env.DB.prepare('SELECT k.id, k.name FROM job_categories jc JOIN categories k ON k.id = jc.category_id WHERE jc.job_id = ?').bind(id).all(),
    c.env.DB.prepare(
      `SELECT r.id, r.contractor_id, r.response_status, r.responded_at, r.first_viewed_at, r.quote_amount_cents, r.quote_note, r.wave, r.created_at, r.revoked_at,
              COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS name, c.company, c.phone, c.insurance_status,
              (SELECT m.status FROM messages m WHERE m.recipient_id = r.id AND m.kind = 'job_notification' ORDER BY m.created_at DESC LIMIT 1) AS sms_status,
              (SELECT m.status_detail FROM messages m WHERE m.recipient_id = r.id AND m.kind = 'job_notification' ORDER BY m.created_at DESC LIMIT 1) AS sms_detail
       FROM job_recipients r JOIN contractors c ON c.id = r.contractor_id WHERE r.job_id = ? AND r.org_id = ? ORDER BY r.responded_at IS NULL, r.responded_at, c.first_name`).bind(id, o.id).all(),
    c.env.DB.prepare(
      `SELECT a.id, a.contractor_id, a.status, a.source, a.created_at, a.canceled_at, a.canceled_by, a.cancel_reason, COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS name, c.company, c.phone, c.archived_at AS contractor_archived_at, c.sms_consent
       FROM job_assignments a JOIN contractors c ON c.id = a.contractor_id WHERE a.job_id = ? AND a.org_id = ? ORDER BY a.created_at`).bind(id, o.id).all(),
    c.env.DB.prepare(
      `SELECT m.id, m.direction, m.kind, m.body, m.status, m.status_detail, m.error_code, m.created_at, m.sent_at, m.delivered_at, m.contractor_id, COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS contractor_name
       FROM messages m LEFT JOIN contractors c ON c.id = m.contractor_id WHERE m.job_id = ? AND m.org_id = ? ORDER BY m.created_at DESC LIMIT 200`).bind(id, o.id).all<{ body: string }>(),
    c.env.DB.prepare('SELECT id, filename, content_type, size, visibility, created_at FROM attachments WHERE job_id = ? AND org_id = ? ORDER BY created_at').bind(id, o.id).all(),
    c.env.DB.prepare(`SELECT a.action, a.summary, a.actor_type, a.created_at, a.contractor_id, CASE a.actor_type WHEN 'user' THEN (SELECT name FROM users WHERE id = a.actor_id) END AS actor_name FROM activity_logs a WHERE a.job_id = ? AND a.org_id = ? ORDER BY a.created_at DESC LIMIT 200`).bind(id, o.id).all(),
    job.assigned_user_id ? c.env.DB.prepare('SELECT id, name FROM users WHERE id = ?').bind(job.assigned_user_id).first() : null,
  ]);
  return c.json({
    ...job, recipient_spec: JSON.parse(job.recipient_spec || '{}'), priority: job.priority_spec ? JSON.parse(job.priority_spec) : null, priority_spec: undefined,
    when_text: formatWhen(job), categories: cats.results, recipients: recipients.results, assignments: assignments.results,
    messages: messages.results.map((m) => ({ ...m, body: m.body.replace(LINK_PLACEHOLDER, '[personal link]') })),
    attachments: attachments.results, activity: activity.results, assignee,
  });
});

jobs.patch('/:id', requireCap('jobs.write'), async (c) => {
  const o = c.get('org'), u = c.get('user'), id = c.req.param('id');
  const cur = await getJob(c.env, o.id, id);
  if (['completed', 'canceled'].includes(cur.status)) throw conflict('Closed jobs cannot be edited. Duplicate the job instead.');
  const b = await body(c, jobFields);
  await checkAssignee(c.env, o.id, b.assigned_user_id);
  const j = normalize(o, cur, b);
  if (cur.status !== 'draft') {
    if (j.mode !== cur.mode) throw conflict('The distribution mode cannot be changed after a job is published.');
    if ((j.positions_needed as number) < cur.filled_count) throw conflict(`${cur.filled_count} contractors are already assigned. Remove one before lowering the number needed.`);
  }
  const t = Date.now();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(`UPDATE jobs SET ${COLS.map((k) => `${k} = ?`).join(', ')}, scheduled_at = ?, allow_backups = ?, updated_at = ? WHERE id = ? AND org_id = ?`).bind(...COLS.map((k) => j[k]), j.scheduled_at, j.allow_backups, t, id, o.id),
    // positions_needed may have moved relative to filled_count
    c.env.DB.prepare(`UPDATE jobs SET status = CASE WHEN filled_count >= positions_needed THEN 'assigned' WHEN filled_count > 0 THEN 'partially_filled' ELSE 'open' END WHERE id = ? AND status IN ('open','partially_filled','assigned')`).bind(id),
  ];
  if (b.recipient_spec !== undefined && cur.status === 'draft') stmts.push(c.env.DB.prepare('UPDATE jobs SET recipient_spec = ? WHERE id = ?').bind(JSON.stringify(b.recipient_spec ?? {}), id));
  if (b.priority !== undefined && cur.status === 'draft') stmts.push(c.env.DB.prepare('UPDATE jobs SET priority_spec = ? WHERE id = ?').bind(b.priority ? JSON.stringify(b.priority) : null, id));
  if (b.category_ids) stmts.push(...categoryStmts(c.env, o.id, id, b.category_ids));
  await c.env.DB.batch(stmts);
  const after = await getJob(c.env, o.id, id);
  const res = cur.status === 'draft' ? { reconfirmation_requested: 0, changed: [] } : await afterJobEdit(c.env, c.executionCtx, o, cur, after, u.id);
  return c.json({ ok: true, ...res });
});

jobs.delete('/:id', requireCap('jobs.write'), async (c) => {
  const o = c.get('org');
  const job = await getJob(c.env, o.id, c.req.param('id'));
  if (job.status !== 'draft') throw conflict('Only drafts can be deleted. Cancel or archive the job instead.');
  await c.env.DB.prepare('DELETE FROM jobs WHERE id = ? AND org_id = ?').bind(job.id, o.id).run();
  return c.json({ ok: true });
});

jobs.post('/:id/preview', async (c) => {
  const o = c.get('org');
  const job = await getJob(c.env, o.id, c.req.param('id'));
  const b = await body(c, z.object({ spec: recipientSpec }));
  return c.json(await previewDispatch(c.env, o, job, b.spec as RecipientSpec));
});

/** Sending real text messages is gated on a verified email so a throwaway signup cannot be used to text people. */
function requireVerified(c: { get(k: 'user'): AppEnv['Variables']['user'] }) {
  if (!c.get('user').email_verified_at) throw new HttpError(403, 'email_unverified', 'Confirm your email address before sending jobs to contractors.');
}

jobs.post('/:id/publish', requireCap('jobs.write'), async (c) => {
  requireVerified(c);
  const o = c.get('org');
  await rateLimit(c.env, `publish:${o.id}`, 120, 3600);
  const b = await body(c, z.object({ spec: recipientSpec.optional(), ignore_quiet_hours: z.boolean().optional() }));
  const res = await publishJob(c.env, c.executionCtx, o, c.req.param('id'), { userId: c.get('user').id, spec: b.spec as RecipientSpec | undefined, ignoreQuietHours: b.ignore_quiet_hours });
  return c.json(res);
});

jobs.post('/:id/cancel', requireCap('jobs.write'), async (c) => {
  const o = c.get('org');
  const b = await body(c, z.object({ reason: str(300).optional() }));
  await cancelJob(c.env, c.executionCtx, o, await getJob(c.env, o.id, c.req.param('id')), c.get('user').id, b.reason ?? '');
  return c.json({ ok: true });
});

jobs.post('/:id/reopen', requireCap('jobs.write'), async (c) => {
  const o = c.get('org');
  const job = await getJob(c.env, o.id, c.req.param('id'));
  if (!['canceled', 'expired'].includes(job.status)) throw conflict('Only canceled or expired jobs can be reopened.');
  const b = await body(c, z.object({ response_deadline_at: z.number().int().nullable().optional() }));
  const t = Date.now();
  const deadline = b.response_deadline_at !== undefined ? b.response_deadline_at : job.response_deadline_at && job.response_deadline_at > t ? job.response_deadline_at : null;
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE jobs SET status = CASE WHEN published_at IS NULL THEN 'draft' WHEN filled_count >= positions_needed THEN 'assigned' WHEN filled_count > 0 THEN 'partially_filled' ELSE 'open' END,
      canceled_at = NULL, cancel_reason = NULL, response_deadline_at = ?, updated_at = ? WHERE id = ?`).bind(deadline, t, job.id),
    activityStmt(c.env, { orgId: o.id, jobId: job.id, actorType: 'user', actorId: c.get('user').id, action: 'job.reopened', summary: 'Job reopened', at: t }),
  ]);
  return c.json({ ok: true });
});

/** Send to more contractors (only people not already invited receive anything). */
jobs.post('/:id/redistribute', requireCap('jobs.write'), async (c) => {
  requireVerified(c);
  const o = c.get('org');
  const b = await body(c, z.object({ spec: recipientSpec, ignore_quiet_hours: z.boolean().optional() }));
  return c.json(await publishJob(c.env, c.executionCtx, o, c.req.param('id'), { userId: c.get('user').id, spec: b.spec as RecipientSpec, ignoreQuietHours: b.ignore_quiet_hours }));
});

/** Nudge contractors who have not responded. At most one reminder per contractor per hour. */
jobs.post('/:id/remind', requireCap('jobs.write'), async (c) => {
  requireVerified(c);
  const o = c.get('org');
  const job = await getJob(c.env, o.id, c.req.param('id'));
  if (!['open', 'partially_filled'].includes(job.status)) throw conflict('Reminders can only be sent for open jobs.');
  const pending = await c.env.DB.prepare(
    `SELECT r.id, r.contractor_id, c.phone FROM job_recipients r JOIN contractors c ON c.id = r.contractor_id
     WHERE r.job_id = ? AND r.response_status = 'pending' AND r.revoked_at IS NULL AND c.sms_consent = 'granted' AND c.phone IS NOT NULL AND c.archived_at IS NULL`).bind(job.id).all<{ id: string; contractor_id: string; phone: string }>();
  if (!pending.results.length) throw bad('Everyone has already responded.');
  const bucket = Math.floor(Date.now() / 3600_000);
  const stmts: D1PreparedStatement[] = [], ids: string[] = [];
  for (const r of pending.results) {
    const q = queueStmt(c.env, { org: o, contractorId: r.contractor_id, toPhone: r.phone, kind: 'reminder', body: `TaskBuzz: Still available from ${o.name}: ${job.title}, ${formatWhen(job, true)}. Respond: ${LINK_PLACEHOLDER}`, jobId: job.id, recipientId: r.id, dedupeKey: `remind:${r.id}:${bucket}`, createdBy: c.get('user').id });
    stmts.push(q.stmt); ids.push(q.id);
  }
  stmts.push(activityStmt(c.env, { orgId: o.id, jobId: job.id, actorType: 'user', actorId: c.get('user').id, action: 'job.reminder_sent', summary: `Reminder sent to ${pending.results.length} contractor${pending.results.length === 1 ? '' : 's'} who had not responded` }));
  await c.env.DB.batch(stmts);
  await enqueue(c.env, c.executionCtx, ids);
  return c.json({ reminded: pending.results.length });
});

jobs.post('/:id/status', requireCap('jobs.write'), async (c) => {
  const o = c.get('org');
  const job = await getJob(c.env, o.id, c.req.param('id'));
  const b = await body(c, z.object({ status: z.enum(['in_progress', 'completed', 'assigned']) }));
  const t = Date.now();
  const allowed: Record<string, string[]> = { in_progress: ['assigned', 'partially_filled'], completed: ['assigned', 'in_progress', 'partially_filled'], assigned: ['in_progress', 'completed'] };
  if (!allowed[b.status]!.includes(job.status)) throw conflict(`A job that is ${job.status.replace('_', ' ')} cannot be marked ${b.status.replace('_', ' ')}.`);
  if (job.filled_count === 0) throw conflict('Assign a contractor first.');
  const stmts: D1PreparedStatement[] = [];
  if (b.status === 'in_progress') stmts.push(c.env.DB.prepare(`UPDATE jobs SET status = 'in_progress', started_at = ?, updated_at = ? WHERE id = ?`).bind(t, t, job.id));
  if (b.status === 'completed') stmts.push(
    c.env.DB.prepare(`UPDATE jobs SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?`).bind(t, t, job.id),
    c.env.DB.prepare(`UPDATE job_assignments SET status = 'completed' WHERE job_id = ? AND status IN ('confirmed','needs_reconfirmation')`).bind(job.id),
    c.env.DB.prepare(`UPDATE scheduled_tasks SET status = 'canceled' WHERE job_id = ? AND status = 'pending'`).bind(job.id));
  if (b.status === 'assigned') stmts.push(
    c.env.DB.prepare(`UPDATE job_assignments SET status = 'confirmed' WHERE job_id = ? AND status = 'completed'`).bind(job.id),
    c.env.DB.prepare(`UPDATE jobs SET status = CASE WHEN filled_count >= positions_needed THEN 'assigned' ELSE 'partially_filled' END, completed_at = NULL, started_at = NULL, updated_at = ? WHERE id = ?`).bind(t, job.id));
  stmts.push(activityStmt(c.env, { orgId: o.id, jobId: job.id, actorType: 'user', actorId: c.get('user').id, action: `job.${b.status}`, summary: { in_progress: 'Marked in progress', completed: 'Marked completed', assigned: 'Moved back to assigned' }[b.status], at: t }));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

jobs.post('/:id/archive', requireCap('jobs.write'), async (c) => {
  const o = c.get('org');
  const job = await getJob(c.env, o.id, c.req.param('id'));
  const b = await body(c, z.object({ archived: z.boolean() }));
  if (b.archived && !['completed', 'canceled', 'expired', 'draft'].includes(job.status)) throw conflict('Only closed jobs can be archived.');
  await c.env.DB.prepare('UPDATE jobs SET archived_at = ? WHERE id = ?').bind(b.archived ? Date.now() : null, job.id).run();
  return c.json({ ok: true });
});

jobs.post('/:id/duplicate', requireCap('jobs.write'), async (c) => {
  const o = c.get('org'), u = c.get('user');
  const job = await getJob(c.env, o.id, c.req.param('id'));
  const id = newId('job'), t = Date.now();
  const keep = COLS.filter((k) => !['scheduled_date', 'scheduled_time', 'scheduled_end_date', 'response_deadline_at'].includes(k));
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO jobs (id, org_id, ${keep.join(', ')}, allow_backups, recipient_spec, priority_spec, template_id, created_by, created_at, updated_at) SELECT ?, org_id, ${keep.join(', ')}, allow_backups, recipient_spec, priority_spec, template_id, ?, ?, ? FROM jobs WHERE id = ?`).bind(id, u.id, t, t, job.id),
    c.env.DB.prepare('INSERT INTO job_categories (job_id, category_id) SELECT ?, category_id FROM job_categories WHERE job_id = ?').bind(id, job.id),
    activityStmt(c.env, { orgId: o.id, jobId: id, actorType: 'user', actorId: u.id, action: 'job.created', summary: `Duplicated from "${job.title}"`, at: t }),
  ]);
  return c.json({ id }, 201);
});

jobs.post('/:id/assign', requireCap('jobs.write'), async (c) => {
  const o = c.get('org');
  const b = await body(c, z.object({ contractor_id: z.string().max(40), source: z.enum(['staff_selected', 'staff_recorded']).default('staff_selected') }));
  return c.json(await staffAssign(c.env, c.executionCtx, o, c.req.param('id'), b.contractor_id, c.get('user').id, b.source), 201);
});

jobs.post('/:id/assignments/:aid/cancel', requireCap('jobs.write'), async (c) => {
  const o = c.get('org');
  const job = await getJob(c.env, o.id, c.req.param('id'));
  const b = await body(c, z.object({ reason: str(300).optional(), notify: z.boolean().default(true) }));
  const a = await c.env.DB.prepare(`SELECT a.id, a.contractor_id, a.recipient_id, a.status, COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS name FROM job_assignments a JOIN contractors c ON c.id = a.contractor_id WHERE a.id = ? AND a.job_id = ? AND a.org_id = ?`)
    .bind(c.req.param('aid'), job.id, o.id).first<{ id: string; contractor_id: string; recipient_id: string | null; status: string; name: string }>();
  if (!a) throw notFound();
  if (a.status === 'canceled') return c.json({ ok: true });
  if (job.status === 'completed') throw conflict('This job is completed.');
  await cancelAssignment(c.env, c.executionCtx, o, job, a.id, { by: 'staff', contractorId: a.contractor_id, contractorName: a.name, recipientId: a.recipient_id, userId: c.get('user').id, reason: b.reason, notifyContractor: b.notify });
  return c.json({ ok: true });
});

jobs.post('/:id/backups/offer', requireCap('jobs.write'), async (c) => {
  requireVerified(c);
  const o = c.get('org');
  const b = await body(c, z.object({ which: z.enum(['next', 'all']) }));
  return c.json(await offerToBackups(c.env, c.executionCtx, o, await getJob(c.env, o.id, c.req.param('id')), b.which, c.get('user').id));
});

// ── Attachments (R2). Never public: every download is authorised against the job's organisation. ──
const ATTACH_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'application/pdf']);
jobs.post('/:id/attachments', requireCap('jobs.write'), async (c) => {
  const o = c.get('org');
  const job = await getJob(c.env, o.id, c.req.param('id'));
  const form = await c.req.formData();
  const file = form.get('file');
  const visibility = String(form.get('visibility') ?? 'recipients');
  if (!(file instanceof File)) throw bad('Choose a file to upload.');
  if (!ATTACH_TYPES.has(file.type)) throw bad('Attachments must be images (PNG, JPEG, WebP, HEIC) or PDFs.');
  if (file.size > 10 * 1024 * 1024) throw bad('Attachments must be smaller than 10 MB.');
  if (!['recipients', 'assigned', 'internal'].includes(visibility)) throw bad('Invalid visibility.');
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM attachments WHERE job_id = ?').bind(job.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= 10) throw bad('A job can have up to 10 attachments.');
  const id = newId('att');
  const key = `orgs/${o.id}/jobs/${job.id}/${id}`;
  await files(c.env).put(key, await checkedBytes(file), { httpMetadata: { contentType: file.type } });
  await c.env.DB.prepare('INSERT INTO attachments (id, org_id, job_id, r2_key, filename, content_type, size, visibility, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(id, o.id, job.id, key, file.name.slice(0, 150), file.type, file.size, visibility, c.get('user').id, Date.now()).run();
  return c.json({ id }, 201);
});
jobs.get('/:id/attachments/:attId', async (c) => {
  const o = c.get('org');
  const a = await c.env.DB.prepare('SELECT * FROM attachments WHERE id = ? AND job_id = ? AND org_id = ?').bind(c.req.param('attId'), c.req.param('id'), o.id).first<{ r2_key: string; filename: string; content_type: string }>();
  if (!a) throw notFound();
  const obj = await files(c.env).get(a.r2_key);
  if (!obj) throw notFound();
  return new Response(obj.body, { headers: { 'content-type': a.content_type, 'content-disposition': `${a.content_type === 'application/pdf' ? 'attachment' : 'inline'}; filename="${a.filename.replace(/[^\w.\- ]/g, '_')}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } });
});
jobs.patch('/:id/attachments/:attId', requireCap('jobs.write'), async (c) => {
  const b = await body(c, z.object({ visibility: z.enum(['recipients', 'assigned', 'internal']) }));
  await c.env.DB.prepare('UPDATE attachments SET visibility = ? WHERE id = ? AND job_id = ? AND org_id = ?').bind(b.visibility, c.req.param('attId'), c.req.param('id'), c.get('org').id).run();
  return c.json({ ok: true });
});
jobs.delete('/:id/attachments/:attId', requireCap('jobs.write'), async (c) => {
  const o = c.get('org');
  const a = await c.env.DB.prepare('DELETE FROM attachments WHERE id = ? AND job_id = ? AND org_id = ? RETURNING r2_key').bind(c.req.param('attId'), c.req.param('id'), o.id).first<{ r2_key: string }>();
  if (a) await files(c.env).delete(a.r2_key);
  return c.json({ ok: true });
});

// ───────── Templates ─────────
export const templates = new Hono<AppEnv>();
templates.use('*', requireOrg);
const templateData = jobFields.pick({ title: true, description: true, special_instructions: true, required_specialties: true, duration_minutes: true, comp_type: true, comp_amount_cents: true, mode: true, positions_needed: true, category_ids: true, recipient_spec: true, urgency: true, allow_backups: true });
templates.get('/', async (c) => {
  const rows = await c.env.DB.prepare('SELECT id, name, data, use_count, last_used_at, updated_at FROM job_templates WHERE org_id = ? AND archived_at IS NULL ORDER BY use_count DESC, name').bind(c.get('org').id).all<{ data: string }>();
  return c.json(rows.results.map((r) => ({ ...r, data: JSON.parse(r.data || '{}') })));
});
templates.post('/', requireCap('templates.write'), async (c) => {
  const b = await body(c, z.object({ name: z.string().trim().min(1).max(80), data: templateData }));
  const id = newId('jtp'), t = Date.now();
  await c.env.DB.prepare('INSERT INTO job_templates (id, org_id, name, data, created_at, updated_at) VALUES (?,?,?,?,?,?)').bind(id, c.get('org').id, b.name, JSON.stringify(b.data), t, t).run();
  return c.json({ id }, 201);
});
templates.put('/:id', requireCap('templates.write'), async (c) => {
  const b = await body(c, z.object({ name: z.string().trim().min(1).max(80), data: templateData }));
  const r = await c.env.DB.prepare('UPDATE job_templates SET name = ?, data = ?, updated_at = ? WHERE id = ? AND org_id = ?').bind(b.name, JSON.stringify(b.data), Date.now(), c.req.param('id'), c.get('org').id).run();
  if (!r.meta.changes) throw notFound();
  return c.json({ ok: true });
});
templates.delete('/:id', requireCap('templates.write'), async (c) => {
  await c.env.DB.prepare('UPDATE job_templates SET archived_at = ? WHERE id = ? AND org_id = ?').bind(Date.now(), c.req.param('id'), c.get('org').id).run();
  return c.json({ ok: true });
});

