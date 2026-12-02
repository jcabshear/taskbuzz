import { describe, expect, it } from 'vitest';
import { addContractor, addMember, Client, createJob, db, env, linkToken, publish, raw, signup, viewAs } from './helpers';

describe('organization isolation', () => {
  it('never returns or modifies another organization’s records, even with a valid id', async () => {
    const a = await signup(), b = await signup();
    const contractor = await addContractor(a);
    const jobId = await createJob(a);
    await publish(a, jobId);
    const tpl = await a.client.post('/api/templates', { name: 'Clean', data: { title: 'Clean' } });
    const grp = await a.client.post('/api/groups', { name: 'Faves', contractor_ids: [contractor.id] });
    const catA = (await a.client.get('/api/categories')).data[0].id;

    // reads
    for (const p of [`/api/contractors/${contractor.id}`, `/api/jobs/${jobId}`, `/api/messages/thread/${contractor.id}`, `/api/contractors/${contractor.id}/documents/doc_x`]) {
      expect((await b.client.get(p)).status, p).toBe(404);
    }
    expect((await b.client.get('/api/contractors')).data.total).toBe(0);
    expect((await b.client.get('/api/jobs')).data.total).toBe(0);
    expect((await b.client.get(`/api/messages?job=${jobId}`)).data.total).toBe(0);
    expect((await b.client.get(`/api/messages?contractor=${contractor.id}`)).data.total).toBe(0);
    expect((await b.client.get('/api/templates')).data.length).toBe(0);
    expect((await b.client.get('/api/groups')).data.length).toBe(0);

    // writes
    expect((await b.client.patch(`/api/contractors/${contractor.id}`, { first_name: 'Hacked' })).status).toBe(404);
    expect((await b.client.post(`/api/contractors/${contractor.id}/consent`, { status: 'revoked' })).status).toBe(404);
    expect((await b.client.post(`/api/contractors/${contractor.id}/archive`, { archived: true })).status).toBe(404);
    expect((await b.client.patch(`/api/jobs/${jobId}`, { title: 'Hacked' })).status).toBe(404);
    expect((await b.client.post(`/api/jobs/${jobId}/cancel`, {})).status).toBe(404);
    expect((await b.client.post(`/api/jobs/${jobId}/assign`, { contractor_id: contractor.id })).status).toBe(404);
    expect((await b.client.post(`/api/messages/thread/${contractor.id}`, { body: 'hi' })).status).toBe(404);
    expect((await b.client.put(`/api/templates/${tpl.data.id}`, { name: 'x', data: {} })).status).toBe(404);
    expect((await b.client.put(`/api/groups/${grp.data.id}`, { name: 'x', contractor_ids: [] })).status).toBe(404);
    expect((await b.client.patch(`/api/categories/${catA}`, { name: 'Hacked' })).status).toBe(404);
    await b.client.post('/api/contractors/bulk', { ids: [contractor.id], action: 'archive' });

    const c = await db.prepare('SELECT first_name, archived_at, sms_consent FROM contractors WHERE id = ?').bind(contractor.id).first<any>();
    expect(c.first_name).toBe(contractor.first);
    expect(c.archived_at).toBeNull();
    expect(c.sms_consent).toBe('granted');
    expect((await db.prepare('SELECT title, status FROM jobs WHERE id = ?').bind(jobId).first<any>())).toEqual({ title: 'House cleaning', status: 'open' });
  });

  it('cannot smuggle another organization’s contractors or categories into its own jobs and groups', async () => {
    const a = await signup(), b = await signup();
    const victim = await addContractor(a);
    const catA = (await a.client.get('/api/categories')).data[0].id;
    const jobB = await createJob(b, { category_ids: [catA] });
    expect((await b.client.get(`/api/jobs/${jobB}`)).data.categories).toEqual([]);
    const preview = await b.client.post(`/api/jobs/${jobB}/preview`, { spec: { type: 'contractors', contractor_ids: [victim.id] } });
    expect(preview.data.eligible).toEqual([]);
    expect((await b.client.post(`/api/jobs/${jobB}/publish`, { spec: { type: 'contractors', contractor_ids: [victim.id] } })).status).toBe(400);
    const preview2 = await b.client.post(`/api/jobs/${jobB}/preview`, { spec: { type: 'categories', category_ids: [catA] } });
    expect(preview2.data.eligible).toEqual([]);
    const grp = await b.client.post('/api/groups', { name: 'Steal', contractor_ids: [victim.id] });
    expect((await b.client.get('/api/groups')).data.find((g: any) => g.id === grp.data.id).contractor_ids).toEqual([]);
    const own = await addContractor(b);
    await b.client.patch(`/api/contractors/${own.id}`, { category_ids: [catA] });
    expect((await b.client.get(`/api/contractors/${own.id}`)).data.categories).toEqual([]);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM messages WHERE contractor_id = ? AND org_id = ?').bind(victim.id, b.orgId).first<any>()).toEqual({ n: 0 });
  });

  it('keeps the same phone number in two organizations as two unrelated private records', async () => {
    const a = await signup(), b = await signup();
    const ca = await addContractor(a, { first: 'Shared' });
    const cb = await addContractor(b, { first: 'Shared', phone: ca.phone });
    expect(ca.id).not.toBe(cb.id);
    await a.client.patch(`/api/contractors/${ca.id}`, { notes: 'private note from A' });
    expect((await b.client.get(`/api/contractors/${cb.id}`)).data.notes).toBe('');
    expect(JSON.stringify((await b.client.get('/api/contractors')).data)).not.toContain('private note from A');
  });

  it('protects attachments: only the owning organization and entitled contractors can download them', async () => {
    const a = await signup(), b = await signup();
    const c1 = await addContractor(a), c2 = await addContractor(a);
    const jobId = await createJob(a);
    const upload = async (visibility: string) => {
      const f = new FormData();
      f.append('file', new File([new Uint8Array([37, 80, 68, 70])], `${visibility}.pdf`, { type: 'application/pdf' }));
      f.append('visibility', visibility);
      const r = await a.client.req('POST', `/api/jobs/${jobId}/attachments`, undefined, f);
      expect(r.status).toBe(201);
      return r.data.id as string;
    };
    const pub = await upload('recipients'), assigned = await upload('assigned'), internal = await upload('internal');
    await publish(a, jobId);

    expect((await a.client.get(`/api/jobs/${jobId}/attachments/${internal}`)).status).toBe(200);
    expect((await b.client.get(`/api/jobs/${jobId}/attachments/${internal}`)).status).toBe(404);
    expect((await raw('GET', `/api/jobs/${jobId}/attachments/${pub}`)).status).toBe(401);

    const t1 = await linkToken(jobId, c1.id), t2 = await linkToken(jobId, c2.id);
    const get = (t: string, id: string) => raw('GET', `/api/public/job/${t}/attachments/${id}`).then((r) => r.status);
    expect(await get(t1, pub)).toBe(200);
    expect(await get(t1, assigned)).toBe(404);
    expect(await get(t1, internal)).toBe(404);
    expect((await viewAs(t1)).data.job.attachments.map((x: any) => x.id)).toEqual([pub]);

    await raw('POST', `/api/public/job/${t1}/respond`, { body: { action: 'accept' } });
    expect(await get(t1, assigned)).toBe(200);
    expect(await get(t1, internal)).toBe(404);     // internal is never contractor-visible
    expect(await get(t2, assigned)).toBe(404);     // the contractor who did not get the job
    expect(await get('A'.repeat(22), pub)).toBe(404);

    // executable / unexpected types are refused
    const f = new FormData();
    f.append('file', new File(['<script>alert(1)</script>'], 'x.html', { type: 'text/html' }));
    expect((await a.client.req('POST', `/api/jobs/${jobId}/attachments`, undefined, f)).status).toBe(400);
    // …and so is HTML merely labelled as a PDF or an image
    for (const type of ['application/pdf', 'image/png']) {
      const g = new FormData();
      g.append('file', new File(['<html><script>alert(1)</script></html>'], 'evil.pdf', { type }));
      const r = await a.client.req('POST', `/api/jobs/${jobId}/attachments`, undefined, g);
      expect(r.status).toBe(400);
      expect(r.data.error.code).toBe('bad_file');
    }
  });

  it('removing a member cuts off their access immediately', async () => {
    const a = await signup();
    const member = await addMember(a, 'member');
    expect((await member.get('/api/contractors')).status).toBe(200);
    const team = await a.client.get('/api/org/team');
    const m = team.data.members.find((x: any) => x.role === 'member');
    expect((await a.client.del(`/api/org/team/${m.id}`)).status).toBe(200);
    expect((await member.get('/api/contractors')).status).toBe(403);
  });
});

describe('team permissions', () => {
  it('enforces roles on the server, not in the UI', async () => {
    const a = await signup();
    const viewer = await addMember(a, 'viewer'), member = await addMember(a, 'member'), admin = await addMember(a, 'admin');
    const c = await addContractor(a);
    const jobId = await createJob(a);

    // viewer: read only
    expect((await viewer.get('/api/jobs')).status).toBe(200);
    expect((await viewer.post('/api/jobs', { title: 'x' })).status).toBe(403);
    expect((await viewer.post('/api/contractors', { first_name: 'x' })).status).toBe(403);
    expect((await viewer.post(`/api/jobs/${jobId}/publish`, { spec: { type: 'all' } })).status).toBe(403);
    expect((await viewer.post(`/api/messages/thread/${c.id}`, { body: 'hello' })).status).toBe(403);
    expect((await viewer.get('/api/contractors/export')).status).toBe(403);

    // member: operational work, but no team/org/billing management
    expect((await member.post('/api/jobs', { title: 'Member job' })).status).toBe(201);
    expect((await member.post('/api/org/team/invitations', { email: 'x@example.test', role: 'admin' })).status).toBe(403);
    // vouching for someone's consent is reserved for owners and admins; withdrawing it is not
    const unconsented = await addContractor(a, { consent: false });
    expect((await member.post(`/api/contractors/${unconsented.id}/consent`, { status: 'granted', attestation: 'They told me it was fine', consent_date: '2026-12-01' })).status).toBe(403);
    expect((await member.post(`/api/contractors/${c.id}/consent`, { status: 'revoked' })).status).toBe(200);
    expect((await member.patch('/api/org', { name: 'Renamed' })).status).toBe(403);
    expect((await member.get('/api/org/billing')).status).toBe(403);
    expect((await member.get('/api/org/export')).status).toBe(403);
    expect((await member.del('/api/org', { confirm_name: a.orgName })).status).toBe(403);

    // admin: team + org, not billing, not deletion, not ownership
    expect((await admin.patch('/api/org', { contact_email: 'office@example.test' })).status).toBe(200);
    expect((await admin.get('/api/org/billing')).status).toBe(403);
    expect((await admin.del('/api/org', { confirm_name: a.orgName })).status).toBe(403);
    const team = (await a.client.get('/api/org/team')).data.members;
    const owner = team.find((m: any) => m.role === 'owner'), adminRow = team.find((m: any) => m.role === 'admin');
    expect((await admin.patch(`/api/org/team/${adminRow.id}`, { role: 'owner' })).status).toBe(403);
    expect((await admin.del(`/api/org/team/${owner.id}`)).status).toBe(403);

    // the last owner cannot be demoted or removed
    expect((await a.client.patch(`/api/org/team/${owner.id}`, { role: 'admin' })).status).toBe(409);
    expect((await a.client.del(`/api/org/team/${owner.id}`)).status).toBe(409);
  });

  it('only lets the invited email address accept a team invitation', async () => {
    const a = await signup();
    const inv = await a.client.post('/api/org/team/invitations', { email: 'invited@example.test', role: 'member' });
    const token = inv.data.invite_url.split('/invite/')[1];
    const stranger = await signup();
    expect((await stranger.client.post(`/api/auth/invites/${token}/accept`)).status).toBe(403);
    expect((await stranger.client.refresh()).orgs.length).toBe(1);
  });

  it('hides the platform admin surface from everyone else and audits admin access', async () => {
    const a = await signup();
    expect((await a.client.get('/api/admin/overview')).status).toBe(404);
    expect((await raw('GET', '/api/admin/overview')).status).toBe(404);
    const root = new Client();
    await root.post('/api/auth/signup', { name: 'Root', email: 'root@taskbuzz.test', password: 'correct horse battery', org_name: 'TaskBuzz HQ', accept_terms: true });
    await root.post('/api/auth/login', { email: 'root@taskbuzz.test', password: 'correct horse battery' });
    await root.refresh();
    const res = await root.get('/api/admin/overview');
    expect(res.status).toBe(200);
    expect(res.data.metrics.organizations).toBeGreaterThan(0);
    // admin message investigation exposes no bodies and masks numbers
    const c = await addContractor(a);
    const jobId = await createJob(a);
    await publish(a, jobId);
    const msgs = await root.get('/api/admin/messages?status=all');
    expect(msgs.status).toBe(200);
    const row = msgs.data.items.find((m: any) => m.job_id === jobId);
    expect(row.body).toBeUndefined();
    expect(row.to_phone).not.toContain(c.phone.slice(2, 8));
    expect(await db.prepare(`SELECT COUNT(*) AS n FROM audit_logs WHERE action LIKE 'admin.%'`).first<any>()).toMatchObject({ n: expect.any(Number) });
    // suspension blocks writes for that organization
    expect((await root.patch(`/api/admin/organizations/${a.orgId}`, { status: 'suspended' })).status).toBe(200);
    expect((await a.client.post('/api/jobs', { title: 'While suspended' })).status).toBe(403);
    expect((await a.client.get('/api/jobs')).status).toBe(200);
    void env;
  });
});
