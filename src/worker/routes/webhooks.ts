import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { HttpError, log } from '../lib/util';
import { handleInbound } from '../services/inbound';
import { applyDeliveryStatus } from '../services/outbox';
import { validTwilioSignature } from '../services/sms-provider';

export const webhooks = new Hono<AppEnv>();

const twiml = (message?: string | null) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${message ? `<Message>${message.replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch]!))}</Message>` : ''}</Response>`, { headers: { 'content-type': 'text/xml' } });

/** Every Twilio webhook is authenticated by its signature before anything is read from it. */
async function verified(c: { env: AppEnv['Bindings']; req: { raw: Request; header(n: string): string | undefined; url: string } }): Promise<Record<string, string>> {
  if (!c.env.TWILIO_AUTH_TOKEN) throw new HttpError(503, 'unconfigured', 'Twilio is not configured');
  const form = await c.req.raw.formData();
  const params: Record<string, string> = {};
  form.forEach((v, k) => { if (typeof v === 'string') params[k] = v; });
  // Twilio signs the exact public URL it called. Behind Cloudflare that is APP_URL + path + query.
  const u = new URL(c.req.url);
  const url = `${c.env.APP_URL}${u.pathname}${u.search}`;
  if (!(await validTwilioSignature(c.env.TWILIO_AUTH_TOKEN, c.req.header('x-twilio-signature'), url, params))) {
    log('warn', 'webhook.bad_signature', { path: u.pathname });
    throw new HttpError(403, 'bad_signature', 'Invalid signature');
  }
  return params;
}

webhooks.post('/twilio/status', async (c) => {
  const p = await verified(c);
  const sid = p.MessageSid ?? p.SmsSid, status = p.MessageStatus ?? p.SmsStatus;
  if (!sid || !status) return c.body(null, 204);
  // Idempotent: the same (sid, status) is processed once; and statuses can only move a message forward.
  const first = await c.env.DB.prepare('INSERT OR IGNORE INTO webhook_events (id, received_at) VALUES (?, ?)').bind(`twilio:status:${sid}:${status}`, Date.now()).run();
  if (!first.meta.changes) return c.body(null, 204);
  const res = await applyDeliveryStatus(c.env, sid, status, p.ErrorCode || null);
  if (res === 'unknown_message') {
    // The callback beat our own write of the SID. Park it; the sender applies it as soon as the SID is stored.
    await c.env.DB.prepare('INSERT OR IGNORE INTO pending_callbacks (sid, status, error_code, received_at) VALUES (?,?,?,?)').bind(sid, status, p.ErrorCode || null, Date.now()).run();
  }
  return c.body(null, 204);
});

webhooks.post('/twilio/inbound', async (c) => {
  const p = await verified(c);
  if (!p.MessageSid || !p.From) return twiml();
  const res = await handleInbound(c.env, c.executionCtx, { from: p.From, to: p.To ?? '', body: p.Body ?? '', sid: p.MessageSid, optOutType: p.OptOutType, messagingServiceSid: p.MessagingServiceSid });
  return twiml(res.reply);
});
