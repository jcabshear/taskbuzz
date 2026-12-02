import { Hono } from 'hono';
import { z } from 'zod';
import { CONSENT_VERSION, consentText } from '../../shared/constants';
import type { AppEnv, Env, OrgRow } from '../env';
import { rateLimit, verifyTurnstile } from '../lib/auth';
import { bad, clientIp, csvList, deriveToken, formatPhone, formatWhen, HttpError, newId, normalizePhone, notFound, senderKey, sha256Hex, files, checkedBytes } from '../lib/util';
import { body, date, idList, str } from '../lib/validate';
import { activityStmt } from '../services/activity';
import { loadRecipientByToken, publicState, respond } from '../services/assignments';
import type { JobRow } from '../services/dispatch';
import { enqueue, optInConfirmStmt } from '../services/outbox';

/**
 * Unauthenticated, token-scoped endpoints used by contractors.
 * Every response is no-store / noindex / no-referrer (set in index.ts). GET never changes job state.
 */
export const pub = new Hono<AppEnv>();

pub.use('*', async (c, next) => {
  await rateLimit(c.env, `pub:${clientIp(c.req.raw)}:${c.req.method === 'GET' ? 'r' : 'w'}`, c.req.method === 'GET' ? 240 : 40, 60);
  await next();
});

const maskEmail = (e: string | null) => { if (!e) return null; const [u, d] = e.split('@'); return `${u![0]}${'•'.repeat(Math.max(2, Math.min(6, u!.length - 1)))}@${d}`; };
const brand = (org: OrgRow) => ({ name: org.name, accent_color: org.accent_color, logo_url: org.logo_key ? `/files/logo/${org.logo_key}` : null, contact_phone: org.contact_phone, contact_email: org.contact_email });

async function profileUrl(env: Env, contractorId: string): Promise<string> {
  const token = await deriveToken(env, 'profile', contractorId);
  await env.DB.prepare('UPDATE contractors SET profile_token_hash = ? WHERE id = ? AND profile_token_hash IS NULL').bind(await sha256Hex(token), contractorId).run();
  return `/p/${token}`;
}

// ───────── Job response page ─────────
pub.get('/job/:token', async (c) => {
  const loaded = await loadRecipientByToken(c.env, c.req.param('token'));
  if (!loaded) throw notFound('This link is not valid.');
  const { r, job, org } = loaded;
  const { state, actions } = publicState(r, job, org);
  if (state === 'unavailable') return c.json({ state, org: { name: org.name, accent_color: org.accent_color, logo_url: org.logo_key ? `/files/logo/${org.logo_key}` : null }, actions: [] });
  if (!r.first_viewed_at) c.executionCtx.waitUntil(c.env.DB.prepare('UPDATE job_recipients SET first_viewed_at = ? WHERE id = ? AND first_viewed_at IS NULL').bind(Date.now(), r.id).run());
  const mine = state === 'accepted' || state === 'needs_reconfirmation' || state === 'completed';
  const atts = await c.env.DB.prepare(`SELECT id, filename, content_type, size FROM attachments WHERE job_id = ? AND (visibility = 'recipients' ${mine ? "OR visibility = 'assigned'" : ''}) ORDER BY created_at`).bind(job.id).all();
  let changes: unknown[] = [];
  if (state === 'needs_reconfirmation') {
    const log = await c.env.DB.prepare(`SELECT data FROM activity_logs WHERE job_id = ? AND action = 'job.details_changed' ORDER BY created_at DESC, rowid DESC LIMIT 1`).bind(job.id).first<{ data: string | null }>();
    try { changes = (JSON.parse(log?.data ?? '{}').diff ?? []).filter((d: { label: string }) => mine || d.label !== 'Address'); } catch { /* none */ }
  }
  return c.json({
    state, actions, org: brand(org), changes,
    contractor: { first_name: r.c_first_name },
    my_response: { status: r.response_status, quote_amount_cents: r.quote_amount_cents, quote_note: r.quote_note },
    job: {
      title: job.title, description: job.description, city: job.city, region: job.region, when_text: formatWhen(job), schedule_type: job.schedule_type,
      duration_minutes: job.duration_minutes, comp_type: job.comp_type, comp_amount_cents: job.comp_amount_cents, urgency: job.urgency,
      required_specialties: job.required_specialties, special_instructions: job.special_instructions, mode: job.mode,
      positions_needed: job.positions_needed, positions_left: Math.max(0, job.positions_needed - job.filled_count),
      response_deadline_at: job.response_deadline_at, allow_backups: !!job.allow_backups, attachments: atts.results,
    },
    // Street address and access instructions exist in the response ONLY for a contractor holding the assignment.
    assigned_details: mine ? { address_line: job.address_line, postal_code: job.postal_code, access_instructions: job.access_instructions } : null,
    profile_url: await profileUrl(c.env, r.contractor_id),
  });
});

pub.post('/job/:token/respond', async (c) => {
  const b = await body(c, z.object({ action: z.enum(['accept', 'decline', 'interested', 'quote', 'backup', 'leave_backup', 'withdraw', 'reconfirm']), amount_cents: z.number().int().positive().max(100_000_000).nullable().optional(), note: str(500).optional() }));
  const res = await respond(c.env, c.executionCtx, c.req.param('token'), b.action, { amount_cents: b.amount_cents, note: b.note });
  return c.json(res, res.ok ? 200 : 409);
});

pub.get('/job/:token/attachments/:id', async (c) => {
  const loaded = await loadRecipientByToken(c.env, c.req.param('token'));
  if (!loaded) throw notFound();
  const { r, job, org } = loaded;
  const { state } = publicState(r, job, org);
  if (state === 'unavailable' || state === 'canceled' || state === 'expired') throw notFound();
  const mine = state === 'accepted' || state === 'needs_reconfirmation' || state === 'completed';
  const a = await c.env.DB.prepare('SELECT * FROM attachments WHERE id = ? AND job_id = ?').bind(c.req.param('id'), job.id).first<{ r2_key: string; filename: string; content_type: string; visibility: string }>();
  if (!a || a.visibility === 'internal' || (a.visibility === 'assigned' && !mine)) throw notFound();
  const obj = await files(c.env).get(a.r2_key);
  if (!obj) throw notFound();
  return new Response(obj.body, { headers: { 'content-type': a.content_type, 'content-disposition': `${a.content_type === 'application/pdf' ? 'attachment' : 'inline'}; filename="${a.filename.replace(/[^\w.\- ]/g, '_')}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } });
});

// ───────── Onboarding ─────────
interface LinkRow { id: string; org_id: string; kind: 'shared' | 'personal'; contractor_id: string | null; expires_at: number | null; revoked_at: number | null }
async function loadLink(env: Env, token: string): Promise<{ link: LinkRow; org: OrgRow }> {
  const link = /^[A-Za-z0-9_-]{16,64}$/.test(token) ? await env.DB.prepare('SELECT * FROM onboarding_links WHERE token_hash = ?').bind(await sha256Hex(token)).first<LinkRow>() : null;
  if (!link || link.revoked_at || (link.expires_at && link.expires_at < Date.now())) throw new HttpError(404, 'link_invalid', 'This invitation link is no longer active. Ask the business for a new one.');
  const org = await env.DB.prepare(`SELECT * FROM organizations WHERE id = ? AND status = 'active'`).bind(link.org_id).first<OrgRow>();
  if (!org) throw new HttpError(404, 'link_invalid', 'This invitation link is no longer active.');
  return { link, org };
}

pub.get('/onboard/:token', async (c) => {
  const { link, org } = await loadLink(c.env, c.req.param('token'));
  const cats = await c.env.DB.prepare('SELECT id, name FROM categories WHERE org_id = ? AND archived_at IS NULL ORDER BY name').bind(org.id).all();
  let prefill: Record<string, unknown> | null = null;
  if (link.contractor_id) {
    // Personal link: prefill only what the business already typed for this person.
    prefill = await c.env.DB.prepare('SELECT first_name, last_name, company, phone, email FROM contractors WHERE id = ? AND org_id = ? AND archived_at IS NULL').bind(link.contractor_id, org.id).first();
    if (prefill) prefill.category_ids = (await c.env.DB.prepare('SELECT category_id FROM contractor_categories WHERE contractor_id = ?').bind(link.contractor_id).all<{ category_id: string }>()).results.map((r) => r.category_id);
  }
  return c.json({ org: brand(org), categories: cats.results, consent: { version: CONSENT_VERSION, text: consentText(org.name) }, prefill, turnstile_site_key: c.env.TURNSTILE_SITE_KEY || null });
});

const onboardBody = z.object({
  first_name: z.string().trim().min(1, 'is required').max(80), last_name: z.string().trim().min(1, 'is required').max(80), company: str(120).optional(),
  phone: z.string().trim().min(7, 'is required').max(30), email: z.string().trim().toLowerCase().email('must be a valid email').max(254).optional().or(z.literal('')),
  category_ids: idList.max(30).optional(), specialties: str(500).optional(), service_areas: str(500).optional(),
  availability: z.enum(['available', 'unavailable']).optional(), availability_note: str(200).optional(),
  has_insurance: z.boolean().nullable().optional(), insurance_expires_on: date.optional().or(z.literal('')), license_info: str(300).optional(),
  // Must be an explicit true from an unchecked-by-default box. Absent or false = no consent recorded.
  sms_consent: z.boolean(), consent_version: z.string().max(40).optional(),
  turnstile_token: z.string().max(4000).optional(),
});

pub.post('/onboard/:token', async (c) => {
  const ip = clientIp(c.req.raw);
  const { link, org } = await loadLink(c.env, c.req.param('token'));
  const b = await body(c, onboardBody);
  if (c.env.TURNSTILE_SECRET_KEY) await verifyTurnstile(c.env, b.turnstile_token, ip);
  const phone = normalizePhone(b.phone);
  if (!phone) throw bad('Enter a valid 10-digit mobile number.');
  if (b.sms_consent && b.consent_version !== CONSENT_VERSION) throw bad('The consent text has been updated. Please reload the page and review it.', 'consent_version');
  const t = Date.now();
  const ua = (c.req.header('user-agent') ?? '').slice(0, 300);

  const byPhone = await c.env.DB.prepare('SELECT id, sms_consent FROM contractors WHERE org_id = ? AND phone = ? AND archived_at IS NULL').bind(org.id, phone).first<{ id: string; sms_consent: string }>();
  let contractorId: string;
  let existing = false;
  const stmts: D1PreparedStatement[] = [];
  const ins = b.has_insurance == null ? 'unknown' : b.has_insurance ? 'insured' : 'not_insured';
  const areas = csvList(b.service_areas).join(', ');
  if (link.kind === 'personal' && link.contractor_id) {
    if (byPhone && byPhone.id !== link.contractor_id) throw bad('That mobile number is already registered with this business. Contact them to update your details.');
    contractorId = link.contractor_id;
    existing = true;
    stmts.push(c.env.DB.prepare(
      `UPDATE contractors SET first_name = ?, last_name = ?, company = ?, phone = ?, email = ?, specialties = ?, service_areas = ?, availability = ?, availability_note = ?,
         insurance_status = ?, insurance_expires_on = ?, license_info = ?, onboarding_status = 'completed', last_active_at = ?, updated_at = ? WHERE id = ? AND org_id = ?`)
      .bind(b.first_name, b.last_name, b.company ?? '', phone, b.email || null, b.specialties ?? '', areas, b.availability ?? 'available', b.availability_note ?? '', ins, b.insurance_expires_on || null, b.license_info ?? '', t, t, contractorId, org.id));
  } else if (byPhone) {
    // Shared link + a number we already know: we cannot prove the submitter owns the existing record, so identity
    // fields and notes are left untouched. Only profile additions and their consent choice are applied.
    contractorId = byPhone.id;
    existing = true;
    stmts.push(c.env.DB.prepare(
      `UPDATE contractors SET specialties = CASE WHEN specialties = '' THEN ? ELSE specialties END, service_areas = CASE WHEN service_areas = '' THEN ? ELSE service_areas END,
         email = COALESCE(email, ?), onboarding_status = 'completed', last_active_at = ?, updated_at = ? WHERE id = ?`).bind(b.specialties ?? '', areas, b.email || null, t, t, contractorId));
  } else {
    contractorId = newId('ctr');
    stmts.push(c.env.DB.prepare(
      `INSERT INTO contractors (id, org_id, first_name, last_name, company, phone, email, specialties, service_areas, availability, availability_note, insurance_status, insurance_expires_on, license_info, onboarding_status, last_active_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'completed',?,?,?)`)
      .bind(contractorId, org.id, b.first_name, b.last_name, b.company ?? '', phone, b.email || null, b.specialties ?? '', areas, b.availability ?? 'available', b.availability_note ?? '', ins, b.insurance_expires_on || null, b.license_info ?? '', t, t, t));
  }
  for (const cid of new Set(b.category_ids ?? [])) stmts.push(c.env.DB.prepare('INSERT OR IGNORE INTO contractor_categories (contractor_id, category_id) SELECT ?, id FROM categories WHERE id = ? AND org_id = ? AND archived_at IS NULL').bind(contractorId, cid, org.id));

  const ids: string[] = [];
  const suppressed = !!(await c.env.DB.prepare('SELECT 1 FROM sms_suppressions WHERE phone = ? AND sender_key = ?').bind(phone, senderKey(org)).first());
  if (b.sms_consent) {
    stmts.push(
      c.env.DB.prepare(`INSERT INTO sms_consents (id, org_id, contractor_id, phone, status, source, language_version, consent_text, ip, user_agent, created_at) VALUES (?,?,?,?,'granted','onboarding_form',?,?,?,?,?)`)
        .bind(newId('con'), org.id, contractorId, phone, CONSENT_VERSION, consentText(org.name, formatPhone(phone)), ip, ua, t),
      c.env.DB.prepare(`UPDATE contractors SET sms_consent = 'granted' WHERE id = ?`).bind(contractorId),
      activityStmt(c.env, { orgId: org.id, contractorId, actorType: 'contractor', actorId: contractorId, action: 'consent.granted', summary: 'Gave SMS consent on the onboarding form', at: t }),
    );
    if (!suppressed && byPhone?.sms_consent !== 'granted') {
      const q = optInConfirmStmt(c.env, org, contractorId, phone);
      stmts.push(q.stmt); ids.push(q.id);
    }
  }
  stmts.push(
    // A personal link is single-use: afterwards the contractor manages things from their profile link.
    c.env.DB.prepare(`UPDATE onboarding_links SET use_count = use_count + 1, revoked_at = CASE WHEN kind = 'personal' THEN ?1 ELSE revoked_at END WHERE id = ?2`).bind(t, link.id),
    c.env.DB.prepare(`UPDATE scheduled_tasks SET status = 'canceled' WHERE contractor_id = ? AND kind = 'onboarding_reminder' AND status = 'pending'`).bind(contractorId),
    activityStmt(c.env, { orgId: org.id, contractorId, actorType: 'contractor', actorId: contractorId, action: 'contractor.onboarded', summary: existing ? 'Completed onboarding' : 'Joined through the onboarding link', at: t }),
  );
  await c.env.DB.batch(stmts);
  await enqueue(c.env, c.executionCtx, ids);
  return c.json({ ok: true, sms_consent: b.sms_consent, previously_opted_out: b.sms_consent && suppressed, profile_url: await profileUrl(c.env, contractorId), org_name: org.name }, 201);
});

// ───────── Self-service profile ─────────
async function loadProfile(env: Env, token: string) {
  const row = /^[A-Za-z0-9_-]{16,64}$/.test(token) ? await env.DB.prepare(`SELECT c.* FROM contractors c WHERE c.profile_token_hash = ? AND c.archived_at IS NULL`).bind(await sha256Hex(token)).first<Record<string, unknown>>() : null;
  if (!row) throw new HttpError(404, 'link_invalid', 'This link is not valid.');
  const org = await env.DB.prepare(`SELECT * FROM organizations WHERE id = ? AND status = 'active'`).bind(row.org_id).first<OrgRow>();
  if (!org) throw new HttpError(404, 'link_invalid', 'This link is not valid.');
  return { row, org };
}

pub.get('/profile/:token', async (c) => {
  const { row, org } = await loadProfile(c.env, c.req.param('token'));
  const [docs, work] = await Promise.all([
    c.env.DB.prepare('SELECT id, kind, filename, expires_on, created_at FROM contractor_documents WHERE contractor_id = ? AND org_id = ? ORDER BY created_at DESC LIMIT 20').bind(row.id, org.id).all(),
    c.env.DB.prepare(
      `SELECT r.id, r.token_version, r.response_status, j.title, j.status, j.schedule_type, j.scheduled_date, j.scheduled_time, j.scheduled_end_date, j.scheduled_at, j.city,
              (SELECT a.status FROM job_assignments a WHERE a.job_id = j.id AND a.contractor_id = r.contractor_id AND a.status <> 'canceled') AS a_status
       FROM job_recipients r JOIN jobs j ON j.id = r.job_id
       WHERE r.contractor_id = ?1 AND r.revoked_at IS NULL AND r.token_expires_at > ?2 AND j.status IN ('open','partially_filled','assigned','in_progress')
       ORDER BY j.scheduled_at IS NULL, j.scheduled_at LIMIT 30`).bind(row.id, Date.now()).all<JobRow & { id: string; token_version: number; response_status: string; a_status: string | null }>(),
  ]);
  const jobs = await Promise.all(work.results.filter((w) => w.a_status || w.response_status === 'backup' || ((w.status === 'open' || w.status === 'partially_filled') && ['pending', 'interested', 'quote_submitted'].includes(w.response_status))).map(async (w) => ({
    title: w.title, when_text: formatWhen(w), city: w.city, url: `/j/${await deriveToken(c.env, 'job', w.id, w.token_version)}`,
    kind: w.a_status === 'needs_reconfirmation' ? 'reconfirm' : w.a_status ? 'mine' : w.response_status === 'backup' ? 'backup' : w.response_status === 'pending' ? 'open' : 'waiting',
  })));
  const [cats, mine, suppressed] = await Promise.all([
    c.env.DB.prepare('SELECT id, name FROM categories WHERE org_id = ? AND archived_at IS NULL ORDER BY name').bind(org.id).all(),
    c.env.DB.prepare('SELECT category_id FROM contractor_categories WHERE contractor_id = ?').bind(row.id).all<{ category_id: string }>(),
    c.env.DB.prepare('SELECT 1 FROM sms_suppressions WHERE phone = ? AND sender_key = ?').bind(row.phone, senderKey(org)).first(),
  ]);
  return c.json({
    org: brand(org), categories: cats.results, consent: { version: CONSENT_VERSION, text: consentText(org.name, `the number ending ${String(row.phone ?? '').slice(-4)}`) },
    documents: docs.results, jobs,
    profile: {
      first_name: row.first_name, last_name: row.last_name, company: row.company, phone_last4: String(row.phone ?? '').slice(-4), email: null, email_hint: maskEmail(row.email as string | null), specialties: row.specialties,
      service_areas: row.service_areas, availability: row.availability, availability_note: row.availability_note, insurance_status: row.insurance_status,
      insurance_expires_on: row.insurance_expires_on, license_info: row.license_info, sms_consent: row.sms_consent === 'granted' && !suppressed, opted_out_by_text: !!suppressed,
      category_ids: mine.results.map((m) => m.category_id),
    },
  });
});

pub.patch('/profile/:token', async (c) => {
  const { row, org } = await loadProfile(c.env, c.req.param('token'));
  const b = await body(c, z.object({
    company: str(120), email: z.string().trim().toLowerCase().email('must be a valid email').max(254).or(z.literal('')), specialties: str(500), service_areas: str(500),
    availability: z.enum(['available', 'unavailable']), availability_note: str(200), has_insurance: z.boolean().nullable(), insurance_expires_on: date.or(z.literal('')), license_info: str(300),
    category_ids: idList.max(30), sms_consent: z.boolean(), consent_version: z.string().max(40),
  }).partial());
  const t = Date.now(), id = row.id as string;
  const cols: Record<string, unknown> = {
    company: b.company, email: b.email ? b.email : undefined, specialties: b.specialties, service_areas: b.service_areas === undefined ? undefined : csvList(b.service_areas).join(', '),
    availability: b.availability, availability_note: b.availability_note, license_info: b.license_info,
    insurance_status: b.has_insurance === undefined ? undefined : b.has_insurance == null ? 'unknown' : b.has_insurance ? 'insured' : 'not_insured',
    insurance_expires_on: b.insurance_expires_on === undefined ? undefined : b.insurance_expires_on || null,
  };
  const entries = Object.entries(cols).filter(([, v]) => v !== undefined);
  const stmts: D1PreparedStatement[] = [c.env.DB.prepare(`UPDATE contractors SET ${[...entries.map(([k]) => `${k} = ?`), 'last_active_at = ?', 'updated_at = ?'].join(', ')} WHERE id = ?`).bind(...entries.map(([, v]) => v), t, t, id)];
  if (b.category_ids) {
    const keep = [...new Set(b.category_ids)];
    stmts.push(keep.length
      ? c.env.DB.prepare(`DELETE FROM contractor_categories WHERE contractor_id = ? AND category_id NOT IN (${keep.map(() => '?').join(',')})`).bind(id, ...keep)
      : c.env.DB.prepare('DELETE FROM contractor_categories WHERE contractor_id = ?').bind(id));
    for (const cid of new Set(b.category_ids)) stmts.push(c.env.DB.prepare('INSERT OR IGNORE INTO contractor_categories (contractor_id, category_id) SELECT ?, id FROM categories WHERE id = ? AND org_id = ? AND archived_at IS NULL').bind(id, cid, org.id));
  }
  if (b.availability && b.availability !== row.availability) stmts.push(activityStmt(c.env, { orgId: org.id, contractorId: id, actorType: 'contractor', actorId: id, action: 'contractor.availability', summary: `Marked themselves ${b.availability}`, at: t }));
  const has = row.sms_consent === 'granted';
  if (b.sms_consent !== undefined && b.sms_consent !== has) {
    if (b.sms_consent && !row.phone) throw bad('There is no mobile number on your profile. Contact the business to add one.');
    if (b.sms_consent && b.consent_version !== CONSENT_VERSION) throw bad('The consent text has been updated. Please reload the page and review it.', 'consent_version');
    stmts.push(
      c.env.DB.prepare(`INSERT INTO sms_consents (id, org_id, contractor_id, phone, status, source, language_version, consent_text, ip, user_agent, created_at) VALUES (?,?,?,?,?,'profile_page',?,?,?,?,?)`)
        .bind(newId('con'), org.id, id, row.phone ?? '', b.sms_consent ? 'granted' : 'revoked', b.sms_consent ? CONSENT_VERSION : null, b.sms_consent ? consentText(org.name, `the number ending ${String(row.phone ?? '').slice(-4)}`) : null, clientIp(c.req.raw), (c.req.header('user-agent') ?? '').slice(0, 300), t),
      c.env.DB.prepare('UPDATE contractors SET sms_consent = ? WHERE id = ?').bind(b.sms_consent ? 'granted' : 'revoked', id),
      activityStmt(c.env, { orgId: org.id, contractorId: id, actorType: 'contractor', actorId: id, action: b.sms_consent ? 'consent.granted' : 'consent.revoked', summary: b.sms_consent ? 'Gave SMS consent from their profile page' : 'Turned off text messages from their profile page', at: t }),
    );
  }
  const ids: string[] = [];
  if (b.sms_consent === true && !has && row.phone && !(await c.env.DB.prepare('SELECT 1 FROM sms_suppressions WHERE phone = ? AND sender_key = ?').bind(row.phone, senderKey(org)).first())) {
    const q = optInConfirmStmt(c.env, org, id, row.phone as string);
    stmts.push(q.stmt); ids.push(q.id);
  }
  await c.env.DB.batch(stmts);
  await enqueue(c.env, c.executionCtx, ids);
  return c.json({ ok: true });
});

const DOC_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'application/pdf']);
pub.post('/profile/:token/documents', async (c) => {
  const { row, org } = await loadProfile(c.env, c.req.param('token'));
  await rateLimit(c.env, `doc:${row.id}`, 10, 3600);
  const form = await c.req.formData();
  const file = form.get('file');
  const kind = String(form.get('kind') ?? 'insurance');
  const expires = String(form.get('expires_on') ?? '');
  if (!(file instanceof File)) throw bad('Choose a file to upload.');
  if (!DOC_TYPES.has(file.type)) throw bad('Upload a photo or PDF.');
  if (file.size > 10 * 1024 * 1024) throw bad('Files must be smaller than 10 MB.');
  if (!['insurance', 'license', 'other'].includes(kind)) throw bad('Invalid document type.');
  const id = newId('doc');
  const key = `orgs/${org.id}/contractors/${row.id}/${id}`;
  await files(c.env).put(key, await checkedBytes(file), { httpMetadata: { contentType: file.type } });
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO contractor_documents (id, org_id, contractor_id, kind, r2_key, filename, content_type, size, expires_on, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(id, org.id, row.id, kind, key, file.name.slice(0, 150), file.type, file.size, /^\d{4}-\d{2}-\d{2}$/.test(expires) ? expires : null, Date.now()),
    activityStmt(c.env, { orgId: org.id, contractorId: row.id as string, actorType: 'contractor', actorId: row.id as string, action: 'document.uploaded', summary: `Uploaded ${kind} document` }),
  ]);
  return c.json({ id }, 201);
});
