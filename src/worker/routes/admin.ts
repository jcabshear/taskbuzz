import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { audit, requirePlatformAdmin } from '../lib/auth';
import { clientIp, conflict, maskPhone, newId, notFound, period } from '../lib/util';
import { body, pageParams } from '../lib/validate';
import { TEMPLATE_KINDS } from '../services/dispatch';
import { enqueue, LINK_PLACEHOLDER, withCompliance } from '../services/outbox';

/**
 * Platform administration. Separate surface, separate guard (is_platform_admin), every access audited.
 * Deliberately exposes operational metadata — counts, statuses, error codes, masked numbers — and never
 * message bodies, addresses, notes or documents.
 */
export const admin = new Hono<AppEnv>();
admin.use('*', requirePlatformAdmin);
admin.use('*', async (c, next) => {
  await next();
  c.executionCtx.waitUntil(audit(c.env, { userId: c.get('user').id, action: `admin.${c.req.method.toLowerCase()}`, target: new URL(c.req.url).pathname, ip: clientIp(c.req.raw) }));
});

admin.get('/overview', async (c) => {
  const t = Date.now(), d = t - 86400_000, p = period();
  const [m, errors, failedTasks] = await Promise.all([
    c.env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM organizations WHERE status <> 'deleted') AS organizations,
              (SELECT COUNT(*) FROM organizations WHERE status = 'suspended') AS suspended,
              (SELECT COUNT(*) FROM subscriptions WHERE status = 'active') AS active_subscriptions,
              (SELECT COUNT(*) FROM subscriptions WHERE status = 'trialing') AS trialing,
              (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL) AS users,
              (SELECT COUNT(*) FROM contractors WHERE archived_at IS NULL) AS contractors,
              (SELECT COUNT(*) FROM jobs) AS jobs,
              (SELECT COUNT(*) FROM jobs WHERE published_at >= ?1) AS jobs_24h,
              (SELECT COUNT(*) FROM messages WHERE direction = 'outbound' AND provider_sid IS NOT NULL AND created_at >= ?1) AS sms_24h,
              (SELECT COUNT(*) FROM messages WHERE direction = 'outbound' AND status = 'delivered' AND created_at >= ?1) AS sms_delivered_24h,
              (SELECT COUNT(*) FROM messages WHERE direction = 'outbound' AND status IN ('failed','undelivered') AND created_at >= ?1) AS sms_failed_24h,
              (SELECT COUNT(*) FROM messages WHERE status IN ('queued','sending','ambiguous')) AS sms_in_flight,
              (SELECT COALESCE(SUM(quantity),0) FROM usage_records WHERE period = ?2 AND metric = 'sms_segments_out') AS segments_month,
              (SELECT COALESCE(SUM(quantity),0) FROM usage_records WHERE period = ?2 AND metric = 'sms_est_cost_micros') AS est_cost_micros_month,
              (SELECT COALESCE(SUM(actual_cost_micros),0) FROM messages WHERE created_at >= ?3) AS actual_cost_micros_30d,
              (SELECT COUNT(*) FROM scheduled_tasks WHERE status = 'failed') AS failed_tasks,
              (SELECT COUNT(*) FROM scheduled_tasks WHERE status = 'pending' AND run_at < ?4) AS overdue_tasks,
              (SELECT COUNT(*) FROM error_logs WHERE created_at >= ?1) AS errors_24h,
              (SELECT COUNT(*) FROM messages WHERE direction = 'inbound' AND org_id IS NULL AND created_at >= ?3) AS unrouted_inbound_30d`).bind(d, p, t - 30 * 86400_000, t - 5 * 60_000).first(),
    c.env.DB.prepare('SELECT id, source, message, org_id, created_at FROM error_logs ORDER BY created_at DESC LIMIT 15').all(),
    c.env.DB.prepare(`SELECT t.id, t.kind, t.org_id, t.job_id, t.run_at, t.attempts, t.last_error, (SELECT name FROM organizations WHERE id = t.org_id) AS org_name FROM scheduled_tasks t WHERE t.status = 'failed' ORDER BY t.run_at DESC LIMIT 15`).all(),
  ]);
  return c.json({ metrics: m, recent_errors: errors.results, failed_tasks: failedTasks.results, sms_provider: c.env.SMS_PROVIDER, env: c.env.APP_ENV });
});

admin.get('/organizations', async (c) => {
  const { page, size, offset } = pageParams(c, 50);
  const q = c.req.query('q')?.trim();
  const p = period();
  const rows = await c.env.DB.prepare(
    `SELECT o.id, o.name, o.status, o.timezone, o.created_at, o.messaging_service_sid IS NOT NULL OR o.sms_from_number IS NOT NULL AS dedicated_sender,
            s.plan, s.status AS subscription_status,
            (SELECT COUNT(*) FROM memberships WHERE org_id = o.id) AS members,
            (SELECT COUNT(*) FROM contractors WHERE org_id = o.id AND archived_at IS NULL) AS contractors,
            (SELECT COUNT(*) FROM jobs WHERE org_id = o.id) AS jobs,
            (SELECT COALESCE(SUM(quantity),0) FROM usage_records WHERE org_id = o.id AND period = ?1 AND metric = 'sms_segments_out') AS segments_month,
            (SELECT COALESCE(SUM(quantity),0) FROM usage_records WHERE org_id = o.id AND period = ?1 AND metric = 'sms_est_cost_micros') AS est_cost_micros_month,
            (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = o.id AND m.role = 'owner' ORDER BY m.created_at LIMIT 1) AS owner_email
     FROM organizations o LEFT JOIN subscriptions s ON s.org_id = o.id WHERE o.status <> 'deleted' ${q ? 'AND o.name LIKE ?2' : ''} ORDER BY o.created_at DESC LIMIT ${size} OFFSET ${offset}`).bind(...(q ? [p, `%${q}%`] : [p])).all();
  return c.json({ items: rows.results, page });
});

admin.patch('/organizations/:id', async (c) => {
  const b = await body(c, z.object({
    status: z.enum(['active', 'suspended']).optional(), reason: z.string().max(300).optional(),
    messaging_service_sid: z.string().regex(/^MG[0-9a-f]{32}$/i).nullable().optional(), sms_from_number: z.string().regex(/^\+\d{8,15}$/).nullable().optional(),
    plan: z.string().max(40).optional(), subscription_status: z.enum(['trialing', 'active', 'past_due', 'canceled', 'paused']).optional(),
    limits: z.object({ team_members: z.number().int().nullable(), contractors: z.number().int().nullable(), sms_included: z.number().int().nullable() }).partial().optional(),
  }));
  const id = c.req.param('id');
  const org = await c.env.DB.prepare('SELECT id FROM organizations WHERE id = ?').bind(id).first();
  if (!org) throw notFound();
  const t = Date.now();
  const stmts: D1PreparedStatement[] = [];
  if (b.status) {
    stmts.push(c.env.DB.prepare('UPDATE organizations SET status = ?, updated_at = ? WHERE id = ?').bind(b.status, t, id));
    // Suspension stops anything still waiting to be sent.
    if (b.status === 'suspended') stmts.push(c.env.DB.prepare(`UPDATE messages SET status = 'canceled', status_detail = 'organization_suspended' WHERE org_id = ? AND status = 'queued'`).bind(id));
  }
  if (b.messaging_service_sid !== undefined) stmts.push(c.env.DB.prepare('UPDATE organizations SET messaging_service_sid = ? WHERE id = ?').bind(b.messaging_service_sid, id));
  if (b.sms_from_number !== undefined) stmts.push(c.env.DB.prepare('UPDATE organizations SET sms_from_number = ? WHERE id = ?').bind(b.sms_from_number, id));
  if (b.plan || b.subscription_status || b.limits) stmts.push(c.env.DB.prepare(`UPDATE subscriptions SET plan = COALESCE(?, plan), status = COALESCE(?, status), limits = COALESCE(?, limits), updated_at = ? WHERE org_id = ?`).bind(b.plan ?? null, b.subscription_status ?? null, b.limits ? JSON.stringify(b.limits) : null, t, id));
  if (stmts.length) await c.env.DB.batch(stmts);
  await audit(c.env, { orgId: id, userId: c.get('user').id, action: 'admin.org_updated', target: id, data: b, ip: clientIp(c.req.raw) });
  return c.json({ ok: true });
});

/** Dispatch investigation: metadata only. Bodies are never returned and numbers are masked. */
admin.get('/messages', async (c) => {
  const { size, offset } = pageParams(c, 50);
  const st = c.req.query('status') ?? 'problem';
  const where = st === 'problem' ? `m.status IN ('failed','undelivered','ambiguous','skipped')` : st === 'in_flight' ? `m.status IN ('queued','sending','ambiguous')` : st === 'unrouted' ? `m.direction = 'inbound' AND m.org_id IS NULL` : '1=1';
  const org = c.req.query('org');
  const rows = await c.env.DB.prepare(
    `SELECT m.id, m.org_id, (SELECT name FROM organizations WHERE id = m.org_id) AS org_name, m.direction, m.kind, m.status, m.status_detail, m.error_code, m.attempts, m.segments, m.to_phone, m.provider_sid, m.job_id, m.created_at, m.sent_at
     FROM messages m WHERE ${where} ${org ? 'AND m.org_id = ?1' : ''} ORDER BY m.created_at DESC LIMIT ${size} OFFSET ${offset}`).bind(...(org ? [org] : [])).all<{ to_phone: string }>();
  return c.json({ items: rows.results.map((r) => ({ ...r, to_phone: maskPhone(r.to_phone) })) });
});

/**
 * Retry a failed/skipped message. It goes back through the normal sender, so consent, suppression, job state
 * and the compare-and-set claim all apply again — an admin cannot force a text to an opted-out number, and a
 * message that the provider already accepted (it has a SID) can never be re-sent.
 */
admin.post('/messages/:id/retry', async (c) => {
  const m = await c.env.DB.prepare('SELECT id, status, provider_sid, direction FROM messages WHERE id = ?').bind(c.req.param('id')).first<{ id: string; status: string; provider_sid: string | null; direction: string }>();
  if (!m || m.direction !== 'outbound') throw notFound();
  if (m.provider_sid) throw conflict('The provider already accepted this message; re-sending would duplicate it.');
  if (!['failed', 'skipped', 'canceled'].includes(m.status)) throw conflict(`A message that is ${m.status} cannot be retried.`);
  await c.env.DB.prepare(`UPDATE messages SET status = 'queued', send_after = 0, attempts = 0, enqueued_at = NULL, status_detail = 'admin retry', error_code = NULL WHERE id = ? AND status = ?`).bind(m.id, m.status).run();
  await enqueue(c.env, c.executionCtx, [m.id]);
  return c.json({ ok: true });
});

admin.get('/tasks', async (c) => {
  const st = c.req.query('status') ?? 'failed';
  const rows = await c.env.DB.prepare(`SELECT t.id, t.kind, t.org_id, (SELECT name FROM organizations WHERE id = t.org_id) AS org_name, t.job_id, t.run_at, t.status, t.attempts, t.last_error, t.finished_at FROM scheduled_tasks t WHERE t.status = ? ORDER BY t.run_at DESC LIMIT 100`).bind(st).all();
  return c.json({ items: rows.results });
});
/** Re-run a failed task. Any SMS it creates is deduplicated on the task id, so this cannot double-send. */
admin.post('/tasks/:id/retry', async (c) => {
  const r = await c.env.DB.prepare(`UPDATE scheduled_tasks SET status = 'pending', run_at = ?, attempts = 0 WHERE id = ? AND status = 'failed'`).bind(Date.now(), c.req.param('id')).run();
  if (!r.meta.changes) throw conflict('Only failed tasks can be retried.');
  return c.json({ ok: true });
});

admin.get('/errors', async (c) => {
  const rows = await c.env.DB.prepare('SELECT id, source, message, context, org_id, created_at FROM error_logs ORDER BY created_at DESC LIMIT 200').all();
  return c.json({ items: rows.results });
});
admin.get('/audit', async (c) => {
  const org = c.req.query('org');
  const rows = await c.env.DB.prepare(`SELECT a.id, a.org_id, a.user_id, (SELECT email FROM users WHERE id = a.user_id) AS user_email, a.action, a.target, a.ip, a.created_at FROM audit_logs a ${org ? 'WHERE a.org_id = ?1' : ''} ORDER BY a.created_at DESC LIMIT 200`).bind(...(org ? [org] : [])).all();
  return c.json({ items: rows.results });
});

/** Compliance overview: consent sources and opt-outs across the platform. */
admin.get('/compliance', async (c) => {
  const since = Date.now() - 30 * 86400_000;
  const [consent, suppressions, optOuts, noConsentBlocks] = await Promise.all([
    c.env.DB.prepare(`SELECT source, status, COUNT(*) AS n FROM sms_consents WHERE created_at >= ? GROUP BY source, status ORDER BY n DESC`).bind(since).all(),
    c.env.DB.prepare('SELECT COUNT(*) AS n FROM sms_suppressions').first<{ n: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM messages WHERE direction = 'inbound' AND kind = 'opt_out' AND created_at >= ?`).bind(since).first<{ n: number }>(),
    c.env.DB.prepare(`SELECT status_detail, COUNT(*) AS n FROM messages WHERE status = 'skipped' AND created_at >= ? GROUP BY status_detail`).bind(since).all(),
  ]);
  return c.json({ consent_events_30d: consent.results, suppressed_numbers: suppressions?.n ?? 0, opt_outs_30d: optOuts?.n ?? 0, blocked_sends_30d: noConsentBlocks.results });
});

admin.get('/sms-templates', async (c) => {
  const rows = await c.env.DB.prepare('SELECT kind, body FROM sms_templates WHERE org_id IS NULL').all<{ kind: string; body: string }>();
  return c.json(Object.entries(TEMPLATE_KINDS).map(([kind, t]) => ({ kind, label: t.label, variables: t.vars, built_in: t.default, body: rows.results.find((r) => r.kind === kind)?.body ?? t.default })));
});
admin.put('/sms-templates/:kind', async (c) => {
  const kind = c.req.param('kind');
  if (!TEMPLATE_KINDS[kind]) throw notFound();
  const b = await body(c, z.object({ body: z.string().trim().max(600).nullable() }));
  await c.env.DB.prepare('DELETE FROM sms_templates WHERE org_id IS NULL AND kind = ?').bind(kind).run();
  if (b.body) {
    if (!b.body.includes(LINK_PLACEHOLDER)) throw conflict('The template must include {link}.');
    await c.env.DB.prepare('INSERT INTO sms_templates (id, org_id, kind, body, updated_at) VALUES (?, NULL, ?, ?, ?)').bind(newId('tpl'), kind, withCompliance(b.body, { stopFooter: kind === 'job_notification' }), Date.now()).run();
  }
  return c.json({ ok: true });
});
