import { Hono } from 'hono';
import { z } from 'zod';
import { DEFAULT_CATEGORIES, ROLE_CAPABILITIES, type Role } from '../../shared/constants';
import type { AppEnv, Env } from '../env';
import { audit, createSession, destroySession, hashPassword, loadSession, rateLimit, requireUser, verifyPassword, verifyTurnstile } from '../lib/auth';
import { bad, clientIp, conflict, HttpError, isValidTimeZone, newId, randomToken, sha256Hex } from '../lib/util';
import { body, email, reqStr } from '../lib/validate';
import { sendEmail } from '../services/email';

export const auth = new Hono<AppEnv>();

const password = z.string().min(10, 'must be at least 10 characters').max(200);
const isAdminEmail = (env: Env, e: string) => (env.PLATFORM_ADMIN_EMAILS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).includes(e.toLowerCase());

export async function createOrganization(env: Env, userId: string, name: string, timezone: string): Promise<string> {
  const orgId = newId('org');
  const t = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO organizations (id, name, timezone, created_at, updated_at) VALUES (?,?,?,?,?)').bind(orgId, name, timezone, t, t),
    env.DB.prepare(`INSERT INTO memberships (id, org_id, user_id, role, created_at) VALUES (?,?,?,'owner',?)`).bind(newId('mem'), orgId, userId, t),
    // Plan and limits are intentionally empty: pricing is a pending commercial decision (see PRODUCT.md).
    env.DB.prepare(`INSERT INTO subscriptions (id, org_id, plan, status, created_at, updated_at) VALUES (?,?,'trial','trialing',?,?)`).bind(newId('sub'), orgId, t, t),
    ...DEFAULT_CATEGORIES.map((c) => env.DB.prepare('INSERT INTO categories (id, org_id, name, created_at) VALUES (?,?,?,?)').bind(newId('cat'), orgId, c, t)),
  ]);
  return orgId;
}

async function issueToken(env: Env, userId: string, kind: 'verify_email' | 'reset_password', ttlMs: number): Promise<string> {
  const token = randomToken(32);
  await env.DB.batch([
    env.DB.prepare(`UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND kind = ? AND used_at IS NULL`).bind(Date.now(), userId, kind),
    env.DB.prepare('INSERT INTO auth_tokens (id, user_id, kind, expires_at, created_at) VALUES (?,?,?,?,?)').bind(await sha256Hex(token), userId, kind, Date.now() + ttlMs, Date.now()),
  ]);
  return token;
}
async function sendVerification(env: Env, user: { id: string; email: string; name: string }) {
  const token = await issueToken(env, user.id, 'verify_email', 48 * 3600_000);
  await sendEmail(env, { to: user.email, subject: 'Confirm your email for TaskBuzz', text: `Hi ${user.name.split(' ')[0]},\n\nConfirm your email address to start sending jobs to your contractors:\n${env.APP_URL}/verify-email?token=${token}\n\nThis link expires in 48 hours.` });
}

async function acceptInvite(env: Env, token: string, user: { id: string; email: string }): Promise<string | null> {
  const inv = await env.DB.prepare(`SELECT * FROM team_invitations WHERE token_hash = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?`)
    .bind(await sha256Hex(token), Date.now()).first<{ id: string; org_id: string; email: string; role: string }>();
  if (!inv) return null;
  if (inv.email.toLowerCase() !== user.email.toLowerCase()) throw new HttpError(403, 'invite_email_mismatch', `This invitation was sent to ${inv.email}. Sign in with that email to accept it.`);
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO memberships (id, org_id, user_id, role, created_at) VALUES (?,?,?,?,?)').bind(newId('mem'), inv.org_id, user.id, inv.role, Date.now()),
    env.DB.prepare('UPDATE team_invitations SET accepted_at = ? WHERE id = ?').bind(Date.now(), inv.id),
    // Receiving the invitation at this address proves ownership of it.
    env.DB.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').bind(Date.now(), user.id),
  ]);
  await audit(env, { orgId: inv.org_id, userId: user.id, action: 'team.invite_accepted', target: inv.id });
  return inv.org_id;
}

auth.post('/signup', async (c) => {
  const ip = clientIp(c.req.raw);
  await rateLimit(c.env, `signup:${ip}`, 10, 3600);
  const b = await body(c, z.object({
    name: reqStr(100), email, password, org_name: z.string().trim().max(120).optional(), timezone: z.string().max(60).optional(),
    invite_token: z.string().max(100).optional(), turnstile_token: z.string().max(4000).optional(),
    accept_terms: z.literal(true, { message: 'You must accept the Terms of Service' }),
  }));
  await verifyTurnstile(c.env, b.turnstile_token, ip);
  if (!b.invite_token && !b.org_name) throw bad('Enter your business name.');
  const tz = b.timezone && isValidTimeZone(b.timezone) ? b.timezone : 'America/Denver';
  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(b.email).first();
  if (existing) throw conflict('An account with this email already exists. Try signing in instead.', 'email_taken');

  const userId = newId('usr');
  const t = Date.now();
  await c.env.DB.prepare('INSERT INTO users (id, email, name, password_hash, is_platform_admin, last_login_at, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(userId, b.email, b.name, await hashPassword(b.password), isAdminEmail(c.env, b.email) ? 1 : 0, t, t).run();
  let orgId: string | null = null;
  if (b.invite_token) orgId = await acceptInvite(c.env, b.invite_token, { id: userId, email: b.email });
  if (!orgId) {
    if (!b.org_name) throw bad('That invitation is no longer valid. Enter your business name to create your own organization.');
    orgId = await createOrganization(c.env, userId, b.org_name, tz);
  }
  await audit(c.env, { orgId, userId, action: 'user.signup', ip });
  const verified = await c.env.DB.prepare('SELECT email_verified_at FROM users WHERE id = ?').bind(userId).first<{ email_verified_at: number | null }>();
  if (!verified?.email_verified_at) await sendVerification(c.env, { id: userId, email: b.email, name: b.name });
  await createSession(c, userId, orgId);
  return c.json({ ok: true }, 201);
});

auth.post('/login', async (c) => {
  const ip = clientIp(c.req.raw);
  await rateLimit(c.env, `login:${ip}`, 30, 900);
  const b = await body(c, z.object({ email, password: z.string().max(200), invite_token: z.string().max(100).optional(), turnstile_token: z.string().max(4000).optional() }));
  await rateLimit(c.env, `login:${b.email}`, 10, 900);
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ? AND deleted_at IS NULL').bind(b.email)
    .first<{ id: string; email: string; password_hash: string; failed_logins: number; locked_until: number | null; is_platform_admin: number }>();
  const invalid = new HttpError(401, 'invalid_credentials', 'That email and password don’t match.');
  if (!user) {
    await hashPassword(b.password); // equalise timing so the response does not reveal whether the email exists
    throw invalid;
  }
  if (user.locked_until && user.locked_until > Date.now()) throw new HttpError(429, 'locked', 'Too many failed attempts. Try again in a few minutes or reset your password.');
  if (!(await verifyPassword(b.password, user.password_hash))) {
    const fails = user.failed_logins + 1;
    await c.env.DB.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?').bind(fails, fails >= 8 ? Date.now() + 15 * 60_000 : null, user.id).run();
    await audit(c.env, { userId: user.id, action: 'user.login_failed', ip });
    throw invalid;
  }
  const admin = isAdminEmail(c.env, user.email) ? 1 : user.is_platform_admin;
  await c.env.DB.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ?, is_platform_admin = ? WHERE id = ?').bind(Date.now(), admin, user.id).run();
  let orgId: string | null = null;
  if (b.invite_token) orgId = await acceptInvite(c.env, b.invite_token, user);
  if (!orgId) {
    const m = await c.env.DB.prepare(`SELECT m.org_id FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = ? AND o.status <> 'deleted' ORDER BY m.created_at LIMIT 1`).bind(user.id).first<{ org_id: string }>();
    orgId = m?.org_id ?? null;
  }
  await createSession(c, user.id, orgId);
  await audit(c.env, { orgId, userId: user.id, action: 'user.login', ip });
  return c.json({ ok: true });
});

auth.post('/logout', async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

auth.get('/me', async (c) => {
  const config = {
    env: c.env.APP_ENV, sms_provider: c.env.SMS_PROVIDER, turnstile_site_key: c.env.TURNSTILE_SITE_KEY || null,
    dev_tools: c.env.APP_ENV !== 'production' && (c.env.SMS_PROVIDER === 'mock' || c.env.EMAIL_PROVIDER === 'log'),
  };
  const s = await loadSession(c);
  if (!s) return c.json({ user: null, config });
  const orgs = await c.env.DB.prepare(
    `SELECT o.id, o.name, o.timezone, o.status, o.accent_color, o.logo_key, m.role FROM memberships m JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = ? AND o.status <> 'deleted' ORDER BY o.name`,
  ).bind(s.id).all<{ id: string; name: string; timezone: string; status: string; accent_color: string; logo_key: string | null; role: Role }>();
  let current = orgs.results.find((o) => o.id === s.current_org_id) ?? null;
  if (!current && orgs.results.length) {
    current = orgs.results[0]!;
    await c.env.DB.prepare('UPDATE sessions SET current_org_id = ? WHERE id = ?').bind(current.id, s.session_id).run();
  }
  return c.json({
    user: { id: s.id, email: s.email, name: s.name, email_verified: !!s.email_verified_at, is_platform_admin: !!s.is_platform_admin },
    csrf_token: s.csrf_token,
    orgs: orgs.results,
    org: current,
    role: current?.role ?? null,
    capabilities: current ? ROLE_CAPABILITIES[current.role] : [],
    config,
  });
});

auth.post('/switch-org', requireUser, async (c) => {
  const b = await body(c, z.object({ org_id: z.string().max(40) }));
  const m = await c.env.DB.prepare(`SELECT 1 FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = ? AND m.org_id = ? AND o.status <> 'deleted'`).bind(c.get('user').id, b.org_id).first();
  if (!m) throw new HttpError(403, 'forbidden', 'You are not a member of that organization.');
  await c.env.DB.prepare('UPDATE sessions SET current_org_id = ? WHERE id = ?').bind(b.org_id, c.get('sessionId')).run();
  return c.json({ ok: true });
});

auth.post('/orgs', requireUser, async (c) => {
  const b = await body(c, z.object({ name: reqStr(120), timezone: z.string().max(60).optional() }));
  const orgId = await createOrganization(c.env, c.get('user').id, b.name, b.timezone && isValidTimeZone(b.timezone) ? b.timezone : 'America/Denver');
  await c.env.DB.prepare('UPDATE sessions SET current_org_id = ? WHERE id = ?').bind(orgId, c.get('sessionId')).run();
  await audit(c.env, { orgId, userId: c.get('user').id, action: 'org.created' });
  return c.json({ org_id: orgId }, 201);
});

auth.post('/verify-email', async (c) => {
  const b = await body(c, z.object({ token: z.string().max(100) }));
  const row = await c.env.DB.prepare(`UPDATE auth_tokens SET used_at = ?1 WHERE id = ?2 AND kind = 'verify_email' AND used_at IS NULL AND expires_at > ?1 RETURNING user_id`)
    .bind(Date.now(), await sha256Hex(b.token)).first<{ user_id: string }>();
  if (!row) {
    const used = await c.env.DB.prepare(`SELECT u.email_verified_at FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.id = ? AND t.kind = 'verify_email'`).bind(await sha256Hex(b.token)).first<{ email_verified_at: number | null }>();
    if (used?.email_verified_at) return c.json({ ok: true, already: true });
    throw bad('This confirmation link is invalid or has expired. Request a new one from your account.', 'invalid_token');
  }
  await c.env.DB.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').bind(Date.now(), row.user_id).run();
  return c.json({ ok: true });
});

auth.post('/resend-verification', requireUser, async (c) => {
  const u = c.get('user');
  if (u.email_verified_at) return c.json({ ok: true });
  await rateLimit(c.env, `verify:${u.id}`, 5, 3600);
  await sendVerification(c.env, u);
  return c.json({ ok: true });
});

auth.post('/forgot-password', async (c) => {
  const ip = clientIp(c.req.raw);
  await rateLimit(c.env, `forgot:${ip}`, 10, 3600);
  const b = await body(c, z.object({ email, turnstile_token: z.string().max(4000).optional() }));
  await verifyTurnstile(c.env, b.turnstile_token, ip);
  const user = await c.env.DB.prepare('SELECT id, name, email FROM users WHERE email = ? AND deleted_at IS NULL').bind(b.email).first<{ id: string; name: string; email: string }>();
  if (user) {
    await rateLimit(c.env, `forgot:${user.id}`, 3, 3600).catch(() => null);
    const token = await issueToken(c.env, user.id, 'reset_password', 3600_000);
    await sendEmail(c.env, { to: user.email, subject: 'Reset your TaskBuzz password', text: `Hi ${user.name.split(' ')[0]},\n\nReset your password here (valid for 1 hour):\n${c.env.APP_URL}/reset-password?token=${token}\n\nIf you didn't ask for this, you can ignore this email.` });
  }
  return c.json({ ok: true }); // identical response whether or not the account exists
});

auth.post('/reset-password', async (c) => {
  await rateLimit(c.env, `reset:${clientIp(c.req.raw)}`, 10, 3600);
  const b = await body(c, z.object({ token: z.string().max(100), password }));
  const row = await c.env.DB.prepare(`UPDATE auth_tokens SET used_at = ?1 WHERE id = ?2 AND kind = 'reset_password' AND used_at IS NULL AND expires_at > ?1 RETURNING user_id`)
    .bind(Date.now(), await sha256Hex(b.token)).first<{ user_id: string }>();
  if (!row) throw bad('This reset link is invalid or has expired.', 'invalid_token');
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').bind(await hashPassword(b.password), Date.now(), row.user_id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id), // sign out everywhere
  ]);
  await audit(c.env, { userId: row.user_id, action: 'user.password_reset', ip: clientIp(c.req.raw) });
  return c.json({ ok: true });
});

auth.post('/change-password', requireUser, async (c) => {
  const b = await body(c, z.object({ current_password: z.string().max(200), password }));
  const u = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(c.get('user').id).first<{ password_hash: string }>();
  if (!u || !(await verifyPassword(b.current_password, u.password_hash))) throw bad('Your current password is incorrect.');
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(b.password), c.get('user').id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').bind(c.get('user').id, c.get('sessionId')),
  ]);
  await audit(c.env, { userId: c.get('user').id, action: 'user.password_changed' });
  return c.json({ ok: true });
});

auth.patch('/profile', requireUser, async (c) => {
  const b = await body(c, z.object({ name: reqStr(100) }));
  await c.env.DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(b.name, c.get('user').id).run();
  return c.json({ ok: true });
});

/** Account deletion: refuses while the user is the sole owner of an organisation (it must be transferred or deleted first). */
auth.delete('/account', requireUser, async (c) => {
  const b = await body(c, z.object({ password: z.string().max(200) }));
  const uid = c.get('user').id;
  const u = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(uid).first<{ password_hash: string }>();
  if (!u || !(await verifyPassword(b.password, u.password_hash))) throw bad('Your password is incorrect.');
  const sole = await c.env.DB.prepare(
    `SELECT o.name FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = ?1 AND m.role = 'owner' AND o.status <> 'deleted'
       AND NOT EXISTS (SELECT 1 FROM memberships x WHERE x.org_id = m.org_id AND x.role = 'owner' AND x.user_id <> ?1)`,
  ).bind(uid).first<{ name: string }>();
  if (sole) throw conflict(`You are the only owner of ${sole.name}. Transfer ownership or delete the organization first.`);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(uid),
    c.env.DB.prepare('DELETE FROM memberships WHERE user_id = ?').bind(uid),
    c.env.DB.prepare(`UPDATE users SET deleted_at = ?, email = 'deleted+' || id || '@deleted.invalid', name = 'Deleted user', password_hash = '' WHERE id = ?`).bind(Date.now(), uid),
  ]);
  await audit(c.env, { userId: uid, action: 'user.deleted' });
  return c.json({ ok: true });
});

auth.get('/invites/:token', async (c) => {
  const inv = await c.env.DB.prepare(
    `SELECT i.email, i.role, o.name AS org_name FROM team_invitations i JOIN organizations o ON o.id = i.org_id
     WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?`,
  ).bind(await sha256Hex(c.req.param('token')), Date.now()).first();
  if (!inv) throw new HttpError(404, 'not_found', 'This invitation is no longer valid.');
  return c.json(inv);
});

auth.post('/invites/:token/accept', requireUser, async (c) => {
  const orgId = await acceptInvite(c.env, c.req.param('token'), c.get('user'));
  if (!orgId) throw new HttpError(404, 'not_found', 'This invitation is no longer valid.');
  await c.env.DB.prepare('UPDATE sessions SET current_org_id = ? WHERE id = ?').bind(orgId, c.get('sessionId')).run();
  return c.json({ org_id: orgId });
});
