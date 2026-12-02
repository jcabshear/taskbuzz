import { formatComp, STOP_FOOTER } from '../../shared/constants';
import type { Env, OrgRow } from '../env';
import { afterQuietHours, bad, conflict, csvList, deriveToken, formatPhone, formatWhen, newId, notFound, orgSettings, period, senderKey, sha256Hex } from '../lib/util';
import { activityStmt } from './activity';
import { costPerSegmentMicros, enqueue, estimateSegments, LINK_PLACEHOLDER, queueStmt, usageStmt, withCompliance } from './outbox';
import { scheduleTaskStmt } from './tasks';

export interface RecipientSpec {
  type: 'all' | 'categories' | 'contractors' | 'group';
  category_ids?: string[];
  contractor_ids?: string[];
  group_id?: string;
  service_area?: string;
  only_available?: boolean;
  /** Only contractors the business has marked as preferred. */
  preferred_only?: boolean;
}

export interface JobRow {
  id: string; org_id: string; title: string; reference: string; description: string; address_line: string; city: string; region: string; postal_code: string;
  access_instructions: string; special_instructions: string; required_specialties: string; internal_notes: string;
  schedule_type: string; scheduled_date: string | null; scheduled_time: string | null; scheduled_end_date: string | null; scheduled_at: number | null;
  duration_minutes: number | null; comp_type: string; comp_amount_cents: number | null; urgency: string; mode: string;
  positions_needed: number; filled_count: number; allow_backups: number; status: string; response_deadline_at: number | null;
  assigned_user_id: string | null; created_by: string | null; template_id: string | null; recipient_spec: string; priority_spec: string | null;
  details_version: number; published_at: number | null; first_response_at: number | null; filled_at: number | null; started_at: number | null;
  completed_at: number | null; canceled_at: number | null; cancel_reason: string | null; archived_at: number | null; created_at: number; updated_at: number;
}

export interface Candidate {
  id: string; first_name: string; last_name: string; company: string; phone: string | null;
  availability: string; sms_consent: string; is_active: number; service_areas: string; suppressed: number | null;
}
export type ExclusionReason = 'no_phone' | 'no_consent' | 'opted_out' | 'unavailable' | 'inactive' | 'already_invited';
export const EXCLUSION_LABELS: Record<ExclusionReason, string> = {
  no_phone: 'No mobile number', no_consent: 'Has not given SMS consent', opted_out: 'Opted out of texts',
  unavailable: 'Marked unavailable', inactive: 'Inactive', already_invited: 'Already invited',
};

/** Who would receive this job, and who is left out and why. Pure read; used by both preview and publish. */
export async function resolveRecipients(env: Env, org: OrgRow, spec: RecipientSpec, opts: { jobId?: string } = {}) {
  const where = ['c.org_id = ?1', 'c.archived_at IS NULL'];
  const binds: unknown[] = [org.id, senderKey(org)];
  const inList = (ids: string[]) => ids.map((id) => { binds.push(id); return `?${binds.length}`; }).join(',');
  if (spec.type === 'categories') {
    if (!spec.category_ids?.length) return { eligible: [] as Candidate[], excluded: [] as { contractor: Candidate; reason: ExclusionReason }[] };
    where.push(`c.id IN (SELECT cc.contractor_id FROM contractor_categories cc JOIN categories k ON k.id = cc.category_id WHERE k.org_id = ?1 AND cc.category_id IN (${inList(spec.category_ids)}))`);
  } else if (spec.type === 'contractors') {
    if (!spec.contractor_ids?.length) return { eligible: [], excluded: [] };
    where.push(`c.id IN (${inList(spec.contractor_ids)})`);
  } else if (spec.type === 'group') {
    if (!spec.group_id) return { eligible: [], excluded: [] };
    binds.push(spec.group_id);
    where.push(`c.id IN (SELECT gm.contractor_id FROM contractor_group_members gm JOIN contractor_groups g ON g.id = gm.group_id WHERE g.org_id = ?1 AND g.id = ?${binds.length})`);
  }
  if (spec.preferred_only) {
    // Starred overall, or starred for (one of) the categories this job is going to. With no category in play
    // (everyone / hand-picked / a group), a star on any category counts.
    const scoped = spec.type === 'categories' && spec.category_ids?.length ? ` AND pc.category_id IN (${inList(spec.category_ids)})` : '';
    where.push(`(c.is_preferred = 1 OR EXISTS (SELECT 1 FROM contractor_categories pc WHERE pc.contractor_id = c.id AND pc.is_preferred = 1${scoped}))`);
  }
  // DISTINCT by construction: one row per contractor, however many selected categories they match.
  const rows = await env.DB.prepare(
    `SELECT c.id, c.first_name, c.last_name, c.company, c.phone, c.availability, c.sms_consent, c.is_active, c.service_areas,
            (SELECT 1 FROM sms_suppressions s WHERE s.phone = c.phone AND s.sender_key = ?2) AS suppressed
     FROM contractors c WHERE ${where.join(' AND ')} ORDER BY c.first_name, c.last_name LIMIT 2000`,
  ).bind(...binds).all<Candidate>();

  let candidates = rows.results;
  const area = spec.service_area?.trim().toLowerCase();
  if (area) candidates = candidates.filter((c) => csvList(c.service_areas).some((a) => a.toLowerCase().includes(area)));

  const invited = new Set<string>();
  if (opts.jobId) {
    const r = await env.DB.prepare('SELECT contractor_id FROM job_recipients WHERE job_id = ? AND org_id = ?').bind(opts.jobId, org.id).all<{ contractor_id: string }>();
    r.results.forEach((x) => invited.add(x.contractor_id));
  }
  const eligible: Candidate[] = [], excluded: { contractor: Candidate; reason: ExclusionReason }[] = [];
  for (const c of candidates) {
    let reason: ExclusionReason | null = null;
    if (invited.has(c.id)) reason = 'already_invited';
    else if (!c.is_active) reason = 'inactive';
    else if (!c.phone) reason = 'no_phone';
    else if (c.suppressed || c.sms_consent === 'revoked') reason = 'opted_out';
    else if (c.sms_consent !== 'granted') reason = 'no_consent';
    else if (spec.only_available !== false && c.availability !== 'available') reason = 'unavailable';
    if (reason) excluded.push({ contractor: c, reason }); else eligible.push(c);
  }
  return { eligible, excluded };
}

async function template(env: Env, orgId: string, kind: string): Promise<string | null> {
  const row = await env.DB.prepare(`SELECT body FROM sms_templates WHERE kind = ?1 AND (org_id = ?2 OR org_id IS NULL) ORDER BY org_id IS NULL LIMIT 1`).bind(kind, orgId).first<{ body: string }>();
  return row?.body ?? null;
}
const fill = (tpl: string, vars: Record<string, string>) =>
  tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k === 'link' ? m : vars[k] ?? '')).split('\n').map((l) => l.trimEnd()).filter((l) => l !== '').join('\n');   // a line whose value is empty (e.g. no city) is dropped, not left blank

export const DEFAULT_JOB_TEMPLATE = `TaskBuzz: New job from {org}.\n{title}\n{when}\n{where}\nPay: {pay}\nDetails & respond: {link}\n${STOP_FOOTER}`;
export const TEMPLATE_KINDS: Record<string, { label: string; default: string; vars: string[] }> = {
  job_notification: { label: 'New job notification', default: DEFAULT_JOB_TEMPLATE, vars: ['org', 'title', 'when', 'where', 'pay', 'link'] },
  assignment_confirmation: { label: 'Assignment confirmation', default: `TaskBuzz: You're confirmed for {title} with {org}. {when}. Details: {link}{call}`, vars: ['org', 'title', 'when', 'link', 'call'] },
  reminder: { label: 'Upcoming job reminder', default: `TaskBuzz: Reminder from {org}: {title}, {when}. Details: {link}`, vars: ['org', 'title', 'when', 'link'] },
};

function jobVars(org: OrgRow, job: JobRow): Record<string, string> {
  return {
    org: org.name, title: job.title, when: formatWhen(job, true),
    where: [job.city, job.region].filter(Boolean).join(', '),   // never the street address
    pay: formatComp(job.comp_type, job.comp_amount_cents),
    call: org.contact_phone ? ` Questions? Call ${formatPhone(org.contact_phone)}.` : '',
  };
}

/** The SMS a contractor receives for a new job. Internal notes, street address and access details never appear. */
export async function buildJobSms(env: Env, org: OrgRow, job: JobRow, kind: 'job_notification' | 'assignment_confirmation' | 'reminder' = 'job_notification'): Promise<string> {
  const tpl = (await template(env, org.id, kind)) ?? TEMPLATE_KINDS[kind]!.default;
  let body = fill(tpl, jobVars(org, job));
  if (!body.includes(LINK_PLACEHOLDER)) body = `${body}\n${LINK_PLACEHOLDER}`;
  return withCompliance(body, { stopFooter: kind === 'job_notification' });
}

export async function previewDispatch(env: Env, org: OrgRow, job: JobRow, spec: RecipientSpec) {
  const { eligible, excluded } = await resolveRecipients(env, org, spec, { jobId: job.status === 'draft' ? undefined : job.id });
  const body = await buildJobSms(env, org, job);
  const segments = estimateSegments(env, body);
  const s = orgSettings(org);
  const t = Date.now();
  const deferredUntil = job.urgency === 'urgent' ? t : afterQuietHours(t, org.timezone, s.quiet_hours);
  return {
    eligible: eligible.map((c) => ({ id: c.id, name: `${c.first_name} ${c.last_name}`.trim(), company: c.company })),
    excluded: excluded.map((e) => ({ id: e.contractor.id, name: `${e.contractor.first_name} ${e.contractor.last_name}`.trim(), reason: e.reason, reason_label: EXCLUSION_LABELS[e.reason] })),
    sms_preview: body.replace(LINK_PLACEHOLDER, `${env.APP_URL}/j/…`),
    segments_per_message: segments,
    estimated_cost_micros: segments * eligible.length * costPerSegmentMicros(env),
    quiet_hours_until: deferredUntil > t ? deferredUntil : null,
  };
}

export function linkExpiry(org: OrgRow, job: JobRow, t = Date.now()): number {
  const ttl = orgSettings(org).default_link_ttl_hours * 3600_000;
  return Math.max(t, job.scheduled_at ?? 0) + ttl;
}

/**
 * Publish (or redistribute) a job: create one invitation per eligible contractor and queue one SMS each.
 * Safe to call twice — recipients are UNIQUE(job, contractor) and messages are deduplicated by key.
 */
export async function publishJob(env: Env, ctx: { waitUntil(p: Promise<unknown>): void } | null, org: OrgRow, jobId: string, opts: { userId?: string | null; spec?: RecipientSpec; wave?: number; ignoreQuietHours?: boolean; system?: boolean } = {}) {
  const job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ? AND org_id = ?').bind(jobId, org.id).first<JobRow>();
  if (!job) throw notFound('Job not found');
  const redistribute = job.status !== 'draft';
  if (redistribute && !['open', 'partially_filled'].includes(job.status)) throw conflict('Only open jobs can be sent to more contractors.');
  const spec = opts.spec ?? (JSON.parse(job.recipient_spec || '{}') as RecipientSpec);
  if (!spec.type) throw bad('Choose who should receive this job.');
  const { eligible, excluded } = await resolveRecipients(env, org, spec, { jobId: redistribute ? job.id : undefined });
  if (!eligible.length) throw bad(redistribute ? 'Everyone eligible has already been invited.' : 'No eligible contractors. Contractors must have a mobile number and SMS consent.', 'no_recipients', { excluded: excluded.length });
  if (job.mode === 'direct' && (eligible.length !== 1 || redistribute)) throw bad('A direct offer goes to exactly one contractor.');

  const t = Date.now();
  const s = orgSettings(org);
  const wave = opts.wave ?? (redistribute ? 2 : 1);
  const sendAfter = job.urgency === 'urgent' || opts.ignoreQuietHours ? 0 : (() => { const u = afterQuietHours(t, org.timezone, s.quiet_hours); return u > t ? u : 0; })();
  const body = await buildJobSms(env, org, job);
  const expires = linkExpiry(org, job, t);

  const head: D1PreparedStatement[] = [];
  if (!redistribute) {
    head.push(env.DB.prepare(`UPDATE jobs SET status = 'open', published_at = ?, recipient_spec = ?, updated_at = ? WHERE id = ? AND org_id = ? AND status = 'draft'`).bind(t, JSON.stringify(spec), t, job.id, org.id));
    head.push(usageStmt(env, org.id, period(t), 'jobs_published', 1));
    if (s.reminders.unfilled_alert_minutes > 0) head.push(scheduleTaskStmt(env, { orgId: org.id, kind: 'unfilled_alert', jobId: job.id, runAt: Math.max(t, sendAfter) + s.reminders.unfilled_alert_minutes * 60_000, dedupeKey: `unfilled:${job.id}` }));
    if (job.priority_spec) {
      const p = JSON.parse(job.priority_spec) as { delay_minutes: number };
      head.push(scheduleTaskStmt(env, { orgId: org.id, kind: 'priority_wave', jobId: job.id, runAt: Math.max(t, sendAfter) + p.delay_minutes * 60_000, dedupeKey: `wave2:${job.id}` }));
    }
  }
  head.push(activityStmt(env, {
    orgId: org.id, jobId: job.id, actorType: opts.system ? 'system' : 'user', actorId: opts.userId ?? null,
    action: redistribute ? 'job.redistributed' : 'job.published',
    summary: `${redistribute ? 'Sent to' : 'Published to'} ${eligible.length} contractor${eligible.length === 1 ? '' : 's'}${excluded.length ? ` (${excluded.length} excluded)` : ''}`,
    data: { eligible: eligible.length, excluded: excluded.length, wave, deferred_until: sendAfter || null },
  }));

  const messageIds: string[] = [];
  const rows: D1PreparedStatement[] = [];
  for (const c of eligible) {
    const rid = newId('rcp');
    const tokenHash = await sha256Hex(await deriveToken(env, 'job', rid, 1));
    rows.push(env.DB.prepare(`INSERT OR IGNORE INTO job_recipients (id, org_id, job_id, contractor_id, token_hash, token_expires_at, wave, created_at) VALUES (?,?,?,?,?,?,?,?)`)
      .bind(rid, org.id, job.id, c.id, tokenHash, expires, wave, t));
    // Only queue the SMS if THIS invitation row was actually created (a concurrent publish may have won).
    const q = queueStmt(env, {
      org, contractorId: c.id, toPhone: c.phone!, kind: 'job_notification', body, jobId: job.id, recipientId: rid,
      dedupeKey: `notify:${job.id}:${c.id}`, sendAfter, createdBy: opts.userId ?? null,
      onlyIf: { sql: 'EXISTS (SELECT 1 FROM job_recipients WHERE id = ?)', binds: [rid] },
    });
    rows.push(q.stmt);
    messageIds.push(q.id);
  }
  // First batch carries the status change so "open" and the first invitations commit together.
  const first = rows.splice(0, 80);
  await env.DB.batch([...head, ...first]);
  while (rows.length) await env.DB.batch(rows.splice(0, 80));

  await enqueue(env, ctx, messageIds);
  return { recipients: eligible.length, excluded: excluded.length, deferred_until: sendAfter || null };
}
