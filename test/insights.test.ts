import { describe, expect, it } from 'vitest';
import { addContractor, createJob, linkToken, publish, respondAs, signup } from './helpers';

/** The numbers shown on Analytics and the Dashboard, checked against a known scenario. */
describe('analytics and dashboard numbers', () => {
  it('match what actually happened', async () => {
    const a = await signup();
    const c1 = await addContractor(a), c2 = await addContractor(a), c3 = await addContractor(a);
    // Job A: sent to 3, c1 accepts, c2 declines → filled, later completed
    const A = await createJob(a); await publish(a, A);
    await respondAs(await linkToken(A, c2.id), 'decline');
    await respondAs(await linkToken(A, c1.id), 'accept');
    await a.client.post(`/api/jobs/${A}/status`, { status: 'completed' });
    // Job B: sent to 3, nobody answers → still open
    const B = await createJob(a); await publish(a, B);
    // Job C: sent, c3 accepts, then the team cancels it
    const C = await createJob(a); await publish(a, C);
    await respondAs(await linkToken(C, c3.id), 'accept');
    await a.client.post(`/api/jobs/${C}/cancel`, { reason: 'test' });
    // Job D: a draft, never sent
    await createJob(a);

    const an = (await a.client.get('/api/insights/analytics')).data;
    expect(an.jobs).toMatchObject({ created: 4, published: 3, completed: 1, canceled: 1, still_open: 1, expired: 0 });
    expect(an.jobs.filled).toBe(1);                              // A only: C was filled but then canceled and released
    expect(an.jobs.fill_rate).toBeCloseTo(1 / 3);
    expect(an.jobs.unfilled_rate).toBeCloseTo(1 / 3);
    expect(an.jobs.cancellation_rate).toBeCloseTo(1 / 3);
    expect(an.jobs.avg_first_response_ms).toBeGreaterThanOrEqual(0);

    const row = (id: string) => an.contractors.find((r: any) => r.id === id);
    expect(row(c1.id)).toMatchObject({ received: 3, accepted: 1, declined: 0, responded: 1, completed: 1 });
    expect(row(c2.id)).toMatchObject({ received: 3, accepted: 0, declined: 1, responded: 1 });
    expect(row(c2.id).response_rate).toBeCloseTo(1 / 3);

    // 3 opt-in confirmations + 9 job texts + 2 assignment confirmations + 1 cancellation notice, all delivered by the mock adapter
    expect(an.messages).toMatchObject({ sent: 15, delivered: 15, failed: 0, opt_outs: 0 });
    expect(an.messages.est_cost_micros).toBe(an.messages.segments * 11000);
    expect(an.messages_by_member.reduce((n: number, r: any) => n + r.messages, 0)).toBe(15);
    expect(Object.keys(an.definitions)).toEqual(expect.arrayContaining(['fill_rate', 'response_rate', 'est_cost', 'actual_cost']));

    const dash = (await a.client.get('/api/insights/dashboard')).data.metrics;
    expect(dash).toMatchObject({ open_jobs: 1, assigned_jobs: 0, completed_30d: 1, awaiting_responses: 1, active_contractors: 3, total_contractors: 3, total_jobs: 4 });
    expect(dash.acceptance_rate).toBeCloseTo(1 / 2);            // c1 accepted, c2 declined; c3's acceptance was released by the cancel

    // filters narrow job numbers
    const none = (await a.client.get('/api/insights/analytics?from=2020-01-01&to=2020-01-31')).data;
    expect(none.jobs).toMatchObject({ created: 0, published: 0 });
    expect(none.jobs.fill_rate).toBeNull();
  });
});
