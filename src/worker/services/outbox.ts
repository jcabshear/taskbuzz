import { formatUsPhone, smsSegments, STOP_FOOTER } from '../../shared/constants';
import type { Env, OrgRow } from '../env';
import { deriveToken, log, newId, period, recordError, senderKey } from '../lib/util';
import { getProvider, INVALID_NUMBER_CODES, OPTED_OUT_CODES } from './sms-provider';

/**
 * Durable outbox.
 *
 *   1. The business change and its `messages` rows (status = 'queued') are written in ONE D1 batch.
 *   2. After commit, ids are pushed to Cloudflare Queues. If that push is lost, the every-minute
 *      cron sweep re-enqueues any due 'queued' row, so nothing depends on the push succeeding.
 *   3. The consumer claims a row with a compare-and-set (queued → sending). Two deliveries of the
 *      same queue message therefore cannot both send.
 *   4. Consent, suppression and job state are re-checked at the moment of sending.
 *   5. An outcome without a definitive provider answer becomes 'ambiguous' and is reconciled against
 *      the provider instead of being retried blindly.
 */

export type MessageKind =
  | 'job_notification' | 'assignment_confirmation' | 'job_filled' | 'job_canceled' | 'job_updated'
  | 'reminder' | 'backup_offer' | 'direct' | 'onboarding_reminder' | 'opt_in';

export interface QueueInput {
  org: Pick<OrgRow, 'id' | 'messaging_service_sid' | 'sms_from_number'>;
  contractorId: string;
  toPhone: string;
  kind: MessageKind;
  /** May contain the literal {link}; it is replaced with the recipient's personal link at send time. */
  body: string;
  jobId?: string | null;
  recipientId?: string | null;
  dedupeKey: string;
  sendAfter?: number;
  createdBy?: string | null;
  /** Only insert when this SQL condition holds (lets the row join a conditional atomic batch). */
  onlyIf?: { sql: string; binds: unknown[] };
}

export const LINK_PLACEHOLDER = '{link}';
const LINK_LENGTH_ESTIMATE = (env: Env) => `${env.APP_URL}/j/`.length + 22;

export function estimateSegments(env: Env, body: string): number {
  return smsSegments(body.replace(LINK_PLACEHOLDER, 'x'.repeat(LINK_LENGTH_ESTIMATE(env)))).segments;
}
export const costPerSegmentMicros = (env: Env) => Number(env.SMS_EST_COST_MICROS_PER_SEGMENT ?? 11000);

/** Ensures mandatory compliance language is present regardless of template customisation. */
export function withCompliance(body: string, opts: { stopFooter: boolean }): string {
  let b = body.trim();
  if (!/^TaskBuzz[:\s]/i.test(b)) b = `TaskBuzz: ${b}`;
  if (opts.stopFooter && !/\bSTOP\b/.test(b)) b = `${b}\n${STOP_FOOTER}`;
  return b;
}

export function queueStmt(env: Env, m: QueueInput): { id: string; stmt: D1PreparedStatement } {
  const id = newId('msg');
  const segments = estimateSegments(env, m.body);
  const vals = [id, m.org.id, m.contractorId, m.jobId ?? null, m.recipientId ?? null, m.kind, m.body, m.toPhone, senderKey(m.org),
    segments, segments * costPerSegmentMicros(env), m.dedupeKey, m.sendAfter ?? 0, m.createdBy ?? null, Date.now()];
  const cols = `(id, org_id, contractor_id, job_id, recipient_id, direction, kind, body, to_phone, sender_key, status, segments, est_cost_micros, dedupe_key, send_after, created_by, created_at)`;
  const select = `SELECT ?,?,?,?,?,'outbound',?,?,?,?,'queued',?,?,?,?,?,?`;
  const stmt = m.onlyIf
    ? env.DB.prepare(`INSERT OR IGNORE INTO messages ${cols} ${select} WHERE ${m.onlyIf.sql}`).bind(...vals, ...m.onlyIf.binds)
    : env.DB.prepare(`INSERT OR IGNORE INTO messages ${cols} ${select}`).bind(...vals);
  return { id, stmt };
}

/** Push committed outbox rows to the queue (or process inline when no queue is bound, e.g. unit tests). */
export async function enqueue(env: Env, ctx: { waitUntil(p: Promise<unknown>): void } | null, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const t = Date.now();
  const marks = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    marks.push(env.DB.prepare(`UPDATE messages SET enqueued_at = ? WHERE status = 'queued' AND id IN (${chunk.map(() => '?').join(',')})`).bind(t, ...chunk));
  }
  await env.DB.batch(marks);
  if (env.SMS_QUEUE) {
    try {
      for (let i = 0; i < ids.length; i += 100) await env.SMS_QUEUE.sendBatch(ids.slice(i, i + 100).map((messageId) => ({ body: { messageId } })));
      return;
    } catch (err) {
      // Not fatal: the cron sweep will pick the rows up.
      await recordError(env, 'outbox.enqueue_failed', err, { count: ids.length });
      return;
    }
  }
  const run = (async () => { for (const id of ids) await processMessage(env, id); })();
  if (ctx) ctx.waitUntil(run); else await run;
}

interface MsgRow {
  id: string; org_id: string; contractor_id: string | null; job_id: string | null; recipient_id: string | null; kind: MessageKind;
  body: string; to_phone: string; sender_key: string; status: string; attempts: number; segments: number; est_cost_micros: number; sending_started_at: number | null;
}

const RETRY_DELAYS = [30_000, 120_000, 600_000];
const NEEDS_OPEN_JOB = new Set<MessageKind>(['job_notification', 'backup_offer']);

export async function processMessage(env: Env, id: string): Promise<string> {
  const t = Date.now();
  // Compare-and-set claim. Only one worker can move a row out of 'queued'.
  const m = await env.DB.prepare(
    `UPDATE messages SET status = 'sending', attempts = attempts + 1, sending_started_at = ?1
     WHERE id = ?2 AND status = 'queued' AND send_after <= ?1 RETURNING *`,
  ).bind(t, id).first<MsgRow>();
  if (!m) return 'not_claimed';

  const finish = async (status: string, detail: string | null, extra: Record<string, unknown> = {}) => {
    const sets = ['status = ?', 'status_detail = ?'], binds: unknown[] = [status, detail];
    for (const [k, v] of Object.entries(extra)) { sets.push(`${k} = ?`); binds.push(v); }
    await env.DB.prepare(`UPDATE messages SET ${sets.join(', ')} WHERE id = ?`).bind(...binds, m.id).run();
    return status;
  };

  try {
    // ── Re-check everything that may have changed while the message sat in the queue ──
    const ctx = await env.DB.prepare(
      `SELECT c.sms_consent, c.archived_at, c.phone, o.status AS org_status, o.messaging_service_sid, o.sms_from_number,
              j.status AS job_status, j.mode AS job_mode, r.revoked_at, r.response_status, r.token_version,
              (SELECT 1 FROM sms_suppressions s WHERE s.phone = ?2 AND s.sender_key = ?3) AS suppressed
       FROM messages m
       LEFT JOIN contractors c ON c.id = m.contractor_id
       LEFT JOIN organizations o ON o.id = m.org_id
       LEFT JOIN jobs j ON j.id = m.job_id
       LEFT JOIN job_recipients r ON r.id = m.recipient_id
       WHERE m.id = ?1`,
    ).bind(m.id, m.to_phone, m.sender_key).first<{
      sms_consent: string | null; archived_at: number | null; phone: string | null; org_status: string | null; messaging_service_sid: string | null; sms_from_number: string | null;
      job_status: string | null; job_mode: string | null; revoked_at: number | null; response_status: string | null; token_version: number | null; suppressed: number | null;
    }>();
    if (!ctx || ctx.org_status !== 'active') return finish('skipped', 'organization_inactive');
    if (ctx.suppressed) return finish('skipped', 'opted_out');
    if (ctx.sms_consent !== 'granted') return finish('skipped', 'no_consent');
    if (ctx.archived_at) return finish('skipped', 'contractor_archived');
    if (ctx.phone !== m.to_phone) return finish('skipped', 'phone_changed');
    if (NEEDS_OPEN_JOB.has(m.kind)) {
      if (ctx.job_status !== 'open' && ctx.job_status !== 'partially_filled') return finish('canceled', `job_${ctx.job_status ?? 'missing'}`);
      if (ctx.revoked_at) return finish('canceled', 'invitation_revoked');
    }
    if (m.kind === 'reminder' && (ctx.job_status === 'canceled' || ctx.job_status === 'completed' || ctx.job_status === 'expired')) return finish('canceled', `job_${ctx.job_status}`);

    let body = m.body;
    if (body.includes(LINK_PLACEHOLDER)) {
      if (!m.recipient_id) return finish('failed', 'missing_recipient_for_link');
      const token = await deriveToken(env, 'job', m.recipient_id, ctx.token_version ?? 1);
      body = body.replace(LINK_PLACEHOLDER, `${env.APP_URL}/j/${token}`);
    }

    const provider = getProvider(env);
    const res = await provider.send({ to: m.to_phone, body, messagingServiceSid: ctx.messaging_service_sid, from: ctx.sms_from_number, statusCallback: `${env.APP_URL}/webhooks/twilio/status` });

    switch (res.outcome) {
      case 'accepted': {
        const now = Date.now();
        const p = period(now);
        await env.DB.batch([
          env.DB.prepare(`UPDATE messages SET status = ?, provider = ?, provider_sid = ?, from_phone = ?, sent_at = ?, delivered_at = ?, status_detail = NULL WHERE id = ? AND status = 'sending'`)
            .bind(res.simulatedDelivery ? 'delivered' : 'sent', provider.name, res.sid, res.from ?? null, now, res.simulatedDelivery ? now : null, m.id),
          usageStmt(env, m.org_id, p, 'sms_segments_out', m.segments),
          usageStmt(env, m.org_id, p, 'sms_messages_out', 1),
          usageStmt(env, m.org_id, p, 'sms_est_cost_micros', m.est_cost_micros),
        ]);
        // Callbacks that raced ahead of the write above.
        const early = await env.DB.prepare('DELETE FROM pending_callbacks WHERE sid = ? RETURNING status, error_code').bind(res.sid).all<{ status: string; error_code: string | null }>();
        for (const e of early.results) await applyDeliveryStatus(env, res.sid, e.status, e.error_code);
        return 'sent';
      }
      case 'permanent_failure': {
        const stmts = [env.DB.prepare(`UPDATE messages SET status = 'failed', error_code = ?, status_detail = ? WHERE id = ?`).bind(res.code, res.message.slice(0, 300), m.id)];
        if (OPTED_OUT_CODES.has(res.code)) stmts.push(...optOutStmts(env, m.to_phone, m.sender_key, 'provider_block'));
        await env.DB.batch(stmts);
        if (INVALID_NUMBER_CODES.has(res.code)) log('warn', 'sms.invalid_number', { messageId: m.id });
        return 'failed';
      }
      case 'transient_failure': {
        if (m.attempts > RETRY_DELAYS.length) return finish('failed', `gave_up: ${res.message}`.slice(0, 300), { error_code: res.code });
        return finish('queued', `retrying: ${res.message}`.slice(0, 300), { send_after: Date.now() + RETRY_DELAYS[m.attempts - 1]!, error_code: res.code });
      }
      case 'ambiguous':
        log('warn', 'sms.ambiguous', { messageId: m.id });
        return finish('ambiguous', res.message.slice(0, 300));
    }
  } catch (err) {
    // We do not know whether the provider was reached: treat as ambiguous, never as "retry now".
    await recordError(env, 'outbox.process_failed', err, { messageId: m.id }, m.org_id);
    return finish('ambiguous', 'internal error during send');
  }
}

export const usageStmt = (env: Env, orgId: string, p: string, metric: string, qty: number) =>
  env.DB.prepare(`INSERT INTO usage_records (org_id, period, metric, quantity) VALUES (?,?,?,?) ON CONFLICT(org_id, period, metric) DO UPDATE SET quantity = quantity + excluded.quantity`).bind(orgId, p, metric, qty);

/** Sender-level opt-out: suppress the number and revoke consent on every contractor record that uses that sender. */
export function optOutStmts(env: Env, phone: string, sender: string, source: 'sms_stop' | 'provider_block'): D1PreparedStatement[] {
  const t = Date.now();
  const scope = `c.phone = ?1 AND c.sms_consent = 'granted' AND COALESCE(o.messaging_service_sid, o.sms_from_number, 'default') = ?2`;
  return [
    env.DB.prepare(`INSERT OR IGNORE INTO sms_suppressions (phone, sender_key, reason, created_at) VALUES (?,?,?,?)`).bind(phone, sender, source, t),
    env.DB.prepare(
      `INSERT INTO sms_consents (id, org_id, contractor_id, phone, status, source, created_at)
       SELECT 'con_' || lower(hex(randomblob(10))), c.org_id, c.id, c.phone, 'revoked', 'sms_stop', ?3
       FROM contractors c JOIN organizations o ON o.id = c.org_id WHERE ${scope}`).bind(phone, sender, t),
    env.DB.prepare(
      `INSERT INTO activity_logs (id, org_id, contractor_id, actor_type, actor_id, action, summary, created_at)
       SELECT 'act_' || lower(hex(randomblob(10))), c.org_id, c.id, 'contractor', c.id, 'contractor.opted_out', 'Opted out of text messages (STOP)', ?3
       FROM contractors c JOIN organizations o ON o.id = c.org_id WHERE ${scope}`).bind(phone, sender, t),
    env.DB.prepare(
      `UPDATE contractors SET sms_consent = 'revoked', updated_at = ?3
       WHERE phone = ?1 AND sms_consent = 'granted' AND org_id IN (SELECT id FROM organizations o WHERE COALESCE(o.messaging_service_sid, o.sms_from_number, 'default') = ?2)`).bind(phone, sender, t),
  ];
}

// ── Cron-driven reconciliation ──

/** Re-enqueue due rows whose queue push was lost or deferred (quiet hours, retries). */
export async function sweepOutbox(env: Env, ctx: { waitUntil(p: Promise<unknown>): void } | null): Promise<number> {
  const t = Date.now();
  const due = await env.DB.prepare(
    `SELECT id FROM messages WHERE status = 'queued' AND send_after <= ?1 AND (enqueued_at IS NULL OR enqueued_at < ?2 OR send_after > 0) ORDER BY created_at LIMIT 200`,
  ).bind(t, t - 120_000).all<{ id: string }>();
  await enqueue(env, ctx, due.results.map((r) => r.id));

  // A consumer that died mid-send leaves 'sending' rows behind: we cannot know whether the provider was called.
  await env.DB.prepare(`UPDATE messages SET status = 'ambiguous', status_detail = 'send interrupted' WHERE status = 'sending' AND sending_started_at < ?`).bind(t - 180_000).run();
  return due.results.length;
}

/** Resolve ambiguous sends by asking the provider what it actually has. */
export async function reconcileAmbiguous(env: Env): Promise<void> {
  const rows = await env.DB.prepare(`SELECT * FROM messages WHERE status = 'ambiguous' AND sending_started_at < ? ORDER BY sending_started_at LIMIT 25`).bind(Date.now() - 60_000).all<MsgRow>();
  if (!rows.results.length) return;
  const provider = getProvider(env);
  for (const m of rows.results) {
    try {
      let body = m.body;
      if (body.includes(LINK_PLACEHOLDER) && m.recipient_id) {
        const r = await env.DB.prepare('SELECT token_version FROM job_recipients WHERE id = ?').bind(m.recipient_id).first<{ token_version: number }>();
        body = body.replace(LINK_PLACEHOLDER, `${env.APP_URL}/j/${await deriveToken(env, 'job', m.recipient_id, r?.token_version ?? 1)}`);
      }
      const found = await provider.findSent({ to: m.to_phone, body, sinceMs: m.sending_started_at ?? 0 });
      if (found) {
        const status = ['delivered', 'undelivered', 'failed'].includes(found.status) ? found.status : 'sent';
        await env.DB.prepare(`UPDATE messages SET status = ?, provider = ?, provider_sid = ?, sent_at = COALESCE(sent_at, ?), status_detail = 'reconciled' WHERE id = ? AND status = 'ambiguous'`)
          .bind(status, provider.name, found.sid, Date.now(), m.id).run();
      } else if (m.attempts <= RETRY_DELAYS.length) {
        // Provider confirms it never created the message: now (and only now) a retry is safe.
        await env.DB.prepare(`UPDATE messages SET status = 'queued', send_after = 0, enqueued_at = NULL, status_detail = 'retry after reconciliation' WHERE id = ? AND status = 'ambiguous'`).bind(m.id).run();
      } else {
        await env.DB.prepare(`UPDATE messages SET status = 'failed', status_detail = 'not delivered after retries' WHERE id = ? AND status = 'ambiguous'`).bind(m.id).run();
      }
    } catch (err) {
      await recordError(env, 'outbox.reconcile_failed', err, { messageId: m.id }, m.org_id);
    }
  }
}

/** Provider status → our status, with a rank so late/out-of-order callbacks can never move a message backwards. */
const STATUS_RANK: Record<string, number> = { queued: 0, sending: 1, ambiguous: 1, sent: 2, delivered: 4, undelivered: 4, failed: 4 };
const TWILIO_STATUS: Record<string, string> = { accepted: 'sent', scheduled: 'sent', queued: 'sent', sending: 'sent', sent: 'sent', delivered: 'delivered', undelivered: 'undelivered', failed: 'failed', read: 'delivered' };

export async function applyDeliveryStatus(env: Env, sid: string, providerStatus: string, errorCode?: string | null): Promise<'updated' | 'ignored' | 'unknown_message'> {
  const next = TWILIO_STATUS[providerStatus];
  if (!next) return 'ignored';
  const m = await env.DB.prepare('SELECT id, status, to_phone, sender_key FROM messages WHERE provider_sid = ?').bind(sid).first<{ id: string; status: string; to_phone: string; sender_key: string }>();
  if (!m) return 'unknown_message';
  if ((STATUS_RANK[next] ?? 0) <= (STATUS_RANK[m.status] ?? 0)) return 'ignored';
  const stmts = [
    env.DB.prepare(`UPDATE messages SET status = ?1, error_code = COALESCE(?2, error_code), delivered_at = CASE WHEN ?1 = 'delivered' THEN ?3 ELSE delivered_at END WHERE id = ?4 AND status = ?5`)
      .bind(next, errorCode ?? null, Date.now(), m.id, m.status),
  ];
  if (errorCode && OPTED_OUT_CODES.has(errorCode)) stmts.push(...optOutStmts(env, m.to_phone, m.sender_key, 'provider_block'));
  await env.DB.batch(stmts);
  return 'updated';
}

export async function backfillPrices(env: Env): Promise<void> {
  if (env.SMS_PROVIDER !== 'twilio') return;
  const rows = await env.DB.prepare(`SELECT id, provider_sid FROM messages WHERE provider = 'twilio' AND actual_cost_micros IS NULL AND status IN ('delivered','undelivered','sent') AND sent_at < ? AND sent_at > ? LIMIT 20`)
    .bind(Date.now() - 3600_000, Date.now() - 7 * 86400_000).all<{ id: string; provider_sid: string }>();
  const provider = getProvider(env);
  for (const r of rows.results) {
    try {
      const price = await provider.fetchPrice(r.provider_sid);
      if (price != null) await env.DB.prepare('UPDATE messages SET actual_cost_micros = ? WHERE id = ?').bind(price, r.id).run();
    } catch { /* try again next tick */ }
  }
}

/** The confirmation every opt-in gets (CTIA): program, frequency, rates, HELP, STOP — and who to call. */
export function optInConfirmStmt(env: Env, org: Pick<OrgRow, 'id' | 'name' | 'messaging_service_sid' | 'sms_from_number' | 'contact_phone'>, contractorId: string, phone: string) {
  const call = org.contact_phone ? ` Questions? Call ${org.name} ${formatUsPhone(org.contact_phone)}.` : '';
  return queueStmt(env, { org, contractorId, toPhone: phone, kind: 'opt_in', body: `TaskBuzz: You're set to get job texts from ${org.name}. Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out.${call}`, dedupeKey: `optin:${contractorId}:${Date.now()}` });
}
