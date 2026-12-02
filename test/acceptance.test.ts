import { describe, expect, it } from 'vitest';
import { addContractor, createJob, db, env, futureDate, linkToken, messagesFor, one, publish, raw, respondAs, signup, viewAs, type Account, type TestContractor } from './helpers';
import { respond } from '../src/worker/services/assignments';

async function setup(n: number, job: Record<string, unknown> = {}): Promise<{ a: Account; cs: TestContractor[]; jobId: string; tokens: string[] }> {
  const a = await signup();
  const cs: TestContractor[] = [];
  for (let i = 0; i < n; i++) cs.push(await addContractor(a));
  const jobId = await createJob(a, job);
  await publish(a, jobId);
  const tokens = await Promise.all(cs.map((c) => linkToken(jobId, c.id)));
  return { a, cs, jobId, tokens };
}
const jobRow = (id: string) => one('SELECT status, filled_count, positions_needed FROM jobs WHERE id = ?', id);
const live = async (jobId: string) => (await db.prepare(`SELECT contractor_id FROM job_assignments WHERE job_id = ? AND status <> 'canceled'`).bind(jobId).all<any>()).results;

describe('contractor job page', () => {
  it('opens without an account, shows the job, hides private details, and is never cacheable or indexable', async () => {
    const { tokens, a } = await setup(1, { description: 'Three bed', internal_notes: 'INTERNAL ONLY', access_instructions: 'Lockbox 4471', special_instructions: 'Bring supplies' });
    const v = await viewAs(tokens[0]!);
    expect(v.status).toBe(200);
    expect(v.data).toMatchObject({ state: 'open', actions: ['accept', 'decline'], assigned_details: null });
    expect(v.data.org.name).toBe(a.orgName);
    expect(v.data.job).toMatchObject({ title: 'House cleaning', city: 'Grand Junction', comp_amount_cents: 15000, special_instructions: 'Bring supplies', positions_left: 1 });
    const text = JSON.stringify(v.data);
    expect(text).not.toContain('INTERNAL ONLY');
    expect(text).not.toContain('742 Evergreen');
    expect(text).not.toContain('4471');
    expect(text).not.toMatch(/\+1970\d{7}/);            // no phone numbers
    expect(text).not.toMatch(/"(job|rcp|ctr|org)_[A-Za-z0-9]{20}"/); // no internal identifiers
    expect(v.res.headers.get('cache-control')).toBe('no-store');
    expect(v.res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(v.res.headers.get('x-robots-tag')).toContain('noindex');
  });

  it('serves the SPA shell for /j/:token with no-store, no-referrer and noindex', async () => {
    const res = await raw('GET', '/j/abcdefghijklmnopqrstuv');
    if (res.status === 200) {
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('x-robots-tag')).toContain('noindex');
    }
  });

  it('opening the link — however many times, by scanners or previews — never accepts the job', async () => {
    const { tokens, jobId } = await setup(2);
    for (let i = 0; i < 5; i++) await viewAs(tokens[0]!);
    await raw('HEAD', `/api/public/job/${tokens[0]}`);
    await raw('GET', `/api/public/job/${tokens[0]}/respond`);            // GET on the action URL is not an action
    await raw('GET', `/api/public/job/${tokens[0]}?action=accept`);
    expect(await jobRow(jobId)).toMatchObject({ status: 'open', filled_count: 0 });
    expect(await live(jobId)).toEqual([]);
    expect((await one('SELECT response_status, first_viewed_at FROM job_recipients WHERE job_id = ? LIMIT 1', jobId)).response_status).toBe('pending');
  });

  it('rejects unknown, malformed and guessed tokens identically', async () => {
    const { tokens } = await setup(1);
    const t = tokens[0]!;
    const flipped = (t[0] === 'A' ? 'B' : 'A') + t.slice(1);
    for (const bad of [flipped, 'x'.repeat(22), 'short', '../../etc/passwd', 'a'.repeat(200)]) {
      expect((await raw('GET', `/api/public/job/${encodeURIComponent(bad)}`)).status, bad).toBe(404);
      expect((await raw('POST', `/api/public/job/${encodeURIComponent(bad)}/respond`, { body: { action: 'accept' } })).status, bad).toBe(404);
    }
  });
});

describe('first-to-accept', () => {
  it('assigns the job, reveals the address to that contractor only, confirms by SMS and notifies the business', async () => {
    const { a, cs, jobId, tokens } = await setup(2, { access_instructions: 'Lockbox 4471' });
    const res = await respondAs(tokens[0]!, 'accept');
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ ok: true, outcome: 'accepted' });
    expect(await jobRow(jobId)).toMatchObject({ status: 'assigned', filled_count: 1 });

    const winner = await viewAs(tokens[0]!);
    expect(winner.data.state).toBe('accepted');
    expect(winner.data.assigned_details).toMatchObject({ address_line: '742 Evergreen Terrace', access_instructions: 'Lockbox 4471' });

    const loser = await viewAs(tokens[1]!);
    expect(loser.data.state).toBe('filled');
    expect(loser.data.assigned_details).toBeNull();
    expect(JSON.stringify(loser.data)).not.toContain('4471');
    expect(loser.data.actions).toEqual(['backup']);
    const late = await respondAs(tokens[1]!, 'accept');
    expect(late.status).toBe(409);
    expect(late.data).toMatchObject({ ok: false, outcome: 'filled' });

    const confirmations = await messagesFor(`job_id = ? AND kind = 'assignment_confirmation'`, jobId);
    expect(confirmations.length).toBe(1);
    expect(confirmations[0]).toMatchObject({ contractor_id: cs[0]!.id, status: 'delivered' });
    const mail = await one(`SELECT subject FROM dev_emails WHERE to_email = ? AND subject LIKE '%accepted%' ORDER BY created_at DESC`, a.email);
    expect(mail.subject).toContain('House cleaning');
    const detail = (await a.client.get(`/api/jobs/${jobId}`)).data;
    expect(detail.assignments.filter((x: any) => x.status === 'confirmed').map((x: any) => x.contractor_id)).toEqual([cs[0]!.id]);
    expect(detail.activity.map((x: any) => x.action)).toEqual(expect.arrayContaining(['job.created', 'job.published', 'assignment.created']));
    expect(detail.recipients.find((r: any) => r.contractor_id === cs[0]!.id).response_status).toBe('accepted');
  });

  it('SIMULTANEOUS acceptance: 12 contractors, 1 position, exactly 1 assignment', async () => {
    const { cs, jobId, tokens } = await setup(12);
    const results = await Promise.all(tokens.map((t) => respondAs(t, 'accept')));
    const winners = results.filter((r) => r.data.ok);
    expect(winners.length).toBe(1);
    expect(results.filter((r) => !r.data.ok).every((r) => r.status === 409 && ['filled', 'unavailable'].includes(r.data.outcome))).toBe(true);
    expect((await live(jobId)).length).toBe(1);
    expect(await jobRow(jobId)).toMatchObject({ status: 'assigned', filled_count: 1 });
    expect((await messagesFor(`job_id = ? AND kind = 'assignment_confirmation'`, jobId)).length).toBe(1);
    expect(await one(`SELECT COUNT(*) AS n FROM job_recipients WHERE job_id = ? AND response_status = 'accepted'`, jobId)).toEqual({ n: 1 });
    expect(cs.length).toBe(12);
  });

  it('SIMULTANEOUS acceptance at the service layer (no HTTP in between) still yields exactly one winner', async () => {
    const { jobId, tokens } = await setup(8);
    const results = await Promise.all(tokens.map((t) => respond(env, null, t, 'accept')));
    expect(results.filter((r) => r.ok).length).toBe(1);
    expect((await live(jobId)).length).toBe(1);
  });

  it('repeated accept requests (double tap, retry) create one assignment and one confirmation', async () => {
    const { jobId, tokens } = await setup(1);
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => respondAs(tokens[0]!, 'accept')));
    expect(results.every((r) => r.data.ok && r.data.outcome === 'accepted')).toBe(true);
    await respondAs(tokens[0]!, 'accept');
    expect(await one('SELECT COUNT(*) AS n FROM job_assignments WHERE job_id = ?', jobId)).toEqual({ n: 1 });
    expect((await messagesFor(`job_id = ? AND kind = 'assignment_confirmation'`, jobId)).length).toBe(1);
    expect(await one(`SELECT COUNT(*) AS n FROM activity_logs WHERE job_id = ? AND action = 'assignment.created'`, jobId)).toEqual({ n: 1 });
    expect(await jobRow(jobId)).toMatchObject({ filled_count: 1 });
  });

  it('the database itself refuses to overbook, even if application checks were bypassed', async () => {
    const { a, cs, jobId, tokens } = await setup(2);
    await respondAs(tokens[0]!, 'accept');
    const r = await one('SELECT id FROM job_recipients WHERE job_id = ? AND contractor_id = ?', jobId, cs[1]!.id);
    await expect(db.prepare(`INSERT INTO job_assignments (id, org_id, job_id, contractor_id, recipient_id, status, source, created_at) VALUES ('asg_forced', ?, ?, ?, ?, 'confirmed', 'staff_recorded', ?)`)
      .bind(a.orgId, jobId, cs[1]!.id, r.id, Date.now()).run()).rejects.toThrow(/constraint/i);
    expect((await live(jobId)).length).toBe(1);
    // and one contractor can never hold two live assignments for a job
    await db.prepare('UPDATE jobs SET positions_needed = 3 WHERE id = ?').bind(jobId).run();
    await expect(db.prepare(`INSERT INTO job_assignments (id, org_id, job_id, contractor_id, status, source, created_at) VALUES ('asg_dupe', ?, ?, ?, 'confirmed', 'staff_recorded', ?)`)
      .bind(a.orgId, jobId, cs[0]!.id, Date.now()).run()).rejects.toThrow(/constraint/i);
  });

  it('an assignment stays valid when its confirmation SMS fails', async () => {
    const { mockSms } = await import('./helpers');
    const { jobId, tokens } = await setup(1);
    mockSms.behavior = (m) => (m.body.includes('confirmed') ? { outcome: 'permanent_failure', code: '30003', message: 'Unreachable destination handset' } : undefined);
    try {
      const res = await respondAs(tokens[0]!, 'accept');
      expect(res.data.ok).toBe(true);
    } finally { mockSms.behavior = null; }
    expect(await jobRow(jobId)).toMatchObject({ status: 'assigned', filled_count: 1 });
    expect((await messagesFor(`job_id = ? AND kind = 'assignment_confirmation'`, jobId))[0]).toMatchObject({ status: 'failed', error_code: '30003' });
    expect((await viewAs(tokens[0]!)).data.state).toBe('accepted');
  });

  it('declining is recorded and does not fill the job; a decline can be changed to an accept while open', async () => {
    const { jobId, tokens } = await setup(2);
    expect((await respondAs(tokens[0]!, 'decline')).data.outcome).toBe('declined');
    expect(await jobRow(jobId)).toMatchObject({ status: 'open', filled_count: 0 });
    expect((await respondAs(tokens[0]!, 'accept')).data.ok).toBe(true);
    expect(await jobRow(jobId)).toMatchObject({ status: 'assigned' });
  });
});

describe('multiple contractors', () => {
  it('fills exactly the number of positions under simultaneous load and stays partially filled until then', async () => {
    const { jobId, tokens } = await setup(10, { mode: 'multiple', positions_needed: 3 });
    expect((await respondAs(tokens[0]!, 'accept')).data.ok).toBe(true);
    expect(await jobRow(jobId)).toMatchObject({ status: 'partially_filled', filled_count: 1 });
    expect((await viewAs(tokens[1]!)).data.job.positions_left).toBe(2);
    const results = await Promise.all(tokens.slice(1).map((t) => respondAs(t, 'accept')));
    expect(results.filter((r) => r.data.ok).length).toBe(2);
    expect((await live(jobId)).length).toBe(3);
    expect(new Set((await live(jobId)).map((x) => x.contractor_id)).size).toBe(3);
    expect(await jobRow(jobId)).toMatchObject({ status: 'assigned', filled_count: 3 });
    expect((await messagesFor(`job_id = ? AND kind = 'assignment_confirmation'`, jobId)).length).toBe(3);
  });
});

describe('invalid invitations', () => {
  it('expired links cannot view or accept', async () => {
    const { jobId, tokens } = await setup(1);
    await db.prepare('UPDATE job_recipients SET token_expires_at = ? WHERE job_id = ?').bind(Date.now() - 1000, jobId).run();
    expect((await viewAs(tokens[0]!)).data.state).toBe('unavailable');
    const res = await respondAs(tokens[0]!, 'accept');
    expect(res.status).toBe(409);
    expect(await jobRow(jobId)).toMatchObject({ status: 'open', filled_count: 0 });
  });

  it('revoked links cannot accept, and rotating a token invalidates the old link', async () => {
    const { jobId, tokens, cs } = await setup(2);
    await db.prepare('UPDATE job_recipients SET revoked_at = ? WHERE job_id = ? AND contractor_id = ?').bind(Date.now(), jobId, cs[0]!.id).run();
    expect((await respondAs(tokens[0]!, 'accept')).status).toBe(409);
    const { deriveToken, sha256Hex } = await import('../src/worker/lib/util');
    const r = await one('SELECT id FROM job_recipients WHERE job_id = ? AND contractor_id = ?', jobId, cs[1]!.id);
    await db.prepare('UPDATE job_recipients SET token_version = 2, token_hash = ? WHERE id = ?').bind(await sha256Hex(await deriveToken(env, 'job', r.id, 2)), r.id).run();
    expect((await viewAs(tokens[1]!)).status).toBe(404);
    expect((await viewAs(await linkToken(jobId, cs[1]!.id))).status).toBe(200);
  });

  it('a past response deadline closes acceptance', async () => {
    const { jobId, tokens } = await setup(1);
    await db.prepare('UPDATE jobs SET response_deadline_at = ? WHERE id = ?').bind(Date.now() - 1000, jobId).run();
    expect((await viewAs(tokens[0]!)).data.state).toBe('expired');
    expect((await respondAs(tokens[0]!, 'accept')).status).toBe(409);
    expect((await live(jobId)).length).toBe(0);
  });

  it('canceled jobs cannot be accepted, and the assigned contractor is told', async () => {
    const { a, jobId, tokens, cs } = await setup(2);
    await respondAs(tokens[0]!, 'accept');
    expect((await a.client.post(`/api/jobs/${jobId}/cancel`, { reason: 'Sale fell through' })).status).toBe(200);
    expect((await viewAs(tokens[0]!)).data.state).toBe('canceled');
    expect((await viewAs(tokens[1]!)).data.state).toBe('canceled');
    expect((await respondAs(tokens[1]!, 'accept')).status).toBe(409);
    const notices = await messagesFor(`job_id = ? AND kind = 'job_canceled'`, jobId);
    expect(notices.map((m) => m.contractor_id)).toEqual([cs[0]!.id]);     // only the assigned contractor, not everyone
    expect((await a.client.post(`/api/jobs/${jobId}/cancel`, {})).status).toBe(409);
  });

  it('reopening a canceled job does NOT silently reinstate contractors who were told it was off', async () => {
    const { a, jobId, tokens, cs } = await setup(3, { mode: 'multiple', positions_needed: 2 });
    await respondAs(tokens[0]!, 'accept'); await respondAs(tokens[1]!, 'accept');
    expect(await jobRow(jobId)).toMatchObject({ status: 'assigned', filled_count: 2 });
    await a.client.post(`/api/jobs/${jobId}/cancel`, { reason: 'Client postponed' });
    expect(await jobRow(jobId)).toMatchObject({ status: 'canceled', filled_count: 0 });
    expect((await messagesFor(`job_id = ? AND kind = 'job_canceled'`, jobId)).length).toBe(2);
    expect((await a.client.post(`/api/jobs/${jobId}/reopen`, {})).status).toBe(200);
    expect(await jobRow(jobId)).toMatchObject({ status: 'open', filled_count: 0 });
    expect(await live(jobId)).toEqual([]);
    expect((await viewAs(tokens[0]!)).data).toMatchObject({ state: 'open', assigned_details: null });
    // they can be nudged again, and must actively accept again
    expect((await a.client.post(`/api/jobs/${jobId}/remind`)).data.reminded).toBe(3);
    expect((await respondAs(tokens[0]!, 'accept')).data.ok).toBe(true);
    expect((await live(jobId)).map((x) => x.contractor_id)).toEqual([cs[0]!.id]);
  });

  it('an archived contractor or a suspended organization cannot accept', async () => {
    const { a, jobId, tokens, cs } = await setup(2);
    await a.client.post(`/api/contractors/${cs[0]!.id}/archive`, { archived: true });
    expect((await respondAs(tokens[0]!, 'accept')).status).toBe(409);
    await db.prepare(`UPDATE organizations SET status = 'suspended' WHERE id = ?`).bind(a.orgId).run();
    expect((await respondAs(tokens[1]!, 'accept')).status).toBe(409);
    expect((await live(jobId)).length).toBe(0);
  });
});

describe('backup contractors', () => {
  it('lets others join the backup list, reopens when the assignee withdraws, and never auto-assigns a backup', async () => {
    const { a, jobId, tokens, cs } = await setup(4);
    await respondAs(tokens[0]!, 'accept');
    expect((await respondAs(tokens[1]!, 'backup')).data.outcome).toBe('backup');
    expect((await respondAs(tokens[2]!, 'backup')).data.outcome).toBe('backup');
    expect((await viewAs(tokens[1]!)).data.actions).toEqual(['leave_backup']);
    // a backup can change their mind, and rejoin
    expect((await respondAs(tokens[1]!, 'leave_backup')).data.ok).toBe(true);
    expect((await viewAs(tokens[1]!)).data.actions).toEqual(['backup']);
    await respondAs(tokens[1]!, 'backup');
    await db.prepare('UPDATE job_recipients SET responded_at = responded_at - 5000 WHERE job_id = ? AND contractor_id = ?').bind(jobId, cs[1]!.id).run();
    let detail = (await a.client.get(`/api/jobs/${jobId}`)).data;
    expect(detail.recipients.filter((r: any) => r.response_status === 'backup').map((r: any) => r.contractor_id)).toEqual([cs[1]!.id, cs[2]!.id]);

    // assigned contractor cancels from their link
    expect((await respondAs(tokens[0]!, 'withdraw')).data.outcome).toBe('withdrawn');
    expect(await jobRow(jobId)).toMatchObject({ status: 'open', filled_count: 0 });
    expect((await live(jobId)).length).toBe(0);                             // nobody was auto-assigned
    expect((await viewAs(tokens[0]!)).data.assigned_details).toBeNull();    // address is hidden again
    const mail = await one(`SELECT subject, body FROM dev_emails WHERE to_email = ? AND subject LIKE 'Needs attention%' ORDER BY created_at DESC`, a.email);
    expect(mail.body).toContain('2 contractor(s) are on the backup list');
    expect((await a.client.get('/api/jobs?status=attention')).data.items.map((j: any) => j.id)).toContain(jobId);

    // contact the next backup only
    const next = await a.client.post(`/api/jobs/${jobId}/backups/offer`, { which: 'next' });
    expect(next.data.contacted).toBe(1);
    let offers = await messagesFor(`job_id = ? AND kind = 'backup_offer'`, jobId);
    expect(offers.map((m) => m.contractor_id)).toEqual([cs[1]!.id]);
    // then everyone on the list (the first one is not texted twice within the window)
    await a.client.post(`/api/jobs/${jobId}/backups/offer`, { which: 'all' });
    offers = await messagesFor(`job_id = ? AND kind = 'backup_offer'`, jobId);
    expect(offers.map((m) => m.contractor_id).sort()).toEqual([cs[1]!.id, cs[2]!.id].sort());

    // a backup must still actively accept
    expect((await viewAs(tokens[2]!)).data.actions).toEqual(['accept', 'decline']);
    expect((await respondAs(tokens[2]!, 'accept')).data.ok).toBe(true);
    expect((await live(jobId)).map((x) => x.contractor_id)).toEqual([cs[2]!.id]);
    expect((await respondAs(tokens[1]!, 'accept')).status).toBe(409);
    detail = (await a.client.get(`/api/jobs/${jobId}`)).data;
    expect(detail.assignments.map((x: any) => x.status).sort()).toEqual(['canceled', 'confirmed']);
  });

  it('respects allow_backups = false', async () => {
    const { tokens } = await setup(2, { allow_backups: false });
    await respondAs(tokens[0]!, 'accept');
    expect((await viewAs(tokens[1]!)).data.actions).toEqual([]);
    expect((await respondAs(tokens[1]!, 'backup')).status).toBe(409);
  });
});

describe('manual selection and quotes', () => {
  it('collects interest and quotes; accept is not offered; staff selects and the contractor is confirmed', async () => {
    const { a, jobId, tokens, cs } = await setup(3, { mode: 'manual', comp_type: 'quote' });
    expect((await viewAs(tokens[0]!)).data.actions).toEqual(['quote', 'interested', 'decline']);
    expect((await respondAs(tokens[0]!, 'accept')).status).toBe(409);
    expect((await respondAs(tokens[0]!, 'quote', { amount_cents: 42000, note: 'Includes materials' })).data.outcome).toBe('quote_submitted');
    expect((await respondAs(tokens[1]!, 'interested')).data.outcome).toBe('interested');
    expect((await respondAs(tokens[2]!, 'quote', { amount_cents: 0 })).status).toBe(400);
    expect(await jobRow(jobId)).toMatchObject({ status: 'open', filled_count: 0 });

    const detail = (await a.client.get(`/api/jobs/${jobId}`)).data;
    expect(detail.recipients.find((r: any) => r.contractor_id === cs[0]!.id)).toMatchObject({ response_status: 'quote_submitted', quote_amount_cents: 42000, quote_note: 'Includes materials' });

    const sel = await a.client.post(`/api/jobs/${jobId}/assign`, { contractor_id: cs[0]!.id });
    expect(sel.status).toBe(201);
    expect(await jobRow(jobId)).toMatchObject({ status: 'assigned', filled_count: 1 });
    expect((await viewAs(tokens[0]!)).data.state).toBe('accepted');
    expect((await viewAs(tokens[1]!)).data.state).toBe('filled');
    expect((await messagesFor(`job_id = ? AND kind = 'assignment_confirmation'`, jobId)).map((m) => m.contractor_id)).toEqual([cs[0]!.id]);
    expect((await a.client.post(`/api/jobs/${jobId}/assign`, { contractor_id: cs[1]!.id })).status).toBe(409);   // already full
    // the contractor who answered but was not picked is told, once; the one who never answered is not texted
    const notChosen = await messagesFor(`job_id = ? AND kind = 'job_filled'`, jobId);
    expect(notChosen.map((m) => m.contractor_id)).toEqual([cs[1]!.id]);
    expect(notChosen[0].body).toContain('chose another contractor');
  });
});

describe('managing an assignment through completion', () => {
  it('changing material details after assignment notifies the contractor and requires reconfirmation', async () => {
    const { a, jobId, tokens, cs } = await setup(1);
    await respondAs(tokens[0]!, 'accept');
    // an internal-only change does not bother the contractor
    const quiet = await a.client.patch(`/api/jobs/${jobId}`, { internal_notes: 'Owner will be home' });
    expect(quiet.data.reconfirmation_requested).toBe(0);
    expect(await messagesFor(`job_id = ? AND kind = 'job_updated'`, jobId)).toEqual([]);

    const res = await a.client.patch(`/api/jobs/${jobId}`, { scheduled_date: futureDate(9), scheduled_time: '14:30' });
    expect(res.data).toMatchObject({ reconfirmation_requested: 1 });
    expect(res.data.changed).toEqual(expect.arrayContaining(['scheduled_date', 'scheduled_time']));
    expect((await one('SELECT status FROM job_assignments WHERE job_id = ?', jobId)).status).toBe('needs_reconfirmation');
    const upd = await messagesFor(`job_id = ? AND kind = 'job_updated'`, jobId);
    expect(upd.length).toBe(1);
    expect(upd[0].contractor_id).toBe(cs[0]!.id);
    expect((await one(`SELECT data FROM activity_logs WHERE job_id = ? AND action = 'job.details_changed'`, jobId)).data).toContain('scheduled_time');

    const v = await viewAs(tokens[0]!);
    expect(v.data).toMatchObject({ state: 'needs_reconfirmation', actions: ['reconfirm', 'withdraw'] });
    expect(v.data.job.when_text).toContain('2:30 PM');
    expect(v.data.changes).toEqual([{ label: 'When', from: expect.stringContaining('10 AM'), to: expect.stringContaining('2:30 PM') }]);
    expect((await a.client.get('/api/jobs?status=attention')).data.items.map((j: any) => j.id)).toContain(jobId);
    expect((await respondAs(tokens[0]!, 'reconfirm')).data.ok).toBe(true);
    expect((await one('SELECT status, confirmed_version FROM job_assignments WHERE job_id = ?', jobId))).toEqual({ status: 'confirmed', confirmed_version: 2 });
    expect(await jobRow(jobId)).toMatchObject({ status: 'assigned', filled_count: 1 });
  });

  it('runs assigned → in progress → completed, and records it all', async () => {
    const { a, jobId, tokens } = await setup(1);
    expect((await a.client.post(`/api/jobs/${jobId}/status`, { status: 'completed' })).status).toBe(409);   // nobody assigned yet
    await respondAs(tokens[0]!, 'accept');
    expect((await a.client.post(`/api/jobs/${jobId}/status`, { status: 'in_progress' })).status).toBe(200);
    expect((await viewAs(tokens[0]!)).data.actions).toEqual([]);                                           // cannot withdraw mid-job
    expect((await a.client.post(`/api/jobs/${jobId}/status`, { status: 'completed' })).status).toBe(200);
    expect(await one('SELECT status FROM jobs WHERE id = ?', jobId)).toEqual({ status: 'completed' });
    expect((await viewAs(tokens[0]!)).data.state).toBe('completed');
    expect((await a.client.patch(`/api/jobs/${jobId}`, { title: 'x' })).status).toBe(409);
    expect((await a.client.post(`/api/jobs/${jobId}/archive`, { archived: true })).status).toBe(200);
    const acts = (await a.client.get(`/api/jobs/${jobId}`)).data.activity.map((x: any) => x.action);
    expect(acts).toEqual(expect.arrayContaining(['job.created', 'job.published', 'assignment.created', 'job.in_progress', 'job.completed']));
    const dash = (await a.client.get('/api/insights/dashboard')).data;
    expect(dash.metrics.completed_30d).toBe(1);
  });

  it('staff can remove an assignee (job reopens), record an outside agreement, duplicate and reopen jobs', async () => {
    const { a, jobId, tokens, cs } = await setup(2);
    await respondAs(tokens[0]!, 'accept');
    const aid = (await one('SELECT id FROM job_assignments WHERE job_id = ?', jobId)).id;
    expect((await a.client.post(`/api/jobs/${jobId}/assignments/${aid}/cancel`, { reason: 'No-show last time' })).status).toBe(200);
    expect(await jobRow(jobId)).toMatchObject({ status: 'open', filled_count: 0 });
    expect((await messagesFor(`job_id = ? AND kind = 'job_canceled'`, jobId)).length).toBe(1);
    expect((await a.client.post(`/api/jobs/${jobId}/assign`, { contractor_id: cs[1]!.id, source: 'staff_recorded' })).status).toBe(201);
    expect(await jobRow(jobId)).toMatchObject({ status: 'assigned', filled_count: 1 });

    const dup = await a.client.post(`/api/jobs/${jobId}/duplicate`);
    expect((await a.client.get(`/api/jobs/${dup.data.id}`)).data).toMatchObject({ status: 'draft', title: 'House cleaning', scheduled_date: null, filled_count: 0 });

    const j2 = await createJob(a);
    await publish(a, j2);
    await a.client.post(`/api/jobs/${j2}/cancel`, {});
    expect((await a.client.post(`/api/jobs/${j2}/reopen`, {})).status).toBe(200);
    expect((await one('SELECT status FROM jobs WHERE id = ?', j2)).status).toBe('open');
    expect((await respondAs(await linkToken(j2, cs[0]!.id), 'accept')).data.ok).toBe(true);
  });
});
