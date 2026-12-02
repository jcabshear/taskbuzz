import { HELP_REPLY } from '../../shared/constants';
import type { Env } from '../env';
import { log, newId, normalizePhone, period } from '../lib/util';
import { notifyStaff } from './email';
import { optOutStmts, usageStmt } from './outbox';

const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT']);
const START_WORDS = new Set(['START', 'UNSTOP', 'YES']);
const HELP_WORDS = new Set(['HELP', 'INFO']);

export interface Inbound { from: string; to: string; body: string; sid: string; optOutType?: string | null; messagingServiceSid?: string | null }

/**
 * Handles one inbound SMS. Returns the text to reply with (only used when the provider is not configured
 * to answer STOP/HELP itself). Idempotent on the provider's message SID.
 */
export async function handleInbound(env: Env, ctx: { waitUntil(p: Promise<unknown>): void } | null, m: Inbound): Promise<{ reply: string | null; kind: string; duplicate: boolean }> {
  const first = await env.DB.prepare('INSERT OR IGNORE INTO webhook_events (id, received_at) VALUES (?, ?)').bind(`twilio:inbound:${m.sid}`, Date.now()).run();
  if (!first.meta.changes) return { reply: null, kind: 'duplicate', duplicate: true };

  const phone = normalizePhone(m.from) ?? m.from;
  const t = Date.now();
  // Which sender received this? A dedicated sender maps to exactly one organisation; otherwise the shared default.
  const dedicated = await env.DB.prepare(`SELECT id, COALESCE(messaging_service_sid, sms_from_number) AS key FROM organizations WHERE (messaging_service_sid IS NOT NULL AND messaging_service_sid = ?1) OR (sms_from_number IS NOT NULL AND sms_from_number = ?2) LIMIT 1`)
    .bind(m.messagingServiceSid ?? '', m.to).first<{ id: string; key: string }>();
  const sender = dedicated?.key ?? 'default';

  const word = m.body.trim().toUpperCase().replace(/[^A-Z]/g, '');
  const type = (m.optOutType ?? '').toUpperCase();
  const kind = type === 'STOP' || STOP_WORDS.has(word) ? 'opt_out' : type === 'START' || START_WORDS.has(word) ? 'opt_in' : type === 'HELP' || HELP_WORDS.has(word) ? 'help' : 'inbound';

  // Contractor records this number could belong to (same sender only — other senders are unaffected).
  const matches = await env.DB.prepare(
    `SELECT c.id, c.org_id, c.first_name, c.last_name,
            (SELECT MAX(created_at) FROM messages x WHERE x.contractor_id = c.id AND x.direction = 'outbound') AS last_out
     FROM contractors c JOIN organizations o ON o.id = c.org_id
     WHERE c.phone = ?1 AND c.archived_at IS NULL AND o.status <> 'deleted' AND COALESCE(o.messaging_service_sid, o.sms_from_number, 'default') = ?2
     ORDER BY last_out DESC NULLS LAST`).bind(phone, sender).all<{ id: string; org_id: string; first_name: string; last_name: string; last_out: number | null }>();

  const stmts: D1PreparedStatement[] = [];
  const record = (orgId: string | null, contractorId: string | null) => stmts.push(
    env.DB.prepare(`INSERT INTO messages (id, org_id, contractor_id, direction, kind, body, to_phone, from_phone, sender_key, status, provider, provider_sid, created_at) VALUES (?,?,?,'inbound',?,?,?,?,?,'received','twilio',?,?)`)
      .bind(newId('msg'), orgId, contractorId, kind, m.body.slice(0, 1600), m.to, phone, sender, orgId === (matches.results[0]?.org_id ?? null) ? m.sid : null, t));

  if (kind === 'opt_out') {
    // Applies to EVERY organisation on this sender, because that is what the carrier and Twilio enforce.
    stmts.push(...optOutStmts(env, phone, sender, 'sms_stop'));
    if (!matches.results.length) record(null, null);
    for (const c of matches.results) record(c.org_id, c.id);
  } else if (kind === 'opt_in') {
    stmts.push(
      env.DB.prepare('DELETE FROM sms_suppressions WHERE phone = ? AND sender_key = ?').bind(phone, sender),
      // Restore consent only where the STOP is what removed it; nobody gains consent they never gave.
      env.DB.prepare(
        `INSERT INTO sms_consents (id, org_id, contractor_id, phone, status, source, created_at)
         SELECT 'con_' || lower(hex(randomblob(10))), c.org_id, c.id, c.phone, 'granted', 'sms_start', ?3 FROM contractors c JOIN organizations o ON o.id = c.org_id
         WHERE c.phone = ?1 AND c.sms_consent = 'revoked' AND COALESCE(o.messaging_service_sid, o.sms_from_number, 'default') = ?2
           AND (SELECT s.source FROM sms_consents s WHERE s.contractor_id = c.id ORDER BY s.created_at DESC, s.rowid DESC LIMIT 1) = 'sms_stop'`).bind(phone, sender, t),
      env.DB.prepare(
        `UPDATE contractors SET sms_consent = 'granted', updated_at = ?3 WHERE phone = ?1 AND sms_consent = 'revoked'
           AND org_id IN (SELECT id FROM organizations o WHERE COALESCE(o.messaging_service_sid, o.sms_from_number, 'default') = ?2)
           AND (SELECT s.source FROM sms_consents s WHERE s.contractor_id = contractors.id ORDER BY s.created_at DESC, s.rowid DESC LIMIT 1) = 'sms_start'`).bind(phone, sender, t),
    );
    if (!matches.results.length) record(null, null);
    for (const c of matches.results) record(c.org_id, c.id);
  } else {
    // An ordinary reply. With a shared sender and several organisations we route to the one that texted this
    // person most recently; if nobody has, it stays unrouted (visible to platform admins) rather than guessed.
    // It is deliberately NOT attached to a job: the reply does not say which job it is about.
    const target = matches.results.find((c) => c.last_out) ?? (matches.results.length === 1 ? matches.results[0] : undefined);
    record(target?.org_id ?? null, target?.id ?? null);
    if (target) {
      stmts.push(usageStmt(env, target.org_id, period(t), 'sms_in', 1), env.DB.prepare('UPDATE contractors SET last_active_at = ? WHERE id = ?').bind(t, target.id));
      if (kind === 'inbound') {
        const work = notifyStaff(env, target.org_id, null, 'inbound_message_email', `New text from ${target.first_name} ${target.last_name}`.trim(), `${target.first_name} ${target.last_name} replied:\n\n"${m.body.slice(0, 500)}"\n\nReply in TaskBuzz: ${env.APP_URL}/app/messages?contractor=${target.id}`);
        if (ctx) ctx.waitUntil(work); else await work;
      }
    } else log('warn', 'sms.inbound_unrouted', { sid: m.sid });
  }
  const providerAnswers = env.TWILIO_HANDLES_OPT_OUT !== 'false';
  const reply = kind === 'help' ? HELP_REPLY : kind === 'opt_out' ? 'TaskBuzz: You are unsubscribed and will receive no more messages. Reply START to resubscribe.' : kind === 'opt_in' ? 'TaskBuzz: You are resubscribed to job notifications. Msg & data rates may apply. Reply HELP for help, STOP to opt out.' : null;
  if (reply) {
    for (const c of matches.results) {
      stmts.push(usageStmt(env, c.org_id, period(t), 'sms_in', 1));
      if (kind === 'opt_in') stmts.push(env.DB.prepare(`INSERT INTO activity_logs (id, org_id, contractor_id, actor_type, actor_id, action, summary, created_at) VALUES (?,?,?,'contractor',?,'contractor.opted_in','Texted START to receive messages again',?)`).bind(newId('act'), c.org_id, c.id, c.id, t));
      // Keep a record of the automatic answer. When the Worker sends it, this is exact; when Twilio's
      // Advanced Opt-Out sends it, the wording is Twilio's and this row notes that an automatic reply went out.
      stmts.push(env.DB.prepare(`INSERT INTO messages (id, org_id, contractor_id, direction, kind, body, to_phone, sender_key, status, provider, created_at, sent_at) VALUES (?,?,?,'outbound',?,?,?,?,'sent',?,?,?)`)
        .bind(newId('msg'), c.org_id, c.id, kind, providerAnswers ? `[Automatic ${kind === 'help' ? 'HELP' : kind === 'opt_out' ? 'STOP' : 'START'} reply sent by the carrier/Twilio]` : reply, phone, sender, providerAnswers ? 'twilio-auto' : 'auto-reply', t + 1, t + 1));
    }
  }
  await env.DB.batch(stmts);

  if (reply) return { reply: providerAnswers ? null : reply, kind, duplicate: false };
  return { reply: null, kind, duplicate: false };
}
