import { DEFAULT_ORG_SETTINGS, formatUsPhone, sniffMatches, type OrgSettings } from '../../shared/constants';
import type { Env, OrgRow } from '../env';

// ── ids & tokens ──
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export function newId(prefix: string, len = 20): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let s = '';
  for (const b of bytes) s += B62[b % 62];
  return `${prefix}_${s}`;
}
export const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export async function sha256Hex(input: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function hmacKey(secret: string, hash: 'SHA-256' | 'SHA-1' = 'SHA-256') {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash }, false, ['sign']);
}
export async function hmac(secret: string, data: string, hash: 'SHA-256' | 'SHA-1' = 'SHA-256'): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret, hash), new TextEncoder().encode(data)));
}
export function timingSafeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i]! ^ y[i]!;
  return d === 0;
}

/**
 * Contractor link tokens are derived, not stored: HMAC(APP_SECRET, purpose:id:version) truncated to
 * 128 bits. The database only holds SHA-256(token), so a database leak does not yield usable links,
 * and reminders can re-create the same link without ever persisting it.
 */
export async function deriveToken(env: Env, purpose: string, id: string, version: number | string = 1): Promise<string> {
  const mac = await hmac(env.APP_SECRET, `${purpose}:${id}:${version}`);
  return b64url(mac.slice(0, 16));
}

// ── errors ──
export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export const bad = (message: string, code = 'bad_request', details?: unknown) => new HttpError(400, code, message, details);
export const notFound = (what = 'Not found') => new HttpError(404, 'not_found', what);
export const forbidden = (message = 'You don’t have permission to do that.') => new HttpError(403, 'forbidden', message);
export const conflict = (message: string, code = 'conflict') => new HttpError(409, code, message);

// ── phones ──
/** Normalise a North American phone number to E.164. Returns null when it cannot be a valid NANP number. */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+') && !digits.startsWith('1')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  if (digits.length !== 10) return null;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return null;
  return `+1${digits}`;
}
export const formatPhone = formatUsPhone;
export const maskPhone = (e164: string | null | undefined) => (e164 ? `•••-•••-${e164.slice(-4)}` : '');

// ── time zones ──
export function isValidTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}
function tzParts(ms: number, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}
/** UTC instant for a wall-clock date/time in the given IANA zone (DST-safe). */
export function zonedToUtc(date: string, time: string | null | undefined, tz: string): number {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = (time || '09:00').split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let ts = guess;
  for (let i = 0; i < 2; i++) {
    const p = tzParts(ts, tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    ts = guess - (asUtc - ts);
  }
  return ts;
}
export function localDate(ms: number, tz: string): string {
  const p = tzParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
export function localMinutes(ms: number, tz: string): number {
  const p = tzParts(ms, tz);
  return p.hour * 60 + p.minute;
}
export function formatWhen(job: { schedule_type: string; scheduled_date: string | null; scheduled_time: string | null; scheduled_end_date: string | null }, short = false): string {
  const fmtDate = (d: string) => {
    const [y, m, day] = d.split('-').map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, day, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: short ? 'short' : 'long', month: short ? 'short' : 'long', day: 'numeric', year: y === new Date().getUTCFullYear() ? undefined : 'numeric' });
  };
  const fmtTime = (t: string) => {
    const [h, m] = t.split(':').map(Number) as [number, number];
    const ap = h >= 12 ? 'PM' : 'AM';
    const hh = h % 12 || 12;
    return m ? `${hh}:${String(m).padStart(2, '0')} ${ap}` : `${hh} ${ap}`;
  };
  switch (job.schedule_type) {
    case 'asap': return 'As soon as possible';
    case 'coordinate': return 'Schedule to be coordinated';
    case 'flexible': return job.scheduled_date ? `Flexible, around ${fmtDate(job.scheduled_date)}` : 'Flexible schedule';
    case 'range': return job.scheduled_date && job.scheduled_end_date ? `${fmtDate(job.scheduled_date)} – ${fmtDate(job.scheduled_end_date)}` : 'Date range';
    default:
      if (!job.scheduled_date) return 'Date to be confirmed';
      return job.scheduled_time ? `${fmtDate(job.scheduled_date)} at ${fmtTime(job.scheduled_time)}` : fmtDate(job.scheduled_date);
  }
}

/** If `ms` falls inside the organisation's quiet hours, returns the instant they end; otherwise `ms`. */
export function afterQuietHours(ms: number, tz: string, q: OrgSettings['quiet_hours']): number {
  if (!q.enabled) return ms;
  const toMin = (s: string) => { const [h, m] = s.split(':').map(Number) as [number, number]; return h * 60 + m; };
  const start = toMin(q.start), end = toMin(q.end), now = localMinutes(ms, tz);
  const inQuiet = start > end ? now >= start || now < end : now >= start && now < end;
  if (!inQuiet) return ms;
  let date = localDate(ms, tz);
  if (start > end && now >= start) {
    // Quiet period ends tomorrow morning. Step the CALENDAR date (not +24h, which is wrong on DST-change days).
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    date = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  }
  return zonedToUtc(date, q.end, tz);
}

export function orgSettings(org: Pick<OrgRow, 'settings'>): OrgSettings {
  let s: Partial<OrgSettings> = {};
  try { s = JSON.parse(org.settings || '{}'); } catch { /* fall back to defaults */ }
  return {
    reminders: { ...DEFAULT_ORG_SETTINGS.reminders, ...(s.reminders ?? {}) },
    quiet_hours: { ...DEFAULT_ORG_SETTINGS.quiet_hours, ...(s.quiet_hours ?? {}) },
    default_link_ttl_hours: s.default_link_ttl_hours ?? DEFAULT_ORG_SETTINGS.default_link_ttl_hours,
  };
}
export const senderKey = (org: Pick<OrgRow, 'messaging_service_sid' | 'sms_from_number'>) => org.messaging_service_sid || org.sms_from_number || 'default';

// ── misc ──
export const now = () => Date.now();
export const json = (v: unknown) => JSON.stringify(v);
export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}
export const csvList = (s: string | null | undefined) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
export const period = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 7);
export const clientIp = (req: Request) => req.headers.get('cf-connecting-ip') ?? '';
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Structured log line (picked up by Workers Logs / Logpush). Never pass message bodies or full phone numbers. */
export function log(level: 'info' | 'warn' | 'error', event: string, data: Record<string, unknown> = {}) {
  console[level](JSON.stringify({ level, event, ...data, ts: new Date().toISOString() }));
}
export async function recordError(env: Env, source: string, err: unknown, context: Record<string, unknown> = {}, orgId?: string | null) {
  const message = err instanceof Error ? err.message : String(err);
  log('error', source, { message, ...context });
  try {
    await env.DB.prepare('INSERT INTO error_logs (id, source, message, context, org_id, created_at) VALUES (?,?,?,?,?,?)')
      .bind(newId('err'), source, message.slice(0, 1000), JSON.stringify(context).slice(0, 4000), orgId ?? null, Date.now()).run();
  } catch { /* logging must never throw */ }
}

/** R2 is optional per environment; file features fail clearly (not mysteriously) when the bucket is not bound. */
export function files(env: Env): R2Bucket {
  if (!env.FILES) throw new HttpError(503, 'files_unavailable', 'File storage is not enabled in this environment yet.');
  return env.FILES;
}

/** Reads an upload and rejects it when its contents do not match its declared type (e.g. HTML labelled as a PDF). */
export async function checkedBytes(file: File): Promise<ArrayBuffer> {
  const buf = await file.arrayBuffer();
  if (!sniffMatches(file.type, new Uint8Array(buf.slice(0, 16)))) throw new HttpError(400, 'bad_file', 'That file does not look like the type it claims to be. Upload a real image or PDF.');
  return buf;
}
