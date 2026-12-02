import type { Env } from '../env';
import { log, newId, recordError } from '../lib/util';

export interface Email { to: string; subject: string; text: string; fromName?: string }

/**
 * Transactional email (verification, password reset, team invites, staff alerts).
 *  - EMAIL_PROVIDER=log        → stored in dev_emails (visible at /dev/mailbox outside production). No email leaves.
 *  - EMAIL_PROVIDER=cloudflare → Cloudflare Email Service `send_email` binding (see DEPLOYMENT.md).
 * Email failure never fails the calling request.
 */
export async function sendEmail(env: Env, email: Email): Promise<void> {
  const text = `${email.text}\n\n—\nTaskBuzz · ${env.APP_URL}`;
  try {
    if (env.EMAIL_PROVIDER === 'cloudflare' && env.EMAIL) {
      const from = env.EMAIL_FROM ?? 'notifications@taskbuzz.app';
      await env.EMAIL.send({ to: email.to, from: { email: from, name: email.fromName ?? 'TaskBuzz' }, subject: email.subject, text });
      log('info', 'email.sent', { subject: email.subject });
      return;
    }
    if (env.APP_ENV === 'production') {
      // No provider configured in production: record the gap loudly instead of pretending.
      await recordError(env, 'email.unconfigured', new Error('EMAIL_PROVIDER is not configured; email not sent'), { subject: email.subject });
      return;
    }
    await env.DB.prepare('INSERT INTO dev_emails (id, to_email, subject, body, created_at) VALUES (?,?,?,?,?)')
      .bind(newId('eml'), email.to, email.subject, text, Date.now()).run();
  } catch (err) {
    await recordError(env, 'email.send_failed', err, { subject: email.subject });
  }
}

/** Email every team member who should hear about an event on a job (assignee, creator, else owners). */
export async function notifyStaff(env: Env, orgId: string, job: { assigned_user_id?: string | null; created_by?: string | null } | null, prefKey: string, subject: string, text: string) {
  const ids = [job?.assigned_user_id, job?.created_by].filter(Boolean) as string[];
  const rows = ids.length
    ? await env.DB.prepare(`SELECT u.id, u.email FROM users u JOIN memberships m ON m.user_id = u.id AND m.org_id = ?1 WHERE u.id IN (${ids.map(() => '?').join(',')}) AND u.deleted_at IS NULL`).bind(orgId, ...ids).all<{ id: string; email: string }>()
    : await env.DB.prepare(`SELECT u.id, u.email FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.org_id = ? AND m.role IN ('owner','admin') AND u.deleted_at IS NULL`).bind(orgId).all<{ id: string; email: string }>();
  if (!rows.results.length) return;
  const prefs = await env.DB.prepare(`SELECT user_id, prefs FROM notification_preferences WHERE org_id = ?`).bind(orgId).all<{ user_id: string; prefs: string }>();
  const off = new Set(prefs.results.filter((p) => { try { return JSON.parse(p.prefs)[prefKey] === false; } catch { return false; } }).map((p) => p.user_id));
  const seen = new Set<string>();
  for (const u of rows.results) {
    if (off.has(u.id) || seen.has(u.email)) continue;
    seen.add(u.email);
    await sendEmail(env, { to: u.email, subject, text });
  }
}
