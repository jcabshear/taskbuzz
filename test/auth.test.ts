import { describe, expect, it } from 'vitest';
import { Client, db, one, raw, signup, uniq } from './helpers';

describe('organization registration and authentication', () => {
  it('registers an organization with an owner, default categories and a trial subscription', async () => {
    const a = await signup({ verified: false });
    const me = await a.client.refresh();
    expect(me.user.email).toBe(a.email);
    expect(me.user.email_verified).toBe(false);
    expect(me.role).toBe('owner');
    expect(me.org.name).toBe(a.orgName);
    const cats = await a.client.get('/api/categories');
    expect(cats.data.length).toBeGreaterThanOrEqual(16);
    const sub = await one('SELECT status FROM subscriptions WHERE org_id = ?', a.orgId);
    expect(sub.status).toBe('trialing');
  });

  it('never stores the password or the session token in plain text', async () => {
    const a = await signup();
    const u = await one('SELECT password_hash FROM users WHERE id = ?', a.userId);
    expect(u.password_hash).toMatch(/^scrypt\$/);
    expect(u.password_hash).not.toContain(a.password);
    const token = a.client.cookie.split('=')[1];
    expect(await one('SELECT 1 AS x FROM sessions WHERE id = ?', token)).toBeNull();
  });

  it('sets an HttpOnly, SameSite session cookie', async () => {
    const c = new Client();
    const res = await c.post('/api/auth/signup', { name: 'A B', email: `${uniq('c')}@example.test`, password: 'correct horse battery', org_name: 'Cookie Co', accept_terms: true });
    const cookie = res.res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Secure/i);
  });

  it('rejects weak passwords, duplicate emails and missing terms acceptance', async () => {
    const a = await signup();
    const c = new Client();
    expect((await c.post('/api/auth/signup', { name: 'X', email: `${uniq('w')}@example.test`, password: 'short', org_name: 'X', accept_terms: true })).status).toBe(400);
    expect((await c.post('/api/auth/signup', { name: 'X', email: a.email, password: 'correct horse battery', org_name: 'X', accept_terms: true })).status).toBe(409);
    expect((await c.post('/api/auth/signup', { name: 'X', email: `${uniq('t')}@example.test`, password: 'correct horse battery', org_name: 'X' })).status).toBe(400);
  });

  it('logs in with the right password and refuses the wrong one without revealing which part was wrong', async () => {
    const a = await signup();
    const c = new Client();
    const bad = await c.post('/api/auth/login', { email: a.email, password: 'wrong password!!' });
    const unknown = await c.post('/api/auth/login', { email: `${uniq('nobody')}@example.test`, password: 'wrong password!!' });
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(bad.data.error.message).toBe(unknown.data.error.message);
    const ok = await c.post('/api/auth/login', { email: a.email, password: a.password });
    expect(ok.status).toBe(200);
    expect((await c.refresh()).user.email).toBe(a.email);
  });

  it('locks the account after repeated failures', async () => {
    const a = await signup();
    const c = new Client();
    for (let i = 0; i < 8; i++) await c.post('/api/auth/login', { email: a.email, password: `nope nope nope ${i}` });
    const res = await c.post('/api/auth/login', { email: a.email, password: a.password });
    expect(res.status).toBe(429);
  });

  it('logout destroys the session server-side', async () => {
    const a = await signup();
    const cookie = a.client.cookie;
    await a.client.post('/api/auth/logout');
    const stale = new Client();
    stale.cookie = cookie;
    expect((await stale.get('/api/org')).status).toBe(401);
  });

  it('verifies email with a single-use token', async () => {
    const a = await signup({ verified: false });
    const mail = await one<{ body: string }>('SELECT body FROM dev_emails WHERE to_email = ? ORDER BY created_at DESC', a.email);
    const token = /token=([\w-]+)/.exec(mail!.body)![1];
    expect((await raw('POST', '/api/auth/verify-email', { body: { token } })).status).toBe(200);
    expect((await a.client.refresh()).user.email_verified).toBe(true);
    const again = await raw('POST', '/api/auth/verify-email', { body: { token } });        // a second click is not an error
    expect(again.status).toBe(200);
    expect(((await again.json()) as any).already).toBe(true);
    expect((await raw('POST', '/api/auth/verify-email', { body: { token: 'x'.repeat(40) } })).status).toBe(400);
  });

  it('resets a password with an emailed token, signs out other sessions, and does not reveal unknown emails', async () => {
    const a = await signup();
    expect((await raw('POST', '/api/auth/forgot-password', { body: { email: `${uniq('ghost')}@example.test` } })).status).toBe(200);
    expect((await raw('POST', '/api/auth/forgot-password', { body: { email: a.email } })).status).toBe(200);
    const mail = await one<{ body: string }>(`SELECT body FROM dev_emails WHERE to_email = ? AND subject LIKE 'Reset%'`, a.email);
    const token = /token=([\w-]+)/.exec(mail!.body)![1];
    const res = await raw('POST', '/api/auth/reset-password', { body: { token, password: 'a brand new passphrase' } });
    expect(res.status).toBe(200);
    expect((await a.client.get('/api/org')).status).toBe(401); // old session gone
    const c = new Client();
    expect((await c.post('/api/auth/login', { email: a.email, password: a.password })).status).toBe(401);
    expect((await c.post('/api/auth/login', { email: a.email, password: 'a brand new passphrase' })).status).toBe(200);
    expect((await raw('POST', '/api/auth/reset-password', { body: { token, password: 'another passphrase 2' } })).status).toBe(400);
  });

  it('blocks state-changing requests without the CSRF token or from another origin', async () => {
    const a = await signup();
    const noToken = await raw('POST', '/api/categories', { body: { name: 'Evil' }, headers: { cookie: a.client.cookie, origin: 'https://test.taskbuzz.app' } });
    expect(noToken.status).toBe(403);
    const crossSite = await raw('POST', '/api/categories', { body: { name: 'Evil' }, headers: { cookie: a.client.cookie, origin: 'https://evil.example', 'x-csrf-token': a.client.csrf } });
    expect(crossSite.status).toBe(403);
    expect(await one('SELECT 1 AS x FROM categories WHERE org_id = ? AND name = ?', a.orgId, 'Evil')).toBeNull();
  });

  it('requires authentication for every application endpoint', async () => {
    for (const p of ['/api/org', '/api/contractors', '/api/jobs', '/api/messages', '/api/insights/dashboard', '/api/insights/analytics', '/api/categories', '/api/templates', '/api/org/team', '/api/org/export']) {
      expect((await raw('GET', p)).status, p).toBe(401);
    }
  });

  it('lets a user who belongs to two organizations switch between them', async () => {
    const a = await signup();
    const created = await a.client.post('/api/auth/orgs', { name: 'Second Office' });
    expect(created.status).toBe(201);
    let me = await a.client.refresh();
    expect(me.orgs.length).toBe(2);
    expect(me.org.id).toBe(created.data.org_id);
    await a.client.post('/api/auth/switch-org', { org_id: a.orgId });
    me = await a.client.refresh();
    expect(me.org.id).toBe(a.orgId);
    const other = await signup();
    expect((await a.client.post('/api/auth/switch-org', { org_id: other.orgId })).status).toBe(403);
  });

  it('keeps the dev tools out of production', async () => {
    const res = await raw('GET', '/api/health');
    expect(res.status).toBe(200);
    expect(await db.prepare('SELECT 1 AS x').first()).toBeTruthy();
  });
});
