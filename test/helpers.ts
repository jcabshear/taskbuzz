import { createExecutionContext, env as baseEnv, waitOnExecutionContext } from 'cloudflare:test';
import type { Env } from '../src/worker/env';
import worker from '../src/worker/index';
import { deriveToken } from '../src/worker/lib/util';
import { mockSms, twilioSignature } from '../src/worker/services/sms-provider';

/**
 * Test environment. SMS_QUEUE is removed so the outbox is processed inline (deterministic); the queue
 * consumer itself is exercised separately through `worker.queue`.
 */
export const env = { ...(baseEnv as unknown as Env), SMS_QUEUE: undefined } as Env;
export const db = env.DB;

let seq = 0;
export const uniq = (p = 'x') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const phone = () => `+1970${String(2000000 + Math.floor(Math.random() * 7999999))}`;

export async function raw(method: string, path: string, init: { body?: unknown; headers?: Record<string, string>; form?: FormData | URLSearchParams } = {}): Promise<Response> {
  // Each call comes from its own address unless a test pins one (rate-limit tests do).
  const headers: Record<string, string> = { 'cf-connecting-ip': `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`, ...(init.headers ?? {}) };
  let body: BodyInit | undefined;
  if (init.form) body = init.form;
  else if (init.body !== undefined) { body = JSON.stringify(init.body); headers['content-type'] = 'application/json'; }
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://test.taskbuzz.app${path}`, { method, headers, body }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

export class Client {
  cookie = '';
  csrf = '';
  async req(method: string, path: string, body?: unknown, form?: FormData): Promise<{ status: number; data: any; res: Response }> {
    const headers: Record<string, string> = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf) headers['x-csrf-token'] = this.csrf;
    if (method !== 'GET') headers.origin = 'https://test.taskbuzz.app';
    const res = await raw(method, path, { body, headers, form });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    const text = await res.clone().text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, data, res };
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b: unknown = {}) => this.req('POST', p, b);
  patch = (p: string, b: unknown = {}) => this.req('PATCH', p, b);
  put = (p: string, b: unknown = {}) => this.req('PUT', p, b);
  del = (p: string, b: unknown = {}) => this.req('DELETE', p, b);
  async refresh() { const me = await this.get('/api/auth/me'); this.csrf = me.data.csrf_token ?? ''; return me.data; }
}

export interface Account { client: Client; email: string; password: string; orgId: string; userId: string; orgName: string }

/** Sign up a new owner + organisation with a verified email. */
export async function signup(opts: { verified?: boolean; orgName?: string; timezone?: string } = {}): Promise<Account> {
  const client = new Client();
  const email = `${uniq('owner')}@example.test`, password = 'correct horse battery';
  const orgName = opts.orgName ?? `Summit Realty ${uniq('')}`;
  const res = await client.post('/api/auth/signup', { name: 'Olive Owner', email, password, org_name: orgName, timezone: opts.timezone ?? 'America/Denver', accept_terms: true });
  if (res.status !== 201) throw new Error(`signup failed: ${JSON.stringify(res.data)}`);
  const me = await client.refresh();
  if (opts.verified !== false) await db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ?').bind(Date.now(), me.user.id).run();
  // Quiet hours would make test outcomes depend on the wall clock; tests that cover them turn them back on.
  await db.prepare(`UPDATE organizations SET settings = json_set(settings, '$.quiet_hours', json('{"enabled":false,"start":"21:00","end":"08:00"}')) WHERE id = ?`).bind(me.org.id).run();
  return { client, email, password, orgId: me.org.id, userId: me.user.id, orgName };
}

/** Add a team member with the given role and return a signed-in client for them. */
export async function addMember(owner: Account, role: 'admin' | 'member' | 'viewer'): Promise<Client> {
  const email = `${uniq(role)}@example.test`;
  const inv = await owner.client.post('/api/org/team/invitations', { email, role });
  const token = String(inv.data.invite_url).split('/invite/')[1];
  const c = new Client();
  const res = await c.post('/api/auth/signup', { name: `Team ${role}`, email, password: 'correct horse battery', invite_token: token, accept_terms: true });
  if (res.status !== 201) throw new Error(`invite signup failed: ${JSON.stringify(res.data)}`);
  await c.refresh();
  return c;
}

export interface TestContractor { id: string; phone: string; first: string }
export async function addContractor(a: Account, opts: { consent?: boolean; categoryIds?: string[]; first?: string; phone?: string | null; areas?: string; availability?: string } = {}): Promise<TestContractor> {
  const p = opts.phone === undefined ? phone() : opts.phone;
  const first = opts.first ?? uniq('Con');
  const res = await a.client.post('/api/contractors', { first_name: first, last_name: 'Tractor', phone: p, category_ids: opts.categoryIds ?? [], service_areas: opts.areas ?? '', availability: opts.availability ?? 'available' });
  if (res.status !== 201) throw new Error(`contractor failed: ${JSON.stringify(res.data)}`);
  if (opts.consent !== false && p) {
    const c = await a.client.post(`/api/contractors/${res.data.id}/consent`, { status: 'granted', attestation: 'Signed paper consent form on file (test fixture)', consent_date: new Date().toISOString().slice(0, 10) });
    if (c.status !== 200) throw new Error(`consent failed: ${JSON.stringify(c.data)}`);
  }
  return { id: res.data.id, phone: p ?? '', first };
}

export async function categoryId(a: Account, name: string): Promise<string> {
  const list = await a.client.get('/api/categories');
  return list.data.find((c: any) => c.name === name).id;
}

export async function createJob(a: Account, fields: Record<string, unknown> = {}): Promise<string> {
  const res = await a.client.post('/api/jobs', { title: 'House cleaning', city: 'Grand Junction', region: 'CO', address_line: '742 Evergreen Terrace', comp_type: 'fixed', comp_amount_cents: 15000, schedule_type: 'specific', scheduled_date: futureDate(5), scheduled_time: '10:00', ...fields });
  if (res.status !== 201) throw new Error(`job failed: ${JSON.stringify(res.data)}`);
  return res.data.id;
}
export async function publish(a: Account, jobId: string, spec: Record<string, unknown> = { type: 'all' }) {
  const res = await a.client.post(`/api/jobs/${jobId}/publish`, { spec });
  if (res.status !== 200) throw new Error(`publish failed: ${JSON.stringify(res.data)}`);
  return res.data;
}

export function futureDate(days: number): string { return new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10); }

/** The personal link token a contractor would have received by SMS for a job. */
export async function linkToken(jobId: string, contractorId: string): Promise<string> {
  const r = await db.prepare('SELECT id, token_version FROM job_recipients WHERE job_id = ? AND contractor_id = ?').bind(jobId, contractorId).first<{ id: string; token_version: number }>();
  if (!r) throw new Error('no recipient');
  return deriveToken(env, 'job', r.id, r.token_version);
}
export const respondAs = async (token: string, action: string, extra: Record<string, unknown> = {}) => {
  const res = await raw('POST', `/api/public/job/${token}/respond`, { body: { action, ...extra } });
  return { status: res.status, data: (await res.json()) as any };
};
export const viewAs = async (token: string) => {
  const res = await raw('GET', `/api/public/job/${token}`);
  return { status: res.status, data: (await res.json()) as any, res };
};

export async function twilioWebhook(path: string, params: Record<string, string>, opts: { token?: string; signature?: string } = {}): Promise<Response> {
  const url = `https://test.taskbuzz.app${path}`;
  const sig = opts.signature ?? (await twilioSignature(opts.token ?? 'test-twilio-token', url, params));
  return raw('POST', path, { form: new URLSearchParams(params), headers: { 'x-twilio-signature': sig } });
}

export const messagesFor = async (where: string, ...binds: unknown[]) =>
  (await db.prepare(`SELECT * FROM messages WHERE ${where} ORDER BY created_at, rowid`).bind(...binds).all<any>()).results;
export const one = async <T = any>(sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds).first<T>();
export { mockSms };
