import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { requireUser } from '../lib/auth';
import { deriveToken, HttpError, normalizePhone } from '../lib/util';
import { body } from '../lib/validate';
import { handleInbound } from '../services/inbound';
import { LINK_PLACEHOLDER } from '../services/outbox';
import { runCron } from '../services/tasks';

/**
 * Development tools: a phone simulator and mailbox so the whole product can be exercised with the mock
 * SMS adapter and no email provider. The entire router returns 404 in production.
 */
export const dev = new Hono<AppEnv>();
dev.use('*', async (c, next) => {
  if (c.env.APP_ENV === 'production') throw new HttpError(404, 'not_found', 'Not found');
  await next();
});

/** Texts "received" by contractors of the organisations the signed-in user belongs to. */
dev.get('/sms', requireUser, async (c) => {
  if (c.env.SMS_PROVIDER !== 'mock') throw new HttpError(404, 'not_found', 'Not found');
  const rows = await c.env.DB.prepare(
    `SELECT m.id, m.direction, m.kind, m.body, m.status, m.status_detail, m.to_phone, m.from_phone, m.recipient_id, m.created_at, m.send_after, COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS contractor_name, o.name AS org_name,
            (SELECT token_version FROM job_recipients WHERE id = m.recipient_id) AS token_version
     FROM messages m JOIN organizations o ON o.id = m.org_id LEFT JOIN contractors c ON c.id = m.contractor_id
     WHERE m.org_id IN (SELECT org_id FROM memberships WHERE user_id = ?) ORDER BY m.created_at DESC LIMIT 150`).bind(c.get('user').id)
    .all<{ body: string; recipient_id: string | null; token_version: number | null; direction: string; to_phone: string; from_phone: string | null }>();
  const items = await Promise.all(rows.results.map(async (m) => {
    let link: string | null = null;
    if (m.recipient_id && m.body.includes(LINK_PLACEHOLDER)) link = `/j/${await deriveToken(c.env, 'job', m.recipient_id, m.token_version ?? 1)}`;
    return { ...m, body: link ? m.body.replace(LINK_PLACEHOLDER, `${c.env.APP_URL}${link}`) : m.body, link, phone: m.direction === 'inbound' ? m.from_phone : m.to_phone };
  }));
  return c.json({ items });
});

/** Simulate a contractor texting back (STOP, HELP, START or free text). */
dev.post('/sms/inbound', requireUser, async (c) => {
  if (c.env.SMS_PROVIDER !== 'mock') throw new HttpError(404, 'not_found', 'Not found');
  const b = await body(c, z.object({ from: z.string(), body: z.string().max(1600) }));
  const from = normalizePhone(b.from);
  if (!from) throw new HttpError(400, 'bad_request', 'Invalid phone number');
  const owns = await c.env.DB.prepare('SELECT 1 FROM contractors WHERE phone = ? AND org_id IN (SELECT org_id FROM memberships WHERE user_id = ?)').bind(from, c.get('user').id).first();
  if (!owns) throw new HttpError(403, 'forbidden', 'That number is not one of your contractors.');
  const res = await handleInbound({ ...c.env, TWILIO_HANDLES_OPT_OUT: 'false' }, c.executionCtx, { from, to: '+15005550006', body: b.body, sid: 'SMmockin' + crypto.randomUUID().replace(/-/g, '') });
  return c.json(res);
});

dev.get('/emails', requireUser, async (c) => {
  const rows = await c.env.DB.prepare('SELECT id, to_email, subject, body, created_at FROM dev_emails WHERE to_email = ? ORDER BY created_at DESC LIMIT 50').bind(c.get('user').email).all();
  return c.json({ items: rows.results });
});

/** Run the cron sweep on demand (local dev has no scheduler unless you hit /cdn-cgi/handler/scheduled). */
dev.post('/cron', requireUser, async (c) => c.json(await runCron(c.env, c.executionCtx)));
