import { createExecutionContext, waitOnExecutionContext, createMessageBatch, getQueueResult } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import worker from '../src/worker/index';
import { processMessage, reconcileAmbiguous, sweepOutbox } from '../src/worker/services/outbox';
import { addContractor, createJob, db, env, messagesFor, mockSms, one, publish, signup, twilioWebhook, uniq } from './helpers';

async function sentMessage() {
  const a = await signup();
  const c = await addContractor(a);
  const jobId = await createJob(a);
  await publish(a, jobId);
  const [m] = await messagesFor('job_id = ?', jobId);
  // Pretend the provider only said "accepted" so far.
  await db.prepare(`UPDATE messages SET status = 'sent', delivered_at = NULL WHERE id = ?`).bind(m.id).run();
  return { a, c, jobId, id: m.id as string, sid: m.provider_sid as string };
}
const status = (sid: string, s: string, extra: Record<string, string> = {}) => twilioWebhook('/webhooks/twilio/status', { MessageSid: sid, MessageStatus: s, To: '+19705550100', ...extra });
const msg = (id: string) => one('SELECT status, error_code, delivered_at, attempts, provider_sid, status_detail FROM messages WHERE id = ?', id);

describe('delivery status callbacks', () => {
  it('rejects unsigned and wrongly signed webhooks before touching anything', async () => {
    const { id, sid } = await sentMessage();
    expect((await twilioWebhook('/webhooks/twilio/status', { MessageSid: sid, MessageStatus: 'delivered' }, { signature: 'AAAA' })).status).toBe(403);
    expect((await twilioWebhook('/webhooks/twilio/status', { MessageSid: sid, MessageStatus: 'delivered' }, { token: 'someone-elses-token' })).status).toBe(403);
    expect((await twilioWebhook('/webhooks/twilio/inbound', { MessageSid: uniq('SM'), From: '+19705550101', Body: 'STOP' }, { signature: '' })).status).toBe(403);
    expect((await msg(id)).status).toBe('sent');
  });

  it('a signature for one payload does not validate a tampered payload', async () => {
    const { id, sid } = await sentMessage();
    const { twilioSignature } = await import('../src/worker/services/sms-provider');
    const sig = await twilioSignature('test-twilio-token', 'https://test.taskbuzz.app/webhooks/twilio/status', { MessageSid: sid, MessageStatus: 'sent' });
    expect((await twilioWebhook('/webhooks/twilio/status', { MessageSid: sid, MessageStatus: 'failed' }, { signature: sig })).status).toBe(403);
    expect((await msg(id)).status).toBe('sent');
  });

  it('applies delivered / failed and records the error code', async () => {
    const one_ = await sentMessage();
    expect((await status(one_.sid, 'delivered')).status).toBe(204);
    expect(await msg(one_.id)).toMatchObject({ status: 'delivered' });
    expect((await msg(one_.id)).delivered_at).toBeGreaterThan(0);
    const two = await sentMessage();
    await status(two.sid, 'undelivered', { ErrorCode: '30003' });
    expect(await msg(two.id)).toMatchObject({ status: 'undelivered', error_code: '30003' });
    // delivery failures are visible to the business
    const list = await two.a.client.get('/api/messages?status=problem');
    expect(list.data.items.map((m: any) => m.id)).toContain(two.id);
  });

  it('handles out-of-order callbacks: a late "sent" never overwrites "delivered"', async () => {
    const { id, sid } = await sentMessage();
    await status(sid, 'delivered');
    await status(sid, 'sent');
    await status(sid, 'queued');
    expect((await msg(id)).status).toBe('delivered');
  });

  it('processes a duplicated webhook once', async () => {
    const { id, sid } = await sentMessage();
    await status(sid, 'delivered');
    const first = (await msg(id)).delivered_at;
    await new Promise((r) => setTimeout(r, 5));
    for (let i = 0; i < 3; i++) expect((await status(sid, 'delivered')).status).toBe(204);
    expect((await msg(id)).delivered_at).toBe(first);
    expect(await one('SELECT COUNT(*) AS n FROM webhook_events WHERE id = ?', `twilio:status:${sid}:delivered`)).toEqual({ n: 1 });
  });

  it('keeps a callback that arrives before the SID is stored and applies it afterwards', async () => {
    const a = await signup();
    const c = await addContractor(a);
    const jobId = await createJob(a);
    const sid = `SMearly${uniq('')}`;
    await status(sid, 'delivered');                    // provider is faster than our own write
    expect(await one('SELECT COUNT(*) AS n FROM pending_callbacks WHERE sid = ?', sid)).toEqual({ n: 1 });
    mockSms.behavior = () => ({ outcome: 'accepted', sid });
    try { await publish(a, jobId); } finally { mockSms.behavior = null; }
    const [m] = await messagesFor('job_id = ?', jobId);
    expect(m).toMatchObject({ provider_sid: sid, status: 'delivered' });
    expect(await one('SELECT COUNT(*) AS n FROM pending_callbacks WHERE sid = ?', sid)).toEqual({ n: 0 });
    void c;
  });
});

describe('incoming SMS, STOP and HELP', () => {
  const inbound = (from: string, body: string, extra: Record<string, string> = {}) =>
    twilioWebhook('/webhooks/twilio/inbound', { MessageSid: `SMin${uniq('')}`, From: from, To: '+19705550000', Body: body, ...extra });

  it('records a reply in the contractor conversation without guessing a job, and emails the team', async () => {
    const { a, c } = await sentMessage();
    const res = await inbound(c.phone, 'Running 10 minutes late');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<Response></Response>');
    const thread = (await a.client.get(`/api/messages/thread/${c.id}`)).data;
    const last = thread.messages.at(-1);
    expect(last).toMatchObject({ direction: 'inbound', kind: 'inbound', body: 'Running 10 minutes late', status: 'received', job_id: null });
    expect((await a.client.get('/api/messages/conversations')).data[0]).toMatchObject({ contractor_id: c.id, unanswered: 1 });
    expect(await one(`SELECT COUNT(*) AS n FROM dev_emails WHERE to_email = ? AND subject LIKE 'New text from%'`, a.email)).toEqual({ n: 1 });
  });

  it('is idempotent on the provider message id', async () => {
    const { a, c } = await sentMessage();
    const params = { MessageSid: `SMdup${uniq('')}`, From: c.phone, To: '+19705550000', Body: 'Got it' };
    await twilioWebhook('/webhooks/twilio/inbound', params);
    await twilioWebhook('/webhooks/twilio/inbound', params);
    expect((await a.client.get(`/api/messages?contractor=${c.id}&direction=inbound`)).data.total).toBe(1);
  });

  it('STOP opts the number out, blocks all future sends, and shows up in history', async () => {
    const { a, c } = await sentMessage();
    await inbound(c.phone, ' stop ');
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', c.id)).sms_consent).toBe('revoked');
    expect((await one('SELECT source, status FROM sms_consents WHERE contractor_id = ? ORDER BY created_at DESC, rowid DESC', c.id))).toEqual({ source: 'sms_stop', status: 'revoked' });
    expect((await a.client.get(`/api/contractors/${c.id}`)).data.status).toBe('opted_out');
    expect((await a.client.get(`/api/messages?contractor=${c.id}&kind=opt_out&direction=inbound`)).data.total).toBe(1);
    // the automatic reply is on record too
    expect((await a.client.get(`/api/messages?contractor=${c.id}&kind=opt_out&direction=outbound`)).data.total).toBe(1);

    const jobId = await createJob(a);
    const prev = (await a.client.post(`/api/jobs/${jobId}/preview`, { spec: { type: 'all' } })).data;
    expect(prev.eligible).toEqual([]);
    expect(prev.excluded[0].reason).toBe('opted_out');
    expect((await a.client.post(`/api/messages/thread/${c.id}`, { body: 'Are you free?' })).status).toBe(409);
    // staff cannot override a STOP
    const override = await a.client.post(`/api/contractors/${c.id}/consent`, { status: 'granted', attestation: 'They told me on the phone it is fine', consent_date: new Date().toISOString().slice(0, 10) });
    expect(override.status).toBe(409);
    expect(override.data.error.code).toBe('opted_out');
  });

  it('recognises the standard keywords and Twilio’s OptOutType', async () => {
    for (const word of ['STOPALL', 'Unsubscribe', 'cancel', 'END', 'quit']) {
      const { c } = await sentMessage();
      await inbound(c.phone, word);
      expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', c.id)).sms_consent, word).toBe('revoked');
    }
    const { c } = await sentMessage();
    await inbound(c.phone, 'por favor no más', { OptOutType: 'STOP' });
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', c.id)).sms_consent).toBe('revoked');
    // ordinary sentences containing the word are not opt-outs
    const other = await sentMessage();
    await inbound(other.c.phone, 'I will stop by at noon');
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', other.c.phone ? other.c.id : '')).sms_consent).toBe('granted');
  });

  it('a STOP on the shared sender applies to every organization using it — and to no other number', async () => {
    const a = await signup(), b = await signup();
    const ca = await addContractor(a), cb = await addContractor(b, { phone: ca.phone }), bystander = await addContractor(b);
    await inbound(ca.phone, 'STOP');
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', ca.id)).sms_consent).toBe('revoked');
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', cb.id)).sms_consent).toBe('revoked');
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', bystander.id)).sms_consent).toBe('granted');
    // each organization sees only its own contractor's opt-out
    expect((await b.client.get('/api/messages?kind=opt_out&direction=inbound')).data.items.map((m: any) => m.contractor_id)).toEqual([cb.id]);
  });

  it('an organization with a dedicated sender is not affected by a STOP sent to the shared one', async () => {
    const a = await signup(), b = await signup();
    await db.prepare(`UPDATE organizations SET messaging_service_sid = 'MG0123456789abcdef0123456789abcdef' WHERE id = ?`).bind(b.orgId).run();
    const ca = await addContractor(a), cb = await addContractor(b, { phone: ca.phone });
    await inbound(ca.phone, 'STOP');
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', ca.id)).sms_consent).toBe('revoked');
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', cb.id)).sms_consent).toBe('granted');
    await inbound(cb.phone, 'STOP', { MessagingServiceSid: 'MG0123456789abcdef0123456789abcdef' });
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', cb.id)).sms_consent).toBe('revoked');
  });

  it('START restores consent only where STOP removed it', async () => {
    const a = await signup();
    const stopped = await addContractor(a), never = await addContractor(a, { consent: false, phone: undefined });
    await inbound(stopped.phone, 'STOP');
    await inbound(stopped.phone, 'START');
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', stopped.id)).sms_consent).toBe('granted');
    expect(await one('SELECT COUNT(*) AS n FROM sms_suppressions WHERE phone = ?', stopped.phone)).toEqual({ n: 0 });
    await inbound(never.phone, 'START');
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', never.id)).sms_consent).toBe('none');   // START is not consent to a program they never joined
  });

  it('HELP is logged and answered when the provider is not configured to answer for us', async () => {
    const { a, c } = await sentMessage();
    const res = await inbound(c.phone, 'HELP');
    expect(await res.text()).toContain('<Response></Response>');     // Twilio Advanced Opt-Out answers by default
    expect((await a.client.get(`/api/messages?contractor=${c.id}&kind=help&direction=inbound`)).data.total).toBe(1);
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', c.id)).sms_consent).toBe('granted');
    const { handleInbound } = await import('../src/worker/services/inbound');
    const own = await handleInbound({ ...env, TWILIO_HANDLES_OPT_OUT: 'false' }, null, { from: c.phone, to: '+19705550000', body: 'help', sid: `SM${uniq('')}` });
    expect(own.reply).toMatch(/STOP/);
    expect(own.reply).toMatch(/Msg&data rates may apply/);
  });

  it('a reply from an unknown number is stored unrouted and exposed to no organization', async () => {
    const a = await signup();
    const body = `who is this ${uniq('')}`;
    await inbound('+19705559999', body);
    expect(await one('SELECT org_id, contractor_id FROM messages WHERE body = ?', body)).toEqual({ org_id: null, contractor_id: null });
    expect(JSON.stringify((await a.client.get('/api/messages')).data)).not.toContain(body);
  });
});

describe('one-to-one messages', () => {
  it('sends an operational text to a consenting contractor and refuses everything else', async () => {
    const a = await signup();
    const ok = await addContractor(a), noConsent = await addContractor(a, { consent: false });
    mockSms.sent.length = 0;
    const res = await a.client.post(`/api/messages/thread/${ok.id}`, { body: 'Key is under the mat.' });
    expect(res.status).toBe(201);
    const sms = mockSms.sent.find((s) => s.to === ok.phone)!;
    expect(sms.body).toBe(`TaskBuzz: ${a.orgName}: Key is under the mat.`);
    expect((await a.client.post(`/api/messages/thread/${noConsent.id}`, { body: 'Hello' })).status).toBe(409);
    expect((await a.client.post(`/api/messages/thread/${ok.id}`, { body: 'Deals at https://spam.example' })).status).toBe(400);
    expect((await a.client.post(`/api/messages/thread/${ok.id}`, { body: '' })).status).toBe(400);
    // there is no bulk free-text endpoint at all
    expect((await a.client.post('/api/messages', { body: 'Blast', contractor_ids: [ok.id] })).status).toBe(404);
  });
});

describe('failed message recovery', () => {
  async function queued() {
    const a = await signup();
    const c = await addContractor(a);
    const jobId = await createJob(a);
    return { a, c, jobId };
  }

  it('never retries a permanent failure, and treats a carrier "unsubscribed" error as an opt-out', async () => {
    const { a, c, jobId } = await queued();
    let calls = 0;
    mockSms.behavior = () => { calls++; return { outcome: 'permanent_failure', code: '21610', message: 'Attempt to send to unsubscribed recipient' }; };
    try {
      await publish(a, jobId);
      await sweepOutbox(env, null);
      await sweepOutbox(env, null);
    } finally { mockSms.behavior = null; }
    expect(calls).toBe(1);
    const [m] = await messagesFor('job_id = ?', jobId);
    expect(m).toMatchObject({ status: 'failed', error_code: '21610', attempts: 1 });
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', c.id)).sms_consent).toBe('revoked');
    expect(await one('SELECT COUNT(*) AS n FROM sms_suppressions WHERE phone = ?', c.phone)).toEqual({ n: 1 });
  });

  it('retries a transient failure with backoff and then succeeds, exactly once', async () => {
    const { a, c, jobId } = await queued();
    let calls = 0;
    mockSms.behavior = () => (++calls === 1 ? { outcome: 'transient_failure', code: '429', message: 'Too many requests' } : undefined);
    try {
      mockSms.sent.length = 0;
      await publish(a, jobId);
      let [m] = await messagesFor('job_id = ?', jobId);
      expect(m.status).toBe('queued');
      expect(m.send_after).toBeGreaterThan(Date.now());                 // backoff, not an immediate retry
      expect(await processMessage(env, m.id)).toBe('not_claimed');     // too early
      await db.prepare('UPDATE messages SET send_after = 1 WHERE id = ?').bind(m.id).run();
      await sweepOutbox(env, null);
      [m] = await messagesFor('job_id = ?', jobId);
      expect(m).toMatchObject({ status: 'delivered', attempts: 2 });
      await sweepOutbox(env, null);
    } finally { mockSms.behavior = null; }
    expect(calls).toBe(2);
    expect(mockSms.sent.filter((s) => s.to === c.phone).length).toBe(1);
  });

  it('gives up after bounded retries', async () => {
    const { a, jobId } = await queued();
    mockSms.behavior = () => ({ outcome: 'transient_failure', code: '503', message: 'Service unavailable' });
    try {
      await publish(a, jobId);
      for (let i = 0; i < 6; i++) {
        await db.prepare(`UPDATE messages SET send_after = 1 WHERE job_id = ? AND status = 'queued'`).bind(jobId).run();
        await sweepOutbox(env, null);
      }
    } finally { mockSms.behavior = null; }
    const [m] = await messagesFor('job_id = ?', jobId);
    expect(m.status).toBe('failed');
    expect(m.attempts).toBe(4);
  });

  it('AMBIGUOUS failure where the provider DID accept: reconciles to sent and does not send again', async () => {
    const { a, c, jobId } = await queued();
    let calls = 0;
    mockSms.behavior = (input) => {
      calls++;
      // The provider created the message, but our request "timed out" before we saw the response.
      mockSms.remote.set('SMghost1' + jobId, { sid: 'SMghost1' + jobId, status: 'delivered', body: input.body, to: input.to });
      return { outcome: 'ambiguous', message: 'timeout' };
    };
    try { await publish(a, jobId); } finally { mockSms.behavior = null; }
    let [m] = await messagesFor('job_id = ?', jobId);
    expect(m.status).toBe('ambiguous');
    await sweepOutbox(env, null);                                         // the sweep must not re-send it
    expect(calls).toBe(1);
    await db.prepare('UPDATE messages SET sending_started_at = ? WHERE id = ?').bind(Date.now() - 120_000, m.id).run();
    mockSms.sent.length = 0;
    await reconcileAmbiguous(env);
    [m] = await messagesFor('job_id = ?', jobId);
    expect(m).toMatchObject({ status: 'delivered', provider_sid: 'SMghost1' + jobId, attempts: 1 });
    expect(mockSms.sent.filter((s) => s.to === c.phone)).toEqual([]);
  });

  it('AMBIGUOUS failure where the provider did NOT accept: retried once it is proven safe', async () => {
    const { a, c, jobId } = await queued();
    let calls = 0;
    mockSms.behavior = () => (++calls === 1 ? { outcome: 'ambiguous', message: 'connection reset' } : undefined);
    try {
      await publish(a, jobId);
      const [m] = await messagesFor('job_id = ?', jobId);
      await db.prepare('UPDATE messages SET sending_started_at = ? WHERE id = ?').bind(Date.now() - 120_000, m.id).run();
      mockSms.sent.length = 0;
      await reconcileAmbiguous(env);
      expect((await messagesFor('job_id = ?', jobId))[0].status).toBe('queued');
      await sweepOutbox(env, null);
    } finally { mockSms.behavior = null; }
    expect((await messagesFor('job_id = ?', jobId))[0]).toMatchObject({ status: 'delivered', attempts: 2 });
    expect(mockSms.sent.filter((s) => s.to === c.phone).length).toBe(1);
  });

  it('a send interrupted mid-flight is treated as ambiguous, not blindly re-sent', async () => {
    const { a, jobId } = await queued();
    await db.prepare(`UPDATE organizations SET settings = json_set(settings, '$.quiet_hours', json('{"enabled":true,"start":"00:00","end":"23:59"}')) WHERE id = ?`).bind(a.orgId).run();
    await publish(a, jobId);
    const [m] = await messagesFor('job_id = ?', jobId);
    await db.prepare(`UPDATE messages SET status = 'sending', sending_started_at = ? WHERE id = ?`).bind(Date.now() - 600_000, m.id).run();
    mockSms.sent.length = 0;
    await sweepOutbox(env, null);
    expect((await messagesFor('job_id = ?', jobId))[0].status).toBe('ambiguous');
    expect(mockSms.sent.length).toBe(0);
  });

  it('the same queue message delivered twice sends one SMS (compare-and-set claim)', async () => {
    const { a, c, jobId } = await queued();
    await db.prepare(`UPDATE organizations SET settings = json_set(settings, '$.quiet_hours', json('{"enabled":true,"start":"00:00","end":"23:59"}')) WHERE id = ?`).bind(a.orgId).run();
    await publish(a, jobId);
    const [m] = await messagesFor('job_id = ?', jobId);
    await db.prepare('UPDATE messages SET send_after = 0 WHERE id = ?').bind(m.id).run();
    mockSms.sent.length = 0;
    const results = await Promise.all([processMessage(env, m.id), processMessage(env, m.id), processMessage(env, m.id)]);
    expect(results.filter((r) => r === 'sent').length).toBe(1);
    expect(results.filter((r) => r === 'not_claimed').length).toBe(2);
    expect(mockSms.sent.filter((s) => s.to === c.phone).length).toBe(1);

    // and through the real queue handler, with a redelivered batch
    const batch = () => createMessageBatch('taskbuzz-sms-local', [{ id: uniq('q'), timestamp: new Date(), attempts: 1, body: { messageId: m.id } }]);
    for (let i = 0; i < 2; i++) {
      const ctx = createExecutionContext();
      const b = batch();
      await worker.queue(b as any, env);
      const res = await getQueueResult(b as any, ctx);
      await waitOnExecutionContext(ctx);
      expect(res.explicitAcks.length).toBe(1);
    }
    expect(mockSms.sent.filter((s) => s.to === c.phone).length).toBe(1);
  });

  it('platform admins can retry a failed message, but never one the provider accepted, and consent still applies', async () => {
    const { Client } = await import('./helpers');
    const root = new Client();
    const email = `root+${uniq('')}@taskbuzz.test`;
    await root.post('/api/auth/signup', { name: 'Root', email, password: 'correct horse battery', org_name: 'HQ', accept_terms: true });
    await root.refresh();
    await db.prepare('UPDATE users SET is_platform_admin = 1 WHERE email = ?').bind(email).run();

    const { a, c, jobId } = await queued();
    mockSms.behavior = () => ({ outcome: 'permanent_failure', code: '30008', message: 'Unknown error' });
    try { await publish(a, jobId); } finally { mockSms.behavior = null; }
    const [m] = await messagesFor('job_id = ?', jobId);
    expect(m.status).toBe('failed');
    // contractor opts out before the admin retries → the retry is blocked by the normal send guard
    await a.client.post(`/api/contractors/${c.id}/consent`, { status: 'revoked' });
    expect((await root.post(`/api/admin/messages/${m.id}/retry`)).status).toBe(200);
    expect((await messagesFor('id = ?', m.id))[0]).toMatchObject({ status: 'skipped', status_detail: 'no_consent', provider_sid: null });
    // a delivered message cannot be re-sent
    const ok = await sentMessage();
    expect((await root.post(`/api/admin/messages/${ok.id}/retry`)).status).toBe(409);
  });
});
