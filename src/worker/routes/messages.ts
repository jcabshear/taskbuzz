import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { rateLimit, requireCap, requireOrg } from '../lib/auth';
import { bad, conflict, HttpError, notFound, senderKey } from '../lib/util';
import { body, pageParams } from '../lib/validate';
import { activityStmt } from '../services/activity';
import { enqueue, LINK_PLACEHOLDER, queueStmt, withCompliance } from '../services/outbox';

export const messages = new Hono<AppEnv>();
messages.use('*', requireOrg);

const redact = <T extends { body: string }>(m: T): T => ({ ...m, body: m.body.replace(LINK_PLACEHOLDER, '[personal link]') });

/** Flat, filterable history of everything sent and received. */
messages.get('/', async (c) => {
  const o = c.get('org');
  const { page, size, offset } = pageParams(c);
  const where = ['m.org_id = ?1'];
  const binds: unknown[] = [o.id];
  const add = (v: unknown) => { binds.push(v); return `?${binds.length}`; };
  const q = c.req.query.bind(c.req);
  if (q('contractor')) where.push(`m.contractor_id = ${add(q('contractor'))}`);
  if (q('job')) where.push(`m.job_id = ${add(q('job'))}`);
  if (q('direction') === 'inbound' || q('direction') === 'outbound') where.push(`m.direction = ${add(q('direction'))}`);
  if (q('kind')) where.push(`m.kind = ${add(q('kind'))}`);
  const st = q('status');
  if (st === 'problem') where.push(`m.status IN ('failed','undelivered','skipped','ambiguous')`);
  else if (st) where.push(`m.status = ${add(st)}`);
  const sql = `FROM messages m WHERE ${where.join(' AND ')}`;
  const [rows, total] = await Promise.all([
    c.env.DB.prepare(
      `SELECT m.id, m.direction, m.kind, m.body, m.status, m.status_detail, m.error_code, m.segments, m.created_at, m.sent_at, m.delivered_at, m.contractor_id, m.job_id,
              (SELECT COALESCE(NULLIF(trim(first_name || ' ' || last_name), ''), company) FROM contractors WHERE id = m.contractor_id) AS contractor_name, (SELECT title FROM jobs WHERE id = m.job_id) AS job_title
       ${sql} ORDER BY m.created_at DESC LIMIT ${size} OFFSET ${offset}`).bind(...binds).all<{ body: string }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n ${sql}`).bind(...binds).first<{ n: number }>(),
  ]);
  return c.json({ items: rows.results.map(redact), total: total?.n ?? 0, page, page_size: size });
});

/** One row per contractor with their latest message — the inbox view. */
messages.get('/conversations', async (c) => {
  const o = c.get('org');
  const rows = await c.env.DB.prepare(
    `SELECT c.id AS contractor_id, COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS name, c.company, c.sms_consent, m.body, m.direction, m.kind, m.status, m.created_at,
            (SELECT COUNT(*) FROM messages x WHERE x.contractor_id = c.id AND x.direction = 'inbound' AND x.kind = 'inbound'
               AND x.created_at > COALESCE((SELECT MAX(y.created_at) FROM messages y WHERE y.contractor_id = c.id AND y.direction = 'outbound'), 0)) AS unanswered
     FROM contractors c JOIN messages m ON m.id = (SELECT id FROM messages WHERE contractor_id = c.id AND org_id = ?1 ORDER BY created_at DESC LIMIT 1)
     WHERE c.org_id = ?1 ORDER BY m.created_at DESC LIMIT 200`).bind(o.id).all<{ body: string }>();
  return c.json(rows.results.map(redact));
});

messages.get('/thread/:contractorId', async (c) => {
  const o = c.get('org'), id = c.req.param('contractorId');
  const contractor = await c.env.DB.prepare(
    `SELECT c.id, COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS name, c.company, c.phone, c.sms_consent, c.archived_at,
            (SELECT 1 FROM sms_suppressions s WHERE s.phone = c.phone AND s.sender_key = ?3) AS suppressed FROM contractors c WHERE c.id = ?1 AND c.org_id = ?2`).bind(id, o.id, senderKey(o)).first<Record<string, unknown>>();
  if (!contractor) throw notFound('Contractor not found');
  const rows = await c.env.DB.prepare(
    `SELECT m.id, m.direction, m.kind, m.body, m.status, m.status_detail, m.error_code, m.created_at, m.sent_at, m.delivered_at, m.job_id, (SELECT title FROM jobs WHERE id = m.job_id) AS job_title,
            (SELECT name FROM users WHERE id = m.created_by) AS sent_by
     FROM messages m WHERE m.contractor_id = ? AND m.org_id = ? ORDER BY m.created_at DESC LIMIT 200`).bind(id, o.id).all<{ body: string }>();
  return c.json({ contractor: { ...contractor, can_text: contractor.sms_consent === 'granted' && !contractor.suppressed && !contractor.archived_at && !!contractor.phone }, messages: rows.results.map(redact).reverse() });
});

/** One-to-one operational message. There is deliberately no bulk free-text endpoint: TaskBuzz is not a broadcast tool. */
messages.post('/thread/:contractorId', requireCap('messages.send'), async (c) => {
  const o = c.get('org'), u = c.get('user'), id = c.req.param('contractorId');
  if (!u.email_verified_at) throw new HttpError(403, 'email_unverified', 'Confirm your email address before texting contractors.');
  const b = await body(c, z.object({ body: z.string().trim().min(1, 'Write a message').max(480), job_id: z.string().max(40).optional() }));
  await rateLimit(c.env, `direct:${o.id}`, 120, 3600);
  await rateLimit(c.env, `direct:${o.id}:${id}`, 10, 600);
  const contractor = await c.env.DB.prepare(`SELECT id, phone, sms_consent, archived_at, (SELECT 1 FROM sms_suppressions s WHERE s.phone = contractors.phone AND s.sender_key = ?3) AS suppressed FROM contractors WHERE id = ?1 AND org_id = ?2`)
    .bind(id, o.id, senderKey(o)).first<{ id: string; phone: string | null; sms_consent: string; archived_at: number | null; suppressed: number | null }>();
  if (!contractor || contractor.archived_at) throw notFound('Contractor not found');
  if (!contractor.phone) throw bad('This contractor has no mobile number.');
  if (contractor.suppressed || contractor.sms_consent === 'revoked') throw conflict('This contractor has opted out of text messages.', 'opted_out');
  if (contractor.sms_consent !== 'granted') throw conflict('This contractor has not given SMS consent yet. Share their onboarding link first.', 'no_consent');
  if (/https?:\/\//i.test(b.body)) throw bad('Links cannot be included in messages.');
  let jobId: string | null = null;
  if (b.job_id) jobId = (await c.env.DB.prepare('SELECT id FROM jobs WHERE id = ? AND org_id = ?').bind(b.job_id, o.id).first<{ id: string }>())?.id ?? null;
  const text = withCompliance(`${o.name}: ${b.body}`, { stopFooter: false });
  const q = queueStmt(c.env, { org: o, contractorId: id, toPhone: contractor.phone, kind: 'direct', body: text, jobId, dedupeKey: `direct:${crypto.randomUUID()}`, createdBy: u.id });
  await c.env.DB.batch([q.stmt, activityStmt(c.env, { orgId: o.id, contractorId: id, jobId, actorType: 'user', actorId: u.id, action: 'message.sent', summary: 'Sent a text message' })]);
  await enqueue(c.env, c.executionCtx, [q.id]);
  return c.json({ id: q.id }, 201);
});
