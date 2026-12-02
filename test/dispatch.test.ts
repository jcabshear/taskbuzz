import { describe, expect, it } from 'vitest';
import { addContractor, categoryId, createJob, db, env, messagesFor, mockSms, one, publish, signup, linkToken, viewAs } from './helpers';
import { smsSegments } from '../src/shared/constants';
import { processMessage, sweepOutbox } from '../src/worker/services/outbox';

describe('job creation', () => {
  it('needs only a title, and applies sensible defaults', async () => {
    const a = await signup();
    const res = await a.client.post('/api/jobs', { title: 'Fix leaking tap' });
    expect(res.status).toBe(201);
    const job = (await a.client.get(`/api/jobs/${res.data.id}`)).data;
    expect(job).toMatchObject({ status: 'draft', mode: 'first_to_accept', positions_needed: 1, comp_type: 'discuss', schedule_type: 'specific', filled_count: 0 });
    expect((await a.client.post('/api/jobs', { description: 'no title' })).status).toBe(400);
  });

  it('stores the scheduled instant in UTC using the organization time zone (DST-safe)', async () => {
    const a = await signup({ timezone: 'America/Denver' });
    const winter = await createJob(a, { scheduled_date: '2027-01-15', scheduled_time: '10:00' });
    const summer = await createJob(a, { scheduled_date: '2027-07-15', scheduled_time: '10:00' });
    expect((await one('SELECT scheduled_at FROM jobs WHERE id = ?', winter)).scheduled_at).toBe(Date.UTC(2027, 0, 15, 17, 0)); // MST = UTC-7
    expect((await one('SELECT scheduled_at FROM jobs WHERE id = ?', summer)).scheduled_at).toBe(Date.UTC(2027, 6, 15, 16, 0)); // MDT = UTC-6
  });

  it('normalises mode, compensation and schedule combinations', async () => {
    const a = await signup();
    const id = await createJob(a, { mode: 'first_to_accept', positions_needed: 4, comp_type: 'quote', comp_amount_cents: 999, schedule_type: 'asap', scheduled_date: '2027-01-01' });
    expect(await one('SELECT positions_needed, comp_amount_cents, scheduled_date, scheduled_at FROM jobs WHERE id = ?', id)).toEqual({ positions_needed: 1, comp_amount_cents: null, scheduled_date: null, scheduled_at: null });
    expect((await a.client.post('/api/jobs', { title: 'x', schedule_type: 'range', scheduled_date: '2027-02-10', scheduled_end_date: '2027-02-01' })).status).toBe(400);
  });

  it('saves, lists and reuses templates', async () => {
    const a = await signup();
    const cat = await categoryId(a, 'House cleaning');
    const tpl = await a.client.post('/api/templates', { name: 'Move-out clean', data: { title: 'Move-out cleaning', description: 'Full clean', duration_minutes: 180, comp_type: 'fixed', comp_amount_cents: 22000, category_ids: [cat], mode: 'first_to_accept' } });
    expect(tpl.status).toBe(201);
    const list = (await a.client.get('/api/templates')).data;
    expect(list[0].data.title).toBe('Move-out cleaning');
    const job = await a.client.post('/api/jobs', { ...list[0].data, template_id: tpl.data.id, scheduled_date: '2027-03-01' });
    expect(job.status).toBe(201);
    expect((await a.client.get('/api/templates')).data[0].use_count).toBe(1);
    expect((await a.client.get(`/api/jobs/${job.data.id}`)).data).toMatchObject({ title: 'Move-out cleaning', comp_amount_cents: 22000, template_id: tpl.data.id });
  });
});

describe('recipient filtering', () => {
  it('includes only reachable contractors and explains every exclusion', async () => {
    const a = await signup();
    const cleaning = await categoryId(a, 'House cleaning');
    const ok = await addContractor(a, { categoryIds: [cleaning], first: 'Okay' });
    const noConsent = await addContractor(a, { categoryIds: [cleaning], consent: false, first: 'NoConsent' });
    const unavailable = await addContractor(a, { categoryIds: [cleaning], availability: 'unavailable', first: 'Away' });
    const noPhone = await addContractor(a, { categoryIds: [cleaning], phone: null, first: 'NoPhone' });
    const inactive = await addContractor(a, { categoryIds: [cleaning], first: 'Inactive' });
    await a.client.patch(`/api/contractors/${inactive.id}`, { is_active: false });
    const archived = await addContractor(a, { categoryIds: [cleaning], first: 'Archived' });
    await a.client.post(`/api/contractors/${archived.id}/archive`, { archived: true });
    const otherCat = await addContractor(a, { categoryIds: [await categoryId(a, 'Plumbing')], first: 'Plumber' });

    const jobId = await createJob(a, { category_ids: [cleaning] });
    const p = (await a.client.post(`/api/jobs/${jobId}/preview`, { spec: { type: 'categories', category_ids: [cleaning] } })).data;
    expect(p.eligible.map((e: any) => e.id)).toEqual([ok.id]);
    const reasons = Object.fromEntries(p.excluded.map((e: any) => [e.id, e.reason]));
    expect(reasons).toEqual({ [noConsent.id]: 'no_consent', [unavailable.id]: 'unavailable', [noPhone.id]: 'no_phone', [inactive.id]: 'inactive' });
    expect(p.sms_preview).toContain('Reply STOP');
    expect(p.estimated_cost_micros).toBeGreaterThan(0);

    // "include unavailable" is an explicit choice; consent is never overridable
    const p2 = (await a.client.post(`/api/jobs/${jobId}/preview`, { spec: { type: 'categories', category_ids: [cleaning], only_available: false } })).data;
    expect(p2.eligible.map((e: any) => e.id).sort()).toEqual([ok.id, unavailable.id].sort());
    const p3 = (await a.client.post(`/api/jobs/${jobId}/preview`, { spec: { type: 'contractors', contractor_ids: [noConsent.id, otherCat.id] } })).data;
    expect(p3.eligible.map((e: any) => e.id)).toEqual([otherCat.id]);
  });

  it('filters by service area and by saved group', async () => {
    const a = await signup();
    const fruita = await addContractor(a, { areas: 'Fruita, Loma' }), gj = await addContractor(a, { areas: 'Grand Junction' });
    const jobId = await createJob(a);
    const p = (await a.client.post(`/api/jobs/${jobId}/preview`, { spec: { type: 'all', service_area: 'fruita' } })).data;
    expect(p.eligible.map((e: any) => e.id)).toEqual([fruita.id]);
    const g = await a.client.post('/api/groups', { name: 'A-team', contractor_ids: [gj.id] });
    const p2 = (await a.client.post(`/api/jobs/${jobId}/preview`, { spec: { type: 'group', group_id: g.data.id } })).data;
    expect(p2.eligible.map((e: any) => e.id)).toEqual([gj.id]);
  });

  it('sends ONE notification to a contractor who matches several selected categories', async () => {
    const a = await signup();
    const c1 = await categoryId(a, 'House cleaning'), c2 = await categoryId(a, 'Deep cleaning');
    const both = await addContractor(a, { categoryIds: [c1, c2] });
    const one_ = await addContractor(a, { categoryIds: [c2] });
    const jobId = await createJob(a, { category_ids: [c1, c2] });
    const res = await publish(a, jobId, { type: 'categories', category_ids: [c1, c2] });
    expect(res.recipients).toBe(2);
    expect((await messagesFor(`job_id = ? AND kind = 'job_notification'`, jobId)).map((m) => m.contractor_id).sort()).toEqual([both.id, one_.id].sort());
    expect(await one('SELECT COUNT(*) AS n FROM job_recipients WHERE job_id = ?', jobId)).toEqual({ n: 2 });
  });
});

describe('SMS dispatch', () => {
  it('publishes: one personal link per contractor, concise compliant text, nothing private', async () => {
    const a = await signup();
    const c1 = await addContractor(a), c2 = await addContractor(a);
    const jobId = await createJob(a, { internal_notes: 'SECRET owner is difficult', access_instructions: 'Lockbox 4471', description: 'Three bed, two bath' });
    mockSms.sent.length = 0;
    const res = await publish(a, jobId);
    expect(res.recipients).toBe(2);
    expect((await one('SELECT status, published_at FROM jobs WHERE id = ?', jobId)).status).toBe('open');

    const mine = mockSms.sent.filter((s) => [c1.phone, c2.phone].includes(s.to));
    expect(mine.length).toBe(2);
    const links = mine.map((s) => /https:\/\/test\.taskbuzz\.app\/j\/([\w-]{22})/.exec(s.body)![1]);
    expect(new Set(links).size).toBe(2);                                   // unique per recipient
    for (const s of mine) {
      expect(s.body.startsWith('TaskBuzz: New job')).toBe(true);
      expect(s.body).toContain(a.orgName);
      expect(s.body).toContain('House cleaning');
      expect(s.body).toContain('Grand Junction, CO');
      expect(s.body).toContain('$150');
      expect(s.body).toContain('Reply STOP to opt out.');
      expect(s.body).not.toContain('SECRET');                              // internal notes
      expect(s.body).not.toContain('742 Evergreen');                       // street address
      expect(s.body).not.toContain('4471');                                // access details
      expect(s.body).not.toMatch(/bit\.ly|tinyurl/);
      expect(smsSegments(s.body).segments).toBeLessThanOrEqual(2);
    }
    // the link token is the right one for that contractor, and is not stored anywhere in the database
    expect(links).toContain(await linkToken(jobId, c1.id));
    const rows = await messagesFor('job_id = ?', jobId);
    for (const m of rows) {
      expect(m.body).toContain('{link}');
      expect(m).toMatchObject({ status: 'delivered', provider: 'mock' });
      expect(m.provider_sid).toMatch(/^SMmock/);
    }
    const dump = JSON.stringify((await db.prepare('SELECT * FROM job_recipients WHERE job_id = ?').bind(jobId).all()).results);
    for (const l of links) expect(dump).not.toContain(l);
    // messaging history shown to staff never contains a contractor's live link
    const detail = (await a.client.get(`/api/jobs/${jobId}`)).data;
    expect(JSON.stringify(detail.messages)).not.toMatch(/\/j\/[\w-]{22}/);
    expect(detail.activity.map((x: any) => x.action)).toContain('job.published');
    const usage = await one(`SELECT quantity FROM usage_records WHERE org_id = ? AND metric = 'sms_messages_out'`, a.orgId);
    expect(usage.quantity).toBe(4);   // 2 job texts + the 2 opt-in confirmations sent when consent was recorded
  });

  it('publishing twice (double click, retry) never duplicates invitations or texts', async () => {
    const a = await signup();
    await addContractor(a); await addContractor(a);
    const jobId = await createJob(a);
    const [r1, r2] = await Promise.all([a.client.post(`/api/jobs/${jobId}/publish`, { spec: { type: 'all' } }), a.client.post(`/api/jobs/${jobId}/publish`, { spec: { type: 'all' } })]);
    expect([r1.status, r2.status].filter((s) => s === 200).length).toBeGreaterThanOrEqual(1);
    await a.client.post(`/api/jobs/${jobId}/publish`, { spec: { type: 'all' } });
    expect(await one('SELECT COUNT(*) AS n FROM job_recipients WHERE job_id = ?', jobId)).toEqual({ n: 2 });
    expect((await messagesFor(`job_id = ? AND kind = 'job_notification'`, jobId)).length).toBe(2);
  });

  it('requires a verified email before any text can be sent', async () => {
    const a = await signup({ verified: false });
    await addContractor(a);
    const jobId = await createJob(a);
    const res = await a.client.post(`/api/jobs/${jobId}/publish`, { spec: { type: 'all' } });
    expect(res.status).toBe(403);
    expect(res.data.error.code).toBe('email_unverified');
    expect(await messagesFor('job_id = ?', jobId)).toEqual([]);
  });

  it('redistribution reaches only contractors who were not already invited', async () => {
    const a = await signup();
    const first = await addContractor(a);
    const jobId = await createJob(a);
    await publish(a, jobId, { type: 'contractors', contractor_ids: [first.id] });
    const second = await addContractor(a);
    const res = await a.client.post(`/api/jobs/${jobId}/redistribute`, { spec: { type: 'all' } });
    expect(res.data.recipients).toBe(1);
    const msgs = await messagesFor(`job_id = ? AND kind = 'job_notification'`, jobId);
    expect(msgs.map((m) => m.contractor_id).sort()).toEqual([first.id, second.id].sort());
    expect((await a.client.post(`/api/jobs/${jobId}/redistribute`, { spec: { type: 'all' } })).status).toBe(400);
  });

  it('re-checks consent at send time: an opt-out while the message is queued stops it', async () => {
    const a = await signup();
    const c = await addContractor(a);
    const jobId = await createJob(a);
    // Queue but do not send: defer the message exactly as quiet hours would.
    await db.prepare(`UPDATE organizations SET settings = json_set(settings, '$.quiet_hours', json('{"enabled":true,"start":"00:00","end":"23:59"}')) WHERE id = ?`).bind(a.orgId).run();
    await publish(a, jobId);
    const [queued] = await messagesFor('job_id = ?', jobId);
    expect(queued.status).toBe('queued');
    expect(queued.send_after).toBeGreaterThan(Date.now());

    await a.client.post(`/api/contractors/${c.id}/consent`, { status: 'revoked' });
    await db.prepare('UPDATE messages SET send_after = 0 WHERE id = ?').bind(queued.id).run();
    mockSms.sent.length = 0;
    expect(await processMessage(env, queued.id)).toBe('skipped');
    expect(mockSms.sent.filter((s) => s.to === c.phone)).toEqual([]);
    expect((await one('SELECT status, status_detail, provider_sid FROM messages WHERE id = ?', queued.id))).toEqual({ status: 'skipped', status_detail: 'no_consent', provider_sid: null });
  });

  it('does not send queued notifications after the job is filled or canceled', async () => {
    const a = await signup();
    const c1 = await addContractor(a), c2 = await addContractor(a);
    await db.prepare(`UPDATE organizations SET settings = json_set(settings, '$.quiet_hours', json('{"enabled":true,"start":"00:00","end":"23:59"}')) WHERE id = ?`).bind(a.orgId).run();
    const filled = await createJob(a), canceled = await createJob(a);
    await publish(a, filled); await publish(a, canceled);
    await a.client.post(`/api/jobs/${filled}/assign`, { contractor_id: c1.id, source: 'staff_recorded' });
    await a.client.post(`/api/jobs/${canceled}/cancel`, { reason: 'Seller changed plans' });
    await db.prepare(`UPDATE messages SET send_after = 1 WHERE job_id IN (?, ?) AND status = 'queued'`).bind(filled, canceled).run();
    mockSms.sent.length = 0;
    await sweepOutbox(env, null);
    const sent = mockSms.sent.filter((s) => s.body.includes('New job'));
    expect(sent).toEqual([]);
    const f = await messagesFor(`job_id = ? AND kind = 'job_notification'`, filled);
    expect(f.map((m) => m.status)).toEqual(['canceled', 'canceled']);
    expect(f[0].status_detail).toBe('job_assigned');
    expect((await messagesFor(`job_id = ? AND kind = 'job_notification'`, canceled)).every((m) => m.status === 'canceled')).toBe(true);
    void c2;
  });

  it('defers non-urgent notifications during quiet hours but sends urgent jobs immediately', async () => {
    const a = await signup();
    await addContractor(a);
    await db.prepare(`UPDATE organizations SET settings = json_set(settings, '$.quiet_hours', json('{"enabled":true,"start":"00:00","end":"23:59"}')) WHERE id = ?`).bind(a.orgId).run();
    const normal = await createJob(a), urgent = await createJob(a, { urgency: 'urgent' });
    const p = (await a.client.post(`/api/jobs/${normal}/preview`, { spec: { type: 'all' } })).data;
    expect(p.quiet_hours_until).toBeGreaterThan(Date.now());
    expect((await publish(a, normal)).deferred_until).toBeGreaterThan(Date.now());
    expect((await publish(a, urgent)).deferred_until).toBeNull();
    expect((await messagesFor('job_id = ?', normal))[0].status).toBe('queued');
    expect((await messagesFor('job_id = ?', urgent))[0].status).toBe('delivered');
  });

  it('enforces compliance language even when an organization customises its template', async () => {
    const a = await signup();
    const c = await addContractor(a);
    expect((await a.client.put('/api/org/sms-templates/job_notification', { body: 'New gig {title}' })).status).toBe(400);            // no {link}
    expect((await a.client.put('/api/org/sms-templates/job_notification', { body: 'Gig {title} {link} see http://x.co' })).status).toBe(400); // foreign link
    expect((await a.client.put('/api/org/sms-templates/job_notification', { body: 'New gig {title} {link}' })).status).toBe(400);              // must name the business
    expect((await a.client.put('/api/org/sms-templates/job_notification', { body: '{org}: {{title}} {link}' })).status).toBe(400);             // malformed placeholder
    expect((await a.client.put('/api/org/sms-templates/job_notification', { body: '{org}: {discount} {link}' })).status).toBe(400);            // unknown placeholder
    const ok = await a.client.put('/api/org/sms-templates/job_notification', { body: '{org} has work: {title}, {when}. {link}' });
    expect(ok.status).toBe(200);
    const jobId = await createJob(a);
    mockSms.sent.length = 0;
    await publish(a, jobId);
    const sms = mockSms.sent.find((s) => s.to === c.phone)!;
    expect(sms.body.startsWith('TaskBuzz: ')).toBe(true);
    expect(sms.body).toContain('Reply STOP to opt out.');
    expect(sms.body).toContain(`${a.orgName} has work: House cleaning`);
  });

  it('direct offers go to exactly one contractor and are not assignments until accepted', async () => {
    const a = await signup();
    const c1 = await addContractor(a), c2 = await addContractor(a);
    const jobId = await createJob(a, { mode: 'direct' });
    expect((await a.client.post(`/api/jobs/${jobId}/publish`, { spec: { type: 'contractors', contractor_ids: [c1.id, c2.id] } })).status).toBe(400);
    await publish(a, jobId, { type: 'contractors', contractor_ids: [c1.id] });
    expect(await one('SELECT status, filled_count FROM jobs WHERE id = ?', jobId)).toEqual({ status: 'open', filled_count: 0 });
    const v = await viewAs(await linkToken(jobId, c1.id));
    expect(v.data.actions).toEqual(['accept', 'decline']);
  });
});
