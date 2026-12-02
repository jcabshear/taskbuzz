import { scrypt, randomBytes, timingSafeEqual as nodeTimingSafeEqual } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { can, type Capability, type Role } from '../../shared/constants';
import type { AppEnv, Env, OrgRow, SessionUser } from '../env';
import { HttpError, forbidden, newId, randomToken, sha256Hex, timingSafeEqual, clientIp } from './util';

// Password hashing: scrypt via the platform's node:crypto (no hand-rolled primitives).
// Format: scrypt$N$r$p$saltB64$hashB64 so parameters can be raised later and old hashes still verify.
const N = 16384, R = 8, P = 1, KEYLEN = 64;
const scryptAsync = (pw: string, salt: Buffer, n: number, r: number, p: number, len: number) =>
  new Promise<Buffer>((resolve, reject) => scrypt(pw.normalize('NFKC'), salt, len, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? reject(e) : resolve(k as Buffer))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, N, R, P, KEYLEN);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[4]!, 'base64'), expected = Buffer.from(parts[5]!, 'base64');
  const key = await scryptAsync(password, salt, Number(parts[1]), Number(parts[2]), Number(parts[3]), expected.length);
  return key.length === expected.length && nodeTimingSafeEqual(key, expected);
}

export const SESSION_COOKIE = 'tb_session';
const SESSION_TTL = 30 * 24 * 3600_000;
const isSecure = (env: Env) => env.APP_URL.startsWith('https://');

export async function createSession(c: Context<AppEnv>, userId: string, orgId: string | null) {
  const token = randomToken(32);
  const id = await sha256Hex(token);
  const csrf = randomToken(18);
  const t = Date.now();
  await c.env.DB.prepare('INSERT INTO sessions (id, user_id, current_org_id, csrf_token, ip, user_agent, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(id, userId, orgId, csrf, clientIp(c.req.raw), (c.req.header('user-agent') ?? '').slice(0, 300), t, t + SESSION_TTL).run();
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: isSecure(c.env), sameSite: 'Lax', path: '/', maxAge: SESSION_TTL / 1000 });
  return { csrf };
}
export async function destroySession(c: Context<AppEnv>) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

interface SessionRow extends SessionUser { session_id: string; current_org_id: string | null; csrf_token: string; expires_at: number }

export async function loadSession(c: Context<AppEnv>): Promise<SessionRow | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const id = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT s.id AS session_id, s.current_org_id, s.csrf_token, s.expires_at, u.id, u.email, u.name, u.email_verified_at, u.is_platform_admin
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ? AND u.deleted_at IS NULL`,
  ).bind(id, Date.now()).first<SessionRow>();
  if (!row) return null;
  // sliding expiry, written at most once a day
  if (row.expires_at - Date.now() < SESSION_TTL - 24 * 3600_000) {
    c.executionCtx.waitUntil(c.env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').bind(Date.now() + SESSION_TTL, id).run());
  }
  return row;
}

/** CSRF: state-changing requests must come from our own origin AND carry the per-session token. */
function checkCsrf(c: Context<AppEnv>, csrf: string) {
  const m = c.req.method;
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return;
  const origin = c.req.header('origin');
  const allowed = new Set([new URL(c.env.APP_URL).origin, new URL(c.req.url).origin]);
  if (origin && !allowed.has(origin)) throw new HttpError(403, 'csrf', 'Cross-site request blocked.');
  if (!timingSafeEqual(c.req.header('x-csrf-token') ?? '', csrf)) throw new HttpError(403, 'csrf', 'Your session has expired. Refresh the page and try again.');
}

/** Requires a signed-in user. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const s = await loadSession(c);
  if (!s) throw new HttpError(401, 'unauthenticated', 'Please sign in.');
  checkCsrf(c, s.csrf_token);
  c.set('user', { id: s.id, email: s.email, name: s.name, email_verified_at: s.email_verified_at, is_platform_admin: s.is_platform_admin });
  c.set('sessionId', s.session_id);
  (c as Context<AppEnv> & { _orgId?: string | null })._orgId = s.current_org_id;
  await next();
};

/**
 * Requires a signed-in user with a membership in the session's current organisation.
 * This is the tenancy boundary: every handler behind it reads `c.get('org').id` and
 * every query is scoped by it. The organisation id is never taken from the request.
 */
export const requireOrg: MiddlewareHandler<AppEnv> = async (c, next) => {
  const s = await loadSession(c);
  if (!s) throw new HttpError(401, 'unauthenticated', 'Please sign in.');
  checkCsrf(c, s.csrf_token);
  if (!s.current_org_id) throw new HttpError(403, 'no_org', 'Choose an organization first.');
  const row = await c.env.DB.prepare(
    `SELECT o.*, m.role AS _role FROM organizations o JOIN memberships m ON m.org_id = o.id
     WHERE o.id = ? AND m.user_id = ? AND o.status <> 'deleted'`,
  ).bind(s.current_org_id, s.id).first<OrgRow & { _role: Role }>();
  if (!row) throw new HttpError(403, 'no_org', 'You no longer have access to this organization.');
  const { _role, ...org } = row;
  if (org.status === 'suspended' && c.req.method !== 'GET') throw new HttpError(403, 'org_suspended', 'This organization is suspended. Contact TaskBuzz support.');
  c.set('user', { id: s.id, email: s.email, name: s.name, email_verified_at: s.email_verified_at, is_platform_admin: s.is_platform_admin });
  c.set('sessionId', s.session_id);
  c.set('org', org);
  c.set('role', _role);
  await next();
};

export const requireCap = (cap: Capability): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (!can(c.get('role'), cap)) throw forbidden();
  await next();
};
export function assertCap(c: Context<AppEnv>, cap: Capability) {
  if (!can(c.get('role'), cap)) throw forbidden();
}

export const requirePlatformAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const s = await loadSession(c);
  // 404, not 403: the admin surface should not be discoverable.
  if (!s || !s.is_platform_admin) throw new HttpError(404, 'not_found', 'Not found');
  checkCsrf(c, s.csrf_token);
  c.set('user', { id: s.id, email: s.email, name: s.name, email_verified_at: s.email_verified_at, is_platform_admin: 1 });
  c.set('sessionId', s.session_id);
  await next();
};

/** Fixed-window rate limiter backed by D1 (cheap, consistent, no extra service). */
export async function rateLimit(env: Env, key: string, limit: number, windowSeconds: number): Promise<void> {
  const t = Date.now();
  // Local development has no client IP (every request shares one bucket), so limits are widened there.
  if (env.APP_ENV === 'local') limit *= 200;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, expires_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.expires_at <= ?3 THEN 1 ELSE rate_limits.count + 1 END,
       expires_at = CASE WHEN rate_limits.expires_at <= ?3 THEN ?2 ELSE rate_limits.expires_at END
     RETURNING count, expires_at`,
  ).bind(key, t + windowSeconds * 1000, t).first<{ count: number; expires_at: number }>();
  if (row && row.count > limit) {
    throw new HttpError(429, 'rate_limited', 'Too many attempts. Please wait a moment and try again.', { retry_after: Math.ceil((row.expires_at - t) / 1000) });
  }
}

export async function verifyTurnstile(env: Env, token: string | undefined, ip: string): Promise<void> {
  if (!env.TURNSTILE_SECRET_KEY) {
    if (env.APP_ENV === 'production') throw new HttpError(503, 'turnstile_unconfigured', 'Sign-up is temporarily unavailable.');
    return; // local / test / dev without keys
  }
  if (!token) throw new HttpError(400, 'turnstile_required', 'Please complete the verification challenge.');
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET_KEY);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const data = (await res.json()) as { success: boolean };
  if (!data.success) throw new HttpError(400, 'turnstile_failed', 'Verification failed. Please try again.');
}

export async function audit(env: Env, e: { orgId?: string | null; userId?: string | null; action: string; target?: string | null; ip?: string; data?: unknown }) {
  await env.DB.prepare('INSERT INTO audit_logs (id, org_id, user_id, action, target, ip, data, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(newId('aud'), e.orgId ?? null, e.userId ?? null, e.action, e.target ?? null, e.ip ?? null, e.data ? JSON.stringify(e.data) : null, Date.now()).run();
}
