import type { Env } from '../env';
import { hmac, timingSafeEqual } from '../lib/util';

export type SendResult =
  | { outcome: 'accepted'; sid: string; from?: string; simulatedDelivery?: boolean }
  /** The provider definitively rejected the message and it will never succeed (invalid number, opted out, …). */
  | { outcome: 'permanent_failure'; code: string; message: string }
  /** The provider definitively did NOT create the message (rate limit / 5xx response body received). Safe to retry. */
  | { outcome: 'transient_failure'; code: string; message: string }
  /** No definitive answer (timeout / connection dropped). The message MAY have been created. Never blind-retry. */
  | { outcome: 'ambiguous'; message: string };

export interface SmsProvider {
  name: string;
  send(input: { to: string; body: string; messagingServiceSid?: string | null; from?: string | null; statusCallback: string }): Promise<SendResult>;
  /** Look for an already-created message (used to reconcile ambiguous sends). */
  findSent(input: { to: string; body: string; sinceMs: number }): Promise<{ sid: string; status: string } | null>;
  fetchPrice(sid: string): Promise<number | null>; // micros USD, null when not yet available
}

// Twilio error codes that must never be retried.
const PERMANENT = new Set(['21211', '21214', '21217', '21219', '21401', '21407', '21408', '21421', '21604', '21606', '21610', '21611', '21612', '21614', '21617', '30003', '30004', '30005', '30006', '30007']);
export const OPTED_OUT_CODES = new Set(['21610']);
export const INVALID_NUMBER_CODES = new Set(['21211', '21214', '21217', '21614', '30005', '30006']);

export class TwilioProvider implements SmsProvider {
  name = 'twilio';
  constructor(private env: Env) {}
  private get auth() { return 'Basic ' + btoa(`${this.env.TWILIO_ACCOUNT_SID}:${this.env.TWILIO_AUTH_TOKEN}`); }
  private url(path: string) { return `https://api.twilio.com/2010-04-01/Accounts/${this.env.TWILIO_ACCOUNT_SID}${path}`; }

  async send(input: { to: string; body: string; messagingServiceSid?: string | null; from?: string | null; statusCallback: string }): Promise<SendResult> {
    const form = new URLSearchParams({ To: input.to, Body: input.body, StatusCallback: input.statusCallback });
    const svc = input.messagingServiceSid || this.env.TWILIO_MESSAGING_SERVICE_SID;
    const from = input.from || this.env.TWILIO_FROM_NUMBER;
    if (svc) form.set('MessagingServiceSid', svc);
    else if (from) form.set('From', from);
    else return { outcome: 'permanent_failure', code: 'config', message: 'No Twilio messaging service or from-number configured' };

    let res: Response;
    try {
      res = await fetch(this.url('/Messages.json'), { method: 'POST', headers: { authorization: this.auth, 'content-type': 'application/x-www-form-urlencoded' }, body: form, signal: AbortSignal.timeout(10_000) });
    } catch (err) {
      return { outcome: 'ambiguous', message: err instanceof Error ? err.message : 'network error' };
    }
    let data: { sid?: string; from?: string; code?: number; message?: string } = {};
    try { data = await res.json(); } catch {
      // A success status whose body we could not read is still ambiguous.
      return res.ok || res.status >= 500 ? { outcome: 'ambiguous', message: `unreadable response (${res.status})` } : { outcome: 'permanent_failure', code: String(res.status), message: 'unreadable error response' };
    }
    if (res.ok && data.sid) return { outcome: 'accepted', sid: data.sid, from: data.from ?? undefined };
    const code = String(data.code ?? res.status);
    if (res.status === 429 || res.status >= 500) return { outcome: 'transient_failure', code, message: data.message ?? 'provider error' };
    if (PERMANENT.has(code) || (res.status >= 400 && res.status < 500)) return { outcome: 'permanent_failure', code, message: data.message ?? 'rejected' };
    return { outcome: 'ambiguous', message: `unexpected response ${res.status}` };
  }

  async findSent(input: { to: string; body: string; sinceMs: number }) {
    const day = new Date(input.sinceMs).toISOString().slice(0, 10);
    const res = await fetch(this.url(`/Messages.json?To=${encodeURIComponent(input.to)}&DateSent%3E=${day}&PageSize=50`), { headers: { authorization: this.auth }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Twilio list failed: ${res.status}`);
    const data = (await res.json()) as { messages: { sid: string; body: string; status: string; date_created: string; direction: string }[] };
    const hit = data.messages.find((m) => m.direction.startsWith('outbound') && m.body === input.body && Date.parse(m.date_created) >= input.sinceMs - 60_000);
    return hit ? { sid: hit.sid, status: hit.status } : null;
  }

  async fetchPrice(sid: string) {
    const res = await fetch(this.url(`/Messages/${sid}.json`), { headers: { authorization: this.auth }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { price: string | null };
    return data.price == null ? null : Math.round(Math.abs(Number(data.price)) * 1_000_000);
  }
}

/**
 * Development adapter. Nothing leaves the Worker: messages are recorded, given a fake SID and marked
 * delivered, and can be read at /dev/sms so the whole contractor flow can be exercised for free.
 * Tests can script failures through `mockSms.behavior`.
 */
export const mockSms: {
  behavior: ((input: { to: string; body: string }) => SendResult | undefined) | null;
  sent: { to: string; body: string; sid: string }[];
  remote: Map<string, { sid: string; status: string; body: string; to: string }>; // what "the provider" really has
} = { behavior: null, sent: [], remote: new Map() };

export class MockProvider implements SmsProvider {
  name = 'mock';
  async send(input: { to: string; body: string }): Promise<SendResult> {
    const scripted = mockSms.behavior?.(input);
    if (scripted) return scripted;
    const sid = 'SMmock' + crypto.randomUUID().replace(/-/g, '');
    mockSms.sent.push({ to: input.to, body: input.body, sid });
    if (mockSms.sent.length > 500) mockSms.sent.shift();
    mockSms.remote.set(sid, { sid, status: 'delivered', body: input.body, to: input.to });
    return { outcome: 'accepted', sid, from: '+15005550006', simulatedDelivery: true };
  }
  async findSent(input: { to: string; body: string }) {
    for (const m of mockSms.remote.values()) if (m.to === input.to && m.body === input.body) return { sid: m.sid, status: m.status };
    return null;
  }
  async fetchPrice() { return null; }
}

export function getProvider(env: Env): SmsProvider {
  if (env.SMS_PROVIDER === 'twilio') {
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) throw new Error('SMS_PROVIDER=twilio but Twilio credentials are not configured');
    return new TwilioProvider(env);
  }
  return new MockProvider();
}

/**
 * Validates X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + sorted(key+value))).
 * https://www.twilio.com/docs/usage/webhooks/webhooks-security
 */
export async function validTwilioSignature(authToken: string, signature: string | undefined | null, url: string, params: Record<string, string>): Promise<boolean> {
  if (!signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const mac = await hmac(authToken, data, 'SHA-1');
  let s = '';
  for (const b of mac) s += String.fromCharCode(b);
  return timingSafeEqual(btoa(s), signature);
}
export async function twilioSignature(authToken: string, url: string, params: Record<string, string>): Promise<string> {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const mac = await hmac(authToken, data, 'SHA-1');
  let s = '';
  for (const b of mac) s += String.fromCharCode(b);
  return btoa(s);
}
