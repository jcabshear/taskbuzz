import { Hono } from 'hono';
import { z } from 'zod';
import { contrastRatio } from '../../shared/constants';
import type { AppEnv } from '../env';
import { audit, rateLimit, requireCap, requireOrg } from '../lib/auth';
import { bad, conflict, forbidden, isValidTimeZone, newId, normalizePhone, notFound, orgSettings, period, randomToken, sha256Hex, files, checkedBytes } from '../lib/util';
import { CONSENT_VERSION } from '../../shared/constants';
import { body, email, optStr, reqStr, time, toCsv } from '../lib/validate';
import { TEMPLATE_KINDS } from '../services/dispatch';
import { sendEmail } from '../services/email';
import { LINK_PLACEHOLDER, withCompliance } from '../services/outbox';

export const org = new Hono<AppEnv>();
org.use('*', requireOrg);

const publicOrg = (o: AppEnv['Variables']['org']) => ({
  id: o.id, name: o.name, timezone: o.timezone, status: o.status, accent_color: o.accent_color,
  logo_url: o.logo_key ? `/files/logo/${o.logo_key}` : null, contact_email: o.contact_email, contact_phone: o.contact_phone,
  email_display_name: o.email_display_name, settings: orgSettings(o), has_dedicated_sender: !!(o.messaging_service_sid || o.sms_from_number),
});

org.get('/', (c) => c.json(publicOrg(c.get('org'))));

org.patch('/', requireCap('org.manage'), async (c) => {
  const o = c.get('org');
  const b = await body(c, z.object({
    name: reqStr(120).optional(), timezone: z.string().max(60).optional(),
    accent_color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a hex colour like #F5B82E').optional(),
    contact_email: email.nullable().optional().or(z.literal('')), contact_phone: optStr(30).nullable(), email_display_name: optStr(80).nullable(),
    settings: z.object({
      reminders: z.object({
        job_upcoming_minutes: z.array(z.number().int().min(15).max(7 * 1440)).max(4),
        unfilled_alert_minutes: z.number().int().min(0).max(7 * 1440),
        renotify_pending: z.boolean(),
        reconfirm_nudge_minutes: z.number().int().min(0).max(7 * 1440),
        onboarding_reminder_days: z.number().int().min(0).max(30),
        insurance_expiry_days: z.number().int().min(0).max(90),
      }).partial(),
      quiet_hours: z.object({ enabled: z.boolean(), start: time, end: time }).partial(),
      default_link_ttl_hours: z.number().int().min(1).max(24 * 60),
    }).partial().optional(),
  }));
  if (b.timezone && !isValidTimeZone(b.timezone)) throw bad('Unknown time zone.');
  // Accent colours must stay readable: we always put the better of dark/white text on them and require AA for it.
  if (b.accent_color && Math.max(contrastRatio(b.accent_color, '#18181B'), contrastRatio(b.accent_color, '#FFFFFF')) < 4.5) throw bad('That colour does not have enough contrast for readable buttons. Choose a lighter or darker shade.');
  if (b.accent_color && contrastRatio(b.accent_color, '#FFFFFF') < 1.35) throw bad('That colour is too close to white — buttons would disappear on the page. Choose a stronger shade.');
  let phone: string | null | undefined = undefined;
  if (b.contact_phone !== undefined) {
    phone = b.contact_phone ? normalizePhone(b.contact_phone) : null;
    if (b.contact_phone && !phone) throw bad('Enter a valid phone number.');
  }
  const cur = orgSettings(o);
  const settings = b.settings ? {
    reminders: { ...cur.reminders, ...(b.settings.reminders ?? {}) },
    quiet_hours: { ...cur.quiet_hours, ...(b.settings.quiet_hours ?? {}) },
    default_link_ttl_hours: b.settings.default_link_ttl_hours ?? cur.default_link_ttl_hours,
  } : cur;
  await c.env.DB.prepare(`UPDATE organizations SET name = ?, timezone = ?, accent_color = ?, contact_email = ?, contact_phone = ?, email_display_name = ?, settings = ?, updated_at = ? WHERE id = ?`)
    .bind(b.name ?? o.name, b.timezone ?? o.timezone, (b.accent_color ?? o.accent_color).toUpperCase(), b.contact_email === undefined ? o.contact_email : b.contact_email || null,
      phone === undefined ? o.contact_phone : phone, b.email_display_name === undefined ? o.email_display_name : b.email_display_name || null, JSON.stringify(settings), Date.now(), o.id).run();
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: 'org.updated', data: Object.keys(b) });
  return c.json({ ok: true });
});

const LOGO_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
org.post('/logo', requireCap('org.manage'), async (c) => {
  const form = await c.req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) throw bad('Choose an image to upload.');
  const ext = LOGO_TYPES[file.type];
  if (!ext) throw bad('Logos must be PNG, JPEG or WebP.');
  if (file.size > 512 * 1024) throw bad('Logos must be smaller than 512 KB.');
  const o = c.get('org');
  const key = `${randomToken(18)}.${ext}`;
  await files(c.env).put(`logos/${key}`, await checkedBytes(file), { httpMetadata: { contentType: file.type, cacheControl: 'public, max-age=31536000, immutable' } });
  await c.env.DB.prepare('UPDATE organizations SET logo_key = ?, updated_at = ? WHERE id = ?').bind(key, Date.now(), o.id).run();
  if (o.logo_key) c.executionCtx.waitUntil(files(c.env).delete(`logos/${o.logo_key}`));
  return c.json({ logo_url: `/files/logo/${key}` });
});
org.delete('/logo', requireCap('org.manage'), async (c) => {
  const o = c.get('org');
  if (o.logo_key) await files(c.env).delete(`logos/${o.logo_key}`);
  await c.env.DB.prepare('UPDATE organizations SET logo_key = NULL WHERE id = ?').bind(o.id).run();
  return c.json({ ok: true });
});

// ── Team ──
org.get('/team', async (c) => {
  const o = c.get('org');
  const [members, invites] = await Promise.all([
    c.env.DB.prepare(`SELECT m.id, m.role, m.created_at, u.id AS user_id, u.name, u.email, u.last_login_at FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY m.created_at`).bind(o.id).all(),
    c.env.DB.prepare(`SELECT id, email, role, expires_at, created_at FROM team_invitations WHERE org_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC`).bind(o.id, Date.now()).all(),
  ]);
  return c.json({ members: members.results, invitations: invites.results });
});

org.post('/team/invitations', requireCap('team.manage'), async (c) => {
  const o = c.get('org'), u = c.get('user');
  const b = await body(c, z.object({ email, role: z.enum(['admin', 'member', 'viewer']) }));
  await rateLimit(c.env, `invite:${o.id}`, 30, 3600);
  const already = await c.env.DB.prepare('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND u.email = ?').bind(o.id, b.email).first();
  if (already) throw conflict('That person is already on your team.');
  const token = randomToken(24);
  const id = newId('inv');
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE team_invitations SET revoked_at = ? WHERE org_id = ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL').bind(Date.now(), o.id, b.email),
    c.env.DB.prepare('INSERT INTO team_invitations (id, org_id, email, role, token_hash, invited_by, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, o.id, b.email, b.role, await sha256Hex(token), u.id, Date.now() + 7 * 86400_000, Date.now()),
  ]);
  const url = `${c.env.APP_URL}/invite/${token}`;
  await sendEmail(c.env, { to: b.email, fromName: o.name, subject: `${u.name} invited you to ${o.name} on TaskBuzz`, text: `${u.name} invited you to join ${o.name} on TaskBuzz.\n\nAccept the invitation:\n${url}\n\nThis link expires in 7 days.` });
  await audit(c.env, { orgId: o.id, userId: u.id, action: 'team.invited', target: b.email, data: { role: b.role } });
  return c.json({ id, invite_url: url }, 201); // shown once so it can also be shared directly
});

org.delete('/team/invitations/:id', requireCap('team.manage'), async (c) => {
  await c.env.DB.prepare('UPDATE team_invitations SET revoked_at = ? WHERE id = ? AND org_id = ?').bind(Date.now(), c.req.param('id'), c.get('org').id).run();
  return c.json({ ok: true });
});

org.patch('/team/:membershipId', requireCap('team.manage'), async (c) => {
  const o = c.get('org');
  const b = await body(c, z.object({ role: z.enum(['owner', 'admin', 'member', 'viewer']) }));
  const m = await c.env.DB.prepare('SELECT * FROM memberships WHERE id = ? AND org_id = ?').bind(c.req.param('membershipId'), o.id).first<{ id: string; user_id: string; role: string }>();
  if (!m) throw notFound();
  if ((b.role === 'owner' || m.role === 'owner') && c.get('role') !== 'owner') throw forbidden('Only an owner can change ownership.');
  if (m.role === 'owner' && b.role !== 'owner') {
    const owners = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND role = 'owner'`).bind(o.id).first<{ n: number }>();
    if ((owners?.n ?? 0) <= 1) throw conflict('An organization needs at least one owner.');
  }
  await c.env.DB.prepare('UPDATE memberships SET role = ? WHERE id = ?').bind(b.role, m.id).run();
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: 'team.role_changed', target: m.user_id, data: { from: m.role, to: b.role } });
  return c.json({ ok: true });
});

org.delete('/team/:membershipId', async (c) => {
  const o = c.get('org');
  const m = await c.env.DB.prepare('SELECT * FROM memberships WHERE id = ? AND org_id = ?').bind(c.req.param('membershipId'), o.id).first<{ id: string; user_id: string; role: string }>();
  if (!m) throw notFound();
  const self = m.user_id === c.get('user').id;
  if (!self && !['owner', 'admin'].includes(c.get('role'))) throw forbidden();
  if (m.role === 'owner' && !self && c.get('role') !== 'owner') throw forbidden('Only an owner can remove an owner.');
  if (m.role === 'owner') {
    const owners = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND role = 'owner'`).bind(o.id).first<{ n: number }>();
    if ((owners?.n ?? 0) <= 1) throw conflict('An organization needs at least one owner.');
  }
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM memberships WHERE id = ?').bind(m.id),
    c.env.DB.prepare('UPDATE sessions SET current_org_id = NULL WHERE user_id = ? AND current_org_id = ?').bind(m.user_id, o.id),
  ]);
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: self ? 'team.left' : 'team.removed', target: m.user_id });
  return c.json({ ok: true });
});

// ── Personal notification preferences ──
org.get('/notifications', async (c) => {
  const row = await c.env.DB.prepare('SELECT prefs FROM notification_preferences WHERE org_id = ? AND user_id = ?').bind(c.get('org').id, c.get('user').id).first<{ prefs: string }>();
  const defaults = { job_accepted_email: true, job_unfilled_email: true, inbound_message_email: true, insurance_expiry_email: true };
  return c.json({ ...defaults, ...(row ? JSON.parse(row.prefs) : {}) });
});
org.put('/notifications', async (c) => {
  const b = await body(c, z.object({ job_accepted_email: z.boolean(), job_unfilled_email: z.boolean(), inbound_message_email: z.boolean(), insurance_expiry_email: z.boolean() }).partial());
  await c.env.DB.prepare(`INSERT INTO notification_preferences (org_id, user_id, prefs, updated_at) VALUES (?,?,?,?) ON CONFLICT(org_id, user_id) DO UPDATE SET prefs = json_patch(prefs, excluded.prefs), updated_at = excluded.updated_at`)
    .bind(c.get('org').id, c.get('user').id, JSON.stringify(b), Date.now()).run();
  return c.json({ ok: true });
});

// ── SMS templates (mandatory compliance language is enforced at send time regardless of what is saved) ──
org.get('/sms-templates', async (c) => {
  const rows = await c.env.DB.prepare('SELECT kind, body, org_id FROM sms_templates WHERE org_id = ? OR org_id IS NULL').bind(c.get('org').id).all<{ kind: string; body: string; org_id: string | null }>();
  return c.json(Object.entries(TEMPLATE_KINDS).map(([kind, t]) => {
    const custom = rows.results.find((r) => r.kind === kind && r.org_id);
    const global = rows.results.find((r) => r.kind === kind && !r.org_id);
    return { kind, label: t.label, variables: t.vars, default_body: global?.body ?? t.default, body: custom?.body ?? global?.body ?? t.default, customized: !!custom };
  }));
});
org.put('/sms-templates/:kind', requireCap('org.manage'), async (c) => {
  const kind = c.req.param('kind');
  if (!TEMPLATE_KINDS[kind]) throw notFound();
  const b = await body(c, z.object({ body: z.string().trim().max(600).nullable() }));
  const o = c.get('org');
  if (!b.body) {
    await c.env.DB.prepare('DELETE FROM sms_templates WHERE org_id = ? AND kind = ?').bind(o.id, kind).run();
    return c.json({ ok: true, body: TEMPLATE_KINDS[kind]!.default });
  }
  if (!b.body.includes(LINK_PLACEHOLDER)) throw bad('The template must include {link} so contractors can respond.');
  if (/https?:\/\/|www\.|bit\.ly|tinyurl/i.test(b.body.replace(LINK_PLACEHOLDER, ''))) throw bad('Templates cannot contain other links.');
  // Every text must say which business it is from, whatever else is edited.
  if (!b.body.includes('{org}')) throw bad('The template must include {org} so contractors can see which business the text is from.');
  const unknown = [...b.body.matchAll(/\{+\s*(\w+)\s*\}+/g)].filter((m) => m[0] !== `{${m[1]}}` || !TEMPLATE_KINDS[kind]!.vars.includes(m[1]!)).map((m) => m[0]);
  if (unknown.length) throw bad(`Unknown placeholder ${unknown[0]}. Use only: ${TEMPLATE_KINDS[kind]!.vars.map((v) => `{${v}}`).join(' ')}`);
  const final = withCompliance(b.body, { stopFooter: kind === 'job_notification' });
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sms_templates WHERE org_id = ? AND kind = ?').bind(o.id, kind),
    c.env.DB.prepare('INSERT INTO sms_templates (id, org_id, kind, body, updated_at) VALUES (?,?,?,?,?)').bind(newId('tpl'), o.id, kind, final, Date.now()),
  ]);
  return c.json({ ok: true, body: final });
});

// ── Billing & usage (read-only until pricing is finalised) ──
org.get('/billing', requireCap('billing.manage'), async (c) => {
  const o = c.get('org');
  const [sub, usage, counts] = await Promise.all([
    c.env.DB.prepare('SELECT plan, status, billing_interval, trial_ends_at, current_period_end, limits FROM subscriptions WHERE org_id = ?').bind(o.id).first<Record<string, unknown>>(),
    c.env.DB.prepare('SELECT period, metric, quantity FROM usage_records WHERE org_id = ? AND period >= ? ORDER BY period DESC').bind(o.id, period(Date.now() - 180 * 86400_000)).all(),
    c.env.DB.prepare(`SELECT (SELECT COUNT(*) FROM memberships WHERE org_id = ?1) AS team_members, (SELECT COUNT(*) FROM contractors WHERE org_id = ?1 AND archived_at IS NULL) AS contractors`).bind(o.id).first(),
  ]);
  return c.json({ subscription: sub ? { ...sub, limits: JSON.parse((sub.limits as string) || '{}') } : null, usage: usage.results, counts, current_period: period() });
});

// ── Compliance: what an owner needs to answer "who agreed to be texted, and how do we know?" ──
org.get('/compliance', async (c) => {
  const o = c.get('org');
  const since = Date.now() - 30 * 86400_000;
  const [counts, sources, recent] = await Promise.all([
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total, SUM(sms_consent = 'granted') AS granted, SUM(sms_consent = 'revoked') AS revoked, SUM(sms_consent = 'none') AS none,
              (SELECT COUNT(*) FROM messages WHERE org_id = ?1 AND direction = 'inbound' AND kind = 'opt_out' AND created_at >= ?2) AS opt_outs_30d,
              (SELECT COUNT(*) FROM messages WHERE org_id = ?1 AND status = 'skipped' AND created_at >= ?2) AS blocked_30d
       FROM contractors WHERE org_id = ?1 AND archived_at IS NULL`).bind(o.id, since).first(),
    c.env.DB.prepare(`SELECT s.source, COUNT(*) AS n FROM contractors c JOIN sms_consents s ON s.id = (SELECT id FROM sms_consents WHERE contractor_id = c.id ORDER BY created_at DESC, rowid DESC LIMIT 1)
                      WHERE c.org_id = ? AND c.archived_at IS NULL AND c.sms_consent = 'granted' GROUP BY s.source`).bind(o.id).all(),
    c.env.DB.prepare(`SELECT s.status, s.source, s.created_at, s.contractor_id, COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS name, (SELECT name FROM users WHERE id = s.recorded_by) AS recorded_by
                      FROM sms_consents s JOIN contractors c ON c.id = s.contractor_id WHERE s.org_id = ? ORDER BY s.created_at DESC LIMIT 15`).bind(o.id).all(),
  ]);
  return c.json({
    counts, granted_by_source: sources.results, recent: recent.results, consent_version: CONSENT_VERSION,
    sender: o.messaging_service_sid || o.sms_from_number ? 'dedicated' : 'shared',
    live_sms: c.env.SMS_PROVIDER === 'twilio',
  });
});
org.get('/consent-report.csv', requireCap('org.manage'), async (c) => {
  const o = c.get('org');
  const rows = await c.env.DB.prepare(
    `SELECT COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS name, s.phone, s.status, s.source, s.language_version, s.consent_text, s.ip, s.user_agent, s.created_at, (SELECT email FROM users WHERE id = s.recorded_by) AS recorded_by
     FROM sms_consents s JOIN contractors c ON c.id = s.contractor_id WHERE s.org_id = ? ORDER BY c.id, s.created_at`).bind(o.id).all<Record<string, string | number | null>>();
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: 'consent_report.exported' });
  const csv = toCsv([['Contractor', 'Phone', 'Event', 'Source', 'Consent wording version', 'Wording shown / staff attestation', 'IP address', 'Browser', 'Recorded by', 'When (UTC)'],
    ...rows.results.map((r) => [r.name, r.phone, r.status, r.source, r.language_version, r.consent_text, r.ip, r.user_agent, r.recorded_by, new Date(r.created_at as number).toISOString()])]);
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="sms-consent-report-${new Date().toISOString().slice(0, 10)}.csv"`, 'cache-control': 'no-store' } });
});

// ── Data export & organisation deletion ──
org.get('/export', requireCap('org.manage'), async (c) => {
  const o = c.get('org');
  await rateLimit(c.env, `export:${o.id}`, 10, 3600);
  const q = (sql: string) => c.env.DB.prepare(sql).bind(o.id).all();
  const smsTemplates = await c.env.DB.prepare('SELECT kind, body FROM sms_templates WHERE org_id = ?').bind(o.id).all();
  const team = await c.env.DB.prepare('SELECT u.name, u.email, m.role, m.created_at FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?').bind(o.id).all();
  const [contractors, categories, cc, jobs, recipients, assignments, messages, consents, templates] = await Promise.all([
    q('SELECT id, first_name, last_name, company, phone, email, specialties, service_areas, availability, preferred_contact, notes, insurance_status, insurance_expires_on, license_info, onboarding_status, sms_consent, is_active, archived_at, created_at FROM contractors WHERE org_id = ?'),
    q('SELECT id, name, archived_at FROM categories WHERE org_id = ?'),
    q('SELECT cc.contractor_id, cc.category_id FROM contractor_categories cc JOIN contractors c ON c.id = cc.contractor_id WHERE c.org_id = ?'),
    q('SELECT * FROM jobs WHERE org_id = ?'),
    q('SELECT id, job_id, contractor_id, response_status, responded_at, quote_amount_cents, quote_note, created_at FROM job_recipients WHERE org_id = ?'),
    q('SELECT id, job_id, contractor_id, status, source, created_at, canceled_at FROM job_assignments WHERE org_id = ?'),
    q('SELECT id, contractor_id, job_id, direction, kind, body, status, created_at, sent_at, delivered_at FROM messages WHERE org_id = ?'),
    q('SELECT s.contractor_id, s.phone, s.status, s.source, s.language_version, s.consent_text, s.ip, s.user_agent, (SELECT email FROM users WHERE id = s.recorded_by) AS recorded_by, s.created_at FROM sms_consents s WHERE s.org_id = ?'),
    q('SELECT id, name, data FROM job_templates WHERE org_id = ?'),
  ]);
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: 'org.exported' });
  const data = { exported_at: new Date().toISOString(), organization: publicOrg(o), team: team.results, contractors: contractors.results, categories: categories.results, contractor_categories: cc.results, jobs: jobs.results, job_recipients: recipients.results, job_assignments: assignments.results, messages: messages.results, sms_consents: consents.results, job_templates: templates.results, message_templates: smsTemplates.results, note: 'Timestamps ending in _at are milliseconds since 1970-01-01 UTC.' };
  return new Response(JSON.stringify(data, null, 2), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="taskbuzz-export-${new Date().toISOString().slice(0, 10)}.json"`, 'cache-control': 'no-store' } });
});

/** Soft-delete: access stops immediately; rows are purged by the documented retention procedure (SECURITY.md). */
org.delete('/', requireCap('org.delete'), async (c) => {
  const o = c.get('org');
  const b = await body(c, z.object({ confirm_name: z.string() }));
  if (b.confirm_name.trim() !== o.name) throw bad('Type the organization name exactly to confirm.');
  const t = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE organizations SET status = 'deleted', updated_at = ? WHERE id = ?`).bind(t, o.id),
    c.env.DB.prepare(`UPDATE scheduled_tasks SET status = 'canceled' WHERE org_id = ? AND status = 'pending'`).bind(o.id),
    c.env.DB.prepare(`UPDATE messages SET status = 'canceled', status_detail = 'organization_deleted' WHERE org_id = ? AND status = 'queued'`).bind(o.id),
    c.env.DB.prepare('UPDATE sessions SET current_org_id = NULL WHERE current_org_id = ?').bind(o.id),
  ]);
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: 'org.deleted' });
  return c.json({ ok: true });
});

