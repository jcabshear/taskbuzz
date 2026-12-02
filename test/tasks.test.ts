import { describe, expect, it } from 'vitest';
import { addContractor, createJob, db, env, futureDate, linkToken, messagesFor, mockSms, one, publish, respondAs, signup } from './helpers';
import { expireJobs, runCron, runDueTasks } from '../src/worker/services/tasks';
import { afterQuietHours, zonedToUtc } from '../src/worker/lib/util';
import { smsSegments } from '../src/shared/constants';

const tasks = async (jobId: string, kind?: string) =>
  (await db.prepare(`SELECT * FROM scheduled_tasks WHERE job_id = ? ${kind ? 'AND kind = ?' : ''} ORDER BY run_at`).bind(...(kind ? [jobId, kind] : [jobId])).all<any>()).results;
const fire = async (jobId: string, kind: string) => {
  await db.prepare(`UPDATE scheduled_tasks SET run_at = 1 WHERE job_id = ? AND kind = ? AND status = 'pending'`).bind(jobId, kind).run();
  return runDueTasks(env, null);
};

async function assigned(job: Record<string, unknown> = {}) {
  const a = await signup();
  const c = await addContractor(a);
  const jobId = await createJob(a, job);
  await publish(a, jobId);
  const token = await linkToken(jobId, c.id);
  await respondAs(token, 'accept');
  return { a, c, jobId, token };
}

describe('scheduled reminders', () => {
  it('schedules upcoming-job reminders at the configured lead times when a contractor is assigned', async () => {
    const { jobId, c } = await assigned();
    const rem = await tasks(jobId, 'job_reminder');
    expect(rem.length).toBe(2);
    const at = (await one('SELECT scheduled_at FROM jobs WHERE id = ?', jobId)).scheduled_at;
    expect(rem.map((r) => at - r.run_at)).toEqual([1440 * 60_000, 120 * 60_000]);
    expect(rem.every((r) => r.contractor_id === c.id && r.status === 'pending')).toBe(true);
  });

  it('fires a reminder exactly once, even when the cron overlaps or re-runs', async () => {
    const { jobId, c } = await assigned();
    await db.prepare(`UPDATE scheduled_tasks SET run_at = 1 WHERE job_id = ? AND kind = 'job_reminder'`).bind(jobId).run();
    mockSms.sent.length = 0;
    await Promise.all([runDueTasks(env, null), runDueTasks(env, null), runDueTasks(env, null)]);
    await runDueTasks(env, null);
    const sms = await messagesFor(`job_id = ? AND kind = 'reminder'`, jobId);
    expect(sms.length).toBe(2);                                   // one per lead time, never duplicated
    expect(mockSms.sent.filter((s) => s.to === c.phone && s.body.includes('Reminder')).length).toBe(2);
    expect((await tasks(jobId, 'job_reminder')).every((t) => t.status === 'done')).toBe(true);
  });

  it('re-running a task that already produced its message cannot send a second one', async () => {
    const { jobId } = await assigned();
    await fire(jobId, 'job_reminder');
    await db.prepare(`UPDATE scheduled_tasks SET status = 'pending', run_at = 1 WHERE job_id = ? AND kind = 'job_reminder'`).bind(jobId).run();
    await runDueTasks(env, null);
    expect((await messagesFor(`job_id = ? AND kind = 'reminder'`, jobId)).length).toBe(2);
  });

  it('cancels reminders when the job is canceled', async () => {
    const { a, jobId } = await assigned();
    await a.client.post(`/api/jobs/${jobId}/cancel`, {});
    expect((await tasks(jobId)).every((t) => t.status === 'canceled' || t.status === 'done')).toBe(true);
    await db.prepare('UPDATE scheduled_tasks SET run_at = 1 WHERE job_id = ?').bind(jobId).run();
    await runDueTasks(env, null);
    expect(await messagesFor(`job_id = ? AND kind = 'reminder'`, jobId)).toEqual([]);
  });

  it('cancels reminders when the contractor withdraws or is removed', async () => {
    const { jobId, token } = await assigned();
    await respondAs(token, 'withdraw');
    expect((await tasks(jobId, 'job_reminder')).every((t) => t.status === 'canceled')).toBe(true);
  });

  it('reschedules reminders when the job time changes', async () => {
    const { a, jobId } = await assigned();
    const before = (await tasks(jobId, 'job_reminder')).map((t) => t.run_at);
    await a.client.patch(`/api/jobs/${jobId}`, { scheduled_date: futureDate(12), scheduled_time: '08:00' });
    const all = await tasks(jobId, 'job_reminder');
    const pending = all.filter((t) => t.status === 'pending');
    expect(all.filter((t) => t.status === 'canceled').map((t) => t.run_at)).toEqual(before);
    expect(pending.length).toBe(2);
    const at = (await one('SELECT scheduled_at FROM jobs WHERE id = ?', jobId)).scheduled_at;
    expect(pending.map((t) => at - t.run_at)).toEqual([1440 * 60_000, 120 * 60_000]);
  });

  it('uses the organization’s own reminder settings', async () => {
    const a = await signup();
    expect((await a.client.patch('/api/org', { settings: { reminders: { job_upcoming_minutes: [60], unfilled_alert_minutes: 0 } } })).status).toBe(200);
    const c = await addContractor(a);
    const jobId = await createJob(a);
    await publish(a, jobId);
    expect(await tasks(jobId, 'unfilled_alert')).toEqual([]);
    await respondAs(await linkToken(jobId, c.id), 'accept');
    const rem = await tasks(jobId, 'job_reminder');
    expect(rem.length).toBe(1);
  });

  it('alerts the team about an unfilled job once, and not at all once it is filled', async () => {
    const a = await signup();
    const c = await addContractor(a);
    const open = await createJob(a), filled = await createJob(a);
    await publish(a, open); await publish(a, filled);
    await respondAs(await linkToken(filled, c.id), 'accept');
    expect((await tasks(filled, 'unfilled_alert'))[0].status).toBe('canceled');
    await fire(open, 'unfilled_alert');
    await fire(open, 'unfilled_alert');
    expect(await one(`SELECT COUNT(*) AS n FROM dev_emails WHERE to_email = ? AND subject LIKE 'Still unfilled%'`, a.email)).toEqual({ n: 1 });
    expect(await messagesFor(`job_id = ? AND kind = 'reminder'`, open)).toEqual([]);     // re-texting contractors is opt-in
  });

  it('manual "send reminder" reaches only contractors who have not responded, at most once an hour', async () => {
    const a = await signup();
    const c1 = await addContractor(a), c2 = await addContractor(a);
    const jobId = await createJob(a);
    await publish(a, jobId);
    await respondAs(await linkToken(jobId, c1.id), 'decline');
    expect((await a.client.post(`/api/jobs/${jobId}/remind`)).data.reminded).toBe(1);
    await a.client.post(`/api/jobs/${jobId}/remind`);
    const r = await messagesFor(`job_id = ? AND kind = 'reminder'`, jobId);
    expect(r.map((m) => m.contractor_id)).toEqual([c2.id]);
  });

  it('nudges a contractor who has not reconfirmed changed details', async () => {
    const { a, jobId } = await assigned();
    await a.client.patch(`/api/jobs/${jobId}`, { scheduled_time: '16:00' });
    expect((await tasks(jobId, 'reconfirm_nudge')).length).toBe(1);
    await fire(jobId, 'reconfirm_nudge');
    expect((await messagesFor(`job_id = ? AND kind = 'reminder'`, jobId)).some((m) => m.body.includes('confirm the updated details'))).toBe(true);
  });

  it('priority distribution: preferred contractors first, the wider group only if still unfilled', async () => {
    const a = await signup();
    const pref = await addContractor(a), wide1 = await addContractor(a), wide2 = await addContractor(a);
    const mk = async () => {
      const id = await createJob(a, { priority: { delay_minutes: 30, spec: { type: 'all' } } });
      await publish(a, id, { type: 'contractors', contractor_ids: [pref.id] });
      return id;
    };
    const unfilled = await mk(), filled = await mk();
    expect((await messagesFor(`job_id = ? AND kind = 'job_notification'`, unfilled)).map((m) => m.contractor_id)).toEqual([pref.id]);
    await respondAs(await linkToken(filled, pref.id), 'accept');
    await fire(unfilled, 'priority_wave');
    await fire(filled, 'priority_wave');
    expect((await messagesFor(`job_id = ? AND kind = 'job_notification'`, unfilled)).map((m) => m.contractor_id).sort()).toEqual([pref.id, wide1.id, wide2.id].sort());
    expect((await messagesFor(`job_id = ? AND kind = 'job_notification'`, filled)).map((m) => m.contractor_id)).toEqual([pref.id]);
  });
});

describe('expiry and the cron entry point', () => {
  it('expires open jobs past their response deadline and stops their links', async () => {
    const a = await signup();
    const c = await addContractor(a);
    const jobId = await createJob(a);
    await publish(a, jobId);
    await db.prepare('UPDATE jobs SET response_deadline_at = ? WHERE id = ?').bind(Date.now() - 1000, jobId).run();
    await expireJobs(env);
    expect((await one('SELECT status FROM jobs WHERE id = ?', jobId)).status).toBe('expired');
    expect((await respondAs(await linkToken(jobId, c.id), 'accept')).status).toBe(409);
    expect((await a.client.get('/api/jobs?status=attention')).data.items.map((j: any) => j.id)).toContain(jobId);
  });

  it('runs every step of the cron tick without throwing', async () => {
    const out = await runCron(env, null);
    expect(out).toMatchObject({ tasks: expect.any(Number), expire: expect.any(Number), outbox: expect.any(Number) });
    expect(Object.values(out)).not.toContain('error');
  });
});

describe('time and SMS helpers', () => {
  const q = { enabled: true, start: '21:00', end: '08:00' };
  it('defers into the next morning in the organization’s time zone, across midnight and DST', () => {
    const tz = 'America/Denver';
    const lateEvening = zonedToUtc('2027-01-10', '22:30', tz);
    expect(afterQuietHours(lateEvening, tz, q)).toBe(zonedToUtc('2027-01-11', '08:00', tz));
    const earlyMorning = zonedToUtc('2027-01-11', '06:15', tz);
    expect(afterQuietHours(earlyMorning, tz, q)).toBe(zonedToUtc('2027-01-11', '08:00', tz));
    const midday = zonedToUtc('2027-01-11', '12:00', tz);
    expect(afterQuietHours(midday, tz, q)).toBe(midday);
    expect(afterQuietHours(lateEvening, tz, { ...q, enabled: false })).toBe(lateEvening);
    // spring-forward night (2027-03-14 in the US)
    expect(afterQuietHours(zonedToUtc('2027-03-13', '23:00', tz), tz, q)).toBe(zonedToUtc('2027-03-14', '08:00', tz));
    // the same instant is not quiet in a zone where it is afternoon
    expect(afterQuietHours(lateEvening, 'Asia/Tokyo', q)).toBe(lateEvening);
  });
  it('counts SMS segments for GSM-7 and Unicode', () => {
    expect(smsSegments('a'.repeat(160))).toMatchObject({ segments: 1, encoding: 'GSM-7' });
    expect(smsSegments('a'.repeat(161)).segments).toBe(2);
    expect(smsSegments('a'.repeat(307)).segments).toBe(3);
    expect(smsSegments('Job at 9 — bring keys')).toMatchObject({ encoding: 'UCS-2', segments: 1 });
    expect(smsSegments('é'.repeat(71) + '😀').segments).toBe(2);
    expect(smsSegments('[x]').length).toBe(5);
  });
});
