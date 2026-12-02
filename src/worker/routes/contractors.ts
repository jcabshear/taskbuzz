import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, Env, OrgRow } from '../env';
import { assertCap, audit, requireCap, requireOrg } from '../lib/auth';
import { bad, conflict, csvList, deriveToken, escapeLike, localDate, newId, normalizePhone, notFound, orgSettings, senderKey, sha256Hex, files } from '../lib/util';
import { body, date, idList, optStr, pageParams, parseCsv, str, toCsv } from '../lib/validate';
import { activityStmt } from '../services/activity';
import { sendEmail } from '../services/email';
import { enqueue, optInConfirmStmt } from '../services/outbox';
import { scheduleTaskStmt } from '../services/tasks';

export const contractors = new Hono<AppEnv>();
contractors.use('*', requireOrg);

const contractorFields = z.object({
  first_name: str(80), last_name: str(80), company: str(120),
  phone: z.string().trim().max(30).nullable(), email: z.string().trim().toLowerCase().email('must be a valid email').max(254).nullable().or(z.literal('')),
  specialties: str(500), service_areas: str(500),
  availability: z.enum(['available', 'unavailable']), availability_note: str(200),
  preferred_contact: z.enum(['sms', 'email', 'phone']), notes: str(4000),
  insurance_status: z.enum(['unknown', 'insured', 'not_insured', 'expired']), insurance_expires_on: date.nullable().or(z.literal('')),
  license_info: str(300), is_active: z.boolean(), is_preferred: z.boolean(), preferred_category_ids: idList,
  category_ids: idList,
}).partial();

const normAreas = (s: string | undefined) => (s === undefined ? undefined : csvList(s).join(', '));

async function setCategories(env: Env, orgId: string, contractorId: string, categoryIds: string[]): Promise<D1PreparedStatement[]> {
  const keep = [...new Set(categoryIds)];
  // Remove only what was deselected, so a category that stays keeps its "preferred" star.
  const stmts = [keep.length
    ? env.DB.prepare(`DELETE FROM contractor_categories WHERE contractor_id = ? AND category_id NOT IN (${keep.map(() => '?').join(',')})`).bind(contractorId, ...keep)
    : env.DB.prepare('DELETE FROM contractor_categories WHERE contractor_id = ?').bind(contractorId)];
  // The sub-select guarantees a category from another organisation can never be attached.
  for (const cid of [...new Set(categoryIds)]) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO contractor_categories (contractor_id, category_id) SELECT ?, id FROM categories WHERE id = ? AND org_id = ? AND archived_at IS NULL').bind(contractorId, cid, orgId));
  return stmts;
}

function preferredCategoryStmts(env: Env, orgId: string, contractorId: string, ids: string[] | undefined): D1PreparedStatement[] {
  if (ids === undefined) return [];
  const scope = 'contractor_id = ?1 AND contractor_id IN (SELECT id FROM contractors WHERE org_id = ?2)';
  const stmts = [env.DB.prepare(`UPDATE contractor_categories SET is_preferred = 0 WHERE ${scope}`).bind(contractorId, orgId)];
  const set = [...new Set(ids)];
  if (set.length) stmts.push(env.DB.prepare(`UPDATE contractor_categories SET is_preferred = 1 WHERE ${scope} AND category_id IN (${set.map((_, i) => `?${i + 3}`).join(',')})`).bind(contractorId, orgId, ...set));
  return stmts;
}

/** Derived display status. The underlying dimensions stay independent in storage. */
const STATUS_SQL = `CASE
  WHEN c.archived_at IS NOT NULL THEN 'archived'
  WHEN c.is_active = 0 THEN 'inactive'
  WHEN c.sms_consent = 'revoked' OR EXISTS (SELECT 1 FROM sms_suppressions s WHERE s.phone = c.phone AND s.sender_key = ?2) THEN 'opted_out'
  WHEN c.onboarding_status = 'invited' THEN 'pending_onboarding'
  WHEN c.sms_consent <> 'granted' THEN 'pending_invitation'
  WHEN c.availability = 'unavailable' THEN 'unavailable'
  ELSE 'active' END`;

contractors.get('/', async (c) => {
  const o = c.get('org');
  const { page, size, offset } = pageParams(c);
  const where = ['c.org_id = ?1', '?2 = ?2']; // ?2 (sender key) is used by STATUS_SQL; keep it referenced in the COUNT query too
  const binds: unknown[] = [o.id, senderKey(o)];
  const add = (v: unknown) => { binds.push(v); return `?${binds.length}`; };
  const q = c.req.query('q')?.trim();
  if (q) {
    const like = add(`%${escapeLike(q)}%`);
    const digits = q.replace(/\D/g, '');
    const phoneLike = digits.length >= 3 ? ` OR c.phone LIKE ${add(`%${digits}%`)}` : '';
    where.push(`(c.first_name || ' ' || c.last_name LIKE ${like} ESCAPE '\\' OR c.company LIKE ${like} ESCAPE '\\' OR c.email LIKE ${like} ESCAPE '\\'${phoneLike})`);
  }
  const cat = c.req.query('category');
  if (cat) where.push(`EXISTS (SELECT 1 FROM contractor_categories cc WHERE cc.contractor_id = c.id AND cc.category_id = ${add(cat)})`);
  // Preferred = starred overall, or starred for the category being viewed (or for any category when none is chosen).
  if (c.req.query('preferred') === '1') where.push(`(c.is_preferred = 1 OR EXISTS (SELECT 1 FROM contractor_categories pc WHERE pc.contractor_id = c.id AND pc.is_preferred = 1${cat ? ` AND pc.category_id = ${add(cat)}` : ''}))`);
  const avail = c.req.query('availability');
  if (avail === 'available' || avail === 'unavailable') where.push(`c.availability = ${add(avail)}`);
  const area = c.req.query('area')?.trim();
  if (area) where.push(`c.service_areas LIKE ${add(`%${escapeLike(area)}%`)} ESCAPE '\\'`);
  const ins = c.req.query('insurance');
  if (ins === 'expiring') where.push(`c.insurance_expires_on IS NOT NULL AND c.insurance_expires_on <= ${add(localDate(Date.now() + 30 * 86400_000, o.timezone))}`);
  else if (ins) where.push(`c.insurance_status = ${add(ins)}`);
  const status = c.req.query('status');
  if (status === 'archived') where.push('c.archived_at IS NOT NULL');
  else {
    where.push('c.archived_at IS NULL');
    if (status) where.push(`${STATUS_SQL} = ${add(status)}`);
  }
  const sort = { name: 'c.first_name COLLATE NOCASE, c.last_name COLLATE NOCASE', recent: 'c.created_at DESC', activity: 'c.last_active_at DESC NULLS LAST', performance: 'accepted DESC, invited DESC', preferred: 'c.is_preferred DESC, c.first_name COLLATE NOCASE, c.last_name COLLATE NOCASE' }[c.req.query('sort') ?? 'name'] ?? 'c.first_name COLLATE NOCASE';
  const sql = `FROM contractors c WHERE ${where.join(' AND ')}`;
  const [rows, total] = await Promise.all([
    c.env.DB.prepare(
      `SELECT c.id, c.first_name, c.last_name, c.company, c.phone, c.email, c.service_areas, c.availability, c.insurance_status, c.insurance_expires_on,
              c.onboarding_status, c.sms_consent, c.is_active, c.is_preferred, c.archived_at, c.last_active_at, c.created_at, ${STATUS_SQL} AS status,
              (SELECT json_group_array(json_object('id', k.id, 'name', k.name, 'preferred', cc.is_preferred)) FROM contractor_categories cc JOIN categories k ON k.id = cc.category_id WHERE cc.contractor_id = c.id AND k.archived_at IS NULL) AS categories,
              (SELECT COUNT(*) FROM job_recipients r WHERE r.contractor_id = c.id AND r.wave > 0) AS invited,
              (SELECT COUNT(*) FROM job_assignments a WHERE a.contractor_id = c.id AND a.status <> 'canceled') AS accepted
       ${sql} ORDER BY ${sort} LIMIT ${size} OFFSET ${offset}`).bind(...binds).all<Record<string, unknown>>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n ${sql}`).bind(...binds).first<{ n: number }>(),
  ]);
  return c.json({ items: rows.results.map((r) => ({ ...r, categories: JSON.parse((r.categories as string) || '[]') })), total: total?.n ?? 0, page, page_size: size });
});

contractors.get('/export', requireCap('contractors.write'), async (c) => {
  const o = c.get('org');
  const rows = await c.env.DB.prepare(
    `SELECT c.*, ${STATUS_SQL} AS status, (SELECT group_concat(k.name, '; ') FROM contractor_categories cc JOIN categories k ON k.id = cc.category_id WHERE cc.contractor_id = c.id) AS cats
     FROM contractors c WHERE c.org_id = ?1 ORDER BY c.first_name, c.last_name`).bind(o.id, senderKey(o)).all<Record<string, string | number | null>>();
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: 'contractors.exported', data: { count: rows.results.length } });
  const header = ['First name', 'Last name', 'Company', 'Phone', 'Email', 'Preferred', 'Categories', 'Specialties', 'Service areas', 'Availability', 'Status', 'SMS consent', 'Insurance', 'Insurance expires', 'License', 'Notes', 'Added'];
  const csv = toCsv([header, ...rows.results.map((r) => [r.first_name, r.last_name, r.company, r.phone, r.email, r.is_preferred ? 'yes' : '', r.cats, r.specialties, r.service_areas, r.availability, r.status, r.sms_consent, r.insurance_status, r.insurance_expires_on, r.license_info, r.notes, new Date(r.created_at as number).toISOString().slice(0, 10)])]);
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="contractors-${new Date().toISOString().slice(0, 10)}.csv"`, 'cache-control': 'no-store' } });
});

/** Potential duplicates: same email, or same name with different numbers. (Same phone is already impossible.) */
contractors.get('/duplicates', async (c) => {
  const o = c.get('org');
  const rows = await c.env.DB.prepare(
    `SELECT a.id AS a_id, a.first_name AS a_first, a.last_name AS a_last, a.phone AS a_phone, a.email AS a_email, a.company AS a_company,
            b.id AS b_id, b.first_name AS b_first, b.last_name AS b_last, b.phone AS b_phone, b.email AS b_email, b.company AS b_company,
            CASE WHEN a.email IS NOT NULL AND a.email <> '' AND lower(a.email) = lower(b.email) THEN 'Same email' ELSE 'Same name' END AS reason
     FROM contractors a JOIN contractors b ON b.org_id = a.org_id AND a.id < b.id
     WHERE a.org_id = ? AND a.archived_at IS NULL AND b.archived_at IS NULL AND (
       (a.email IS NOT NULL AND a.email <> '' AND lower(a.email) = lower(b.email))
       OR (a.first_name <> '' AND lower(a.first_name) = lower(b.first_name) AND lower(a.last_name) = lower(b.last_name))
     ) LIMIT 100`).bind(o.id).all();
  return c.json(rows.results);
});

async function insertContractor(env: Env, org: OrgRow, userId: string | null, f: z.infer<typeof contractorFields>, source: string): Promise<string> {
  const phone = f.phone ? normalizePhone(f.phone) : null;
  if (f.phone && !phone) throw bad('Enter a valid 10-digit mobile number.');
  if (!f.first_name && !f.last_name && !f.company) throw bad('Enter a name or company.');
  if (phone) {
    const dup = await env.DB.prepare('SELECT id, first_name, last_name FROM contractors WHERE org_id = ? AND phone = ? AND archived_at IS NULL').bind(org.id, phone).first<{ id: string; first_name: string; last_name: string }>();
    if (dup) throw conflict(`${`${dup.first_name} ${dup.last_name}`.trim() || 'Another contractor'} already has this phone number.`, 'duplicate_phone');
  }
  const id = newId('ctr');
  const t = Date.now();
  await env.DB.batch([
    // sms_consent is always 'none' here: adding someone to the directory is never consent to text them.
    env.DB.prepare(
      `INSERT INTO contractors (id, org_id, first_name, last_name, company, phone, email, specialties, service_areas, availability, availability_note, preferred_contact, notes,
         insurance_status, insurance_expires_on, license_info, is_active, is_preferred, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id, org.id, f.first_name ?? '', f.last_name ?? '', f.company ?? '', phone, f.email || null, f.specialties ?? '', normAreas(f.service_areas) ?? '', f.availability ?? 'available', f.availability_note ?? '',
        f.preferred_contact ?? 'sms', f.notes ?? '', f.insurance_status ?? 'unknown', f.insurance_expires_on || null, f.license_info ?? '', f.is_active === false ? 0 : 1, f.is_preferred ? 1 : 0, t, t),
    ...(await setCategories(env, org.id, id, f.category_ids ?? [])).slice(1),
    ...preferredCategoryStmts(env, org.id, id, f.preferred_category_ids),
    activityStmt(env, { orgId: org.id, contractorId: id, actorType: userId ? 'user' : 'system', actorId: userId, action: 'contractor.created', summary: `Added to the directory (${source})`, at: t }),
  ]);
  return id;
}

contractors.post('/', requireCap('contractors.write'), async (c) => {
  const b = await body(c, contractorFields);
  const id = await insertContractor(c.env, c.get('org'), c.get('user').id, b, 'manually');
  return c.json({ id }, 201);
});

const normHeader = (h: string) => h.toLowerCase().replace(/\(s\)/g, 's').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const HEADER_ALIASES: Record<string, string> = {
  'vendor name': 'name', vendor: 'name', 'contractor name': 'name', contractor: 'name', contact: 'name', 'contact name': 'name', 'cell phone': 'phone', 'mobile phone': 'phone', 'mobile number': 'phone', 'phone no': 'phone', tel: 'phone',
  trades: 'categories', 'service type': 'categories', type: 'categories', 'coi expiry': 'insurance_expires_on', 'coi expiration': 'insurance_expires_on', 'coi expires': 'insurance_expires_on', coi: 'insurance_expires_on', comments: 'notes',
  'first name': 'first_name', first: 'first_name', firstname: 'first_name', 'last name': 'last_name', last: 'last_name', lastname: 'last_name', name: 'name', 'full name': 'name',
  company: 'company', 'company name': 'company', business: 'company', phone: 'phone', 'phone number': 'phone', mobile: 'phone', cell: 'phone', email: 'email', 'email address': 'email',
  category: 'categories', categories: 'categories', 'service categories': 'categories', services: 'categories', trade: 'categories', specialties: 'specialties', specialty: 'specialties',
  'service areas': 'service_areas', 'service area': 'service_areas', areas: 'service_areas', area: 'service_areas', city: 'service_areas', notes: 'notes', note: 'notes',
  preferred: 'is_preferred', 'preferred vendor': 'is_preferred', 'preferred contractor': 'is_preferred', favorite: 'is_preferred', favourite: 'is_preferred', star: 'is_preferred',
  license: 'license_info', 'license number': 'license_info', insurance: 'insurance_status', insured: 'insurance_status',
  zip: 'service_areas', 'zip code': 'service_areas', 'postal code': 'service_areas', zips: 'service_areas', county: 'service_areas', state: 'service_areas',
  'insurance expiry': 'insurance_expires_on', 'insurance expires': 'insurance_expires_on', 'insurance expiration': 'insurance_expires_on', 'policy expiry': 'insurance_expires_on',
};

/** CSV import. `dry_run` returns exactly what would happen. Imported contractors never receive SMS consent. */
contractors.post('/import', requireCap('contractors.write'), async (c) => {
  const o = c.get('org');
  const b = await body(c, z.object({ csv: z.string().max(2_000_000), dry_run: z.boolean().default(false), create_categories: z.boolean().default(true), mapping: z.record(z.string(), z.string().nullable()).optional() }));
  const parsed = parseCsv(b.csv, true);
  const lineOf = parsed.map((_, i) => i + 1).filter((_, i) => parsed[i]!.some((f) => f.trim() !== ''));   // spreadsheet line of each non-blank row
  const rows = parsed.filter((r) => r.some((f) => f.trim() !== ''));
  if (rows.length < 2) throw bad('The file needs a header row and at least one contractor.');
  if (rows.length > 2001) throw bad('Import up to 2,000 contractors at a time.');
  const FIELDS = new Set(Object.values(HEADER_ALIASES));
  // An explicit mapping from the review screen wins over our guess; '' / null means "ignore this column".
  const header = rows[0]!.map((h) => { const m = b.mapping?.[h.trim()]; if (m !== undefined) return m && FIELDS.has(m) ? m : null; return HEADER_ALIASES[normHeader(h)] ?? null; });
  // On a preview we always continue, so the reviewer can map columns by hand; an actual import needs something to identify people by.
  if (!b.dry_run && !header.some((h) => h === 'phone' || h === 'name' || h === 'first_name' || h === 'company' || h === 'email')) throw bad('Choose which column holds the name, phone or email.');
  const [existing, cats] = await Promise.all([
    c.env.DB.prepare('SELECT phone FROM contractors WHERE org_id = ? AND archived_at IS NULL AND phone IS NOT NULL').bind(o.id).all<{ phone: string }>(),
    c.env.DB.prepare('SELECT id, name FROM categories WHERE org_id = ? AND archived_at IS NULL').bind(o.id).all<{ id: string; name: string }>(),
  ]);
  const phones = new Set(existing.results.map((r) => r.phone));
  const inFile = new Set<string>();
  const ignored = rows[0]!.map((h, i) => (header[i] ? null : h.trim())).filter(Boolean) as string[];
  const isoDate = (v: string | undefined): string | null => { if (!v) return null; const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v.trim()) ; if (m) return `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`; const u = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v.trim()); return u ? `${u[3]}-${u[1]!.padStart(2, '0')}-${u[2]!.padStart(2, '0')}` : null; };
  const catByName = new Map(cats.results.map((k) => [k.name.toLowerCase(), k.id]));
  const report: { row: number; status: 'create' | 'skip'; reason?: string; name: string }[] = [];
  const stmts: D1PreparedStatement[] = [];
  const newCats: string[] = [];
  const t = Date.now();
  rows.slice(1).forEach((cells, i) => {
    const rec: Record<string, string> = {};
    header.forEach((h, idx) => { if (h && cells[idx]?.trim()) rec[h] = rec[h] ? `${rec[h]}, ${cells[idx]!.trim()}` : cells[idx]!.trim(); });
    if (rec.name && !rec.first_name) { const parts = rec.name.split(/\s+/); rec.first_name = parts[0] ?? ''; rec.last_name = parts.slice(1).join(' '); }
    const name = `${rec.first_name ?? ''} ${rec.last_name ?? ''}`.trim() || rec.company || '';
    const rowNo = lineOf[i + 1] ?? i + 2;
    if (!name) return void report.push({ row: rowNo, status: 'skip', reason: 'No name or company', name: '' });
    const phone = rec.phone ? normalizePhone(rec.phone) : null;
    if (rec.phone && !phone) return void report.push({ row: rowNo, status: 'skip', reason: `Invalid phone number "${rec.phone}"`, name });
    if (phone && inFile.has(phone)) return void report.push({ row: rowNo, status: 'skip', reason: 'Same phone number as an earlier row in this file', name });
    if (phone && phones.has(phone)) return void report.push({ row: rowNo, status: 'skip', reason: 'Phone number already in your directory', name });
    if (rec.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rec.email)) return void report.push({ row: rowNo, status: 'skip', reason: `Invalid email "${rec.email}"`, name });
    if (phone) { phones.add(phone); inFile.add(phone); }
    report.push({ row: rowNo, status: 'create', name });
    const id = newId('ctr');
    const expires = isoDate(rec.insurance_expires_on);
    const ins = /^(y|yes|true|insured)$/i.test(rec.insurance_status ?? '') || expires ? 'insured' : /^(n|no|false)$/i.test(rec.insurance_status ?? '') ? 'not_insured' : 'unknown';
    stmts.push(c.env.DB.prepare(`INSERT INTO contractors (id, org_id, first_name, last_name, company, phone, email, specialties, service_areas, notes, license_info, insurance_status, insurance_expires_on, is_preferred, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id, o.id, (rec.first_name ?? '').slice(0, 80), (rec.last_name ?? '').slice(0, 80), (rec.company ?? '').slice(0, 120), phone, rec.email?.toLowerCase() ?? null, (rec.specialties ?? '').slice(0, 500), csvList(rec.service_areas).join(', ').slice(0, 500), (rec.notes ?? '').slice(0, 4000), (rec.license_info ?? '').slice(0, 300), ins, expires, /^(y|yes|true|x|1|preferred|\u2605|\*)$/i.test((rec.is_preferred ?? '').trim()) ? 1 : 0, t, t));
    for (const raw of (rec.categories ?? '').split(/[;,|/&]| and /i).map((x) => x.trim()).filter(Boolean)) {
      let cid = catByName.get(raw.toLowerCase());
      if (!cid) {
        // "Staging" → "Home staging", "Plumber" → "Plumbing": use an existing category when exactly one clearly matches.
        const stem = raw.toLowerCase().replace(/(ing|er|ers|s)$/, '');
        const near = [...catByName.keys()].filter((k) => stem.length >= 4 && k.split(/\s+/).some((w) => w.replace(/(ing|er|ers|s)$/, '') === stem));
        if (near.length === 1) cid = catByName.get(near[0]!);
      }
      if (!cid && b.create_categories) {
        cid = newId('cat');
        catByName.set(raw.toLowerCase(), cid);
        newCats.push(raw);
        stmts.unshift(c.env.DB.prepare('INSERT INTO categories (id, org_id, name, created_at) VALUES (?,?,?,?)').bind(cid, o.id, raw.slice(0, 80), t));
      }
      if (cid) stmts.push(c.env.DB.prepare('INSERT OR IGNORE INTO contractor_categories (contractor_id, category_id) VALUES (?,?)').bind(id, cid));
    }
  });
  const created = report.filter((r) => r.status === 'create').length;
  if (!b.dry_run && created) {
    for (let i = 0; i < stmts.length; i += 90) await c.env.DB.batch(stmts.slice(i, i + 90));
    await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: 'contractors.imported', data: { created } });
  }
  return c.json({ dry_run: b.dry_run, created, skipped: report.length - created, new_categories: newCats, rows: report.filter((r) => r.status === 'skip').slice(0, 200), columns_recognized: header.filter(Boolean), columns_ignored: ignored, columns: rows[0]!.map((h, i) => ({ header: h.trim(), field: header[i], sample: rows[1]?.[i]?.trim() ?? '' })) });
});

contractors.post('/bulk', requireCap('contractors.write'), async (c) => {
  const o = c.get('org');
  const b = await body(c, z.object({ ids: idList.min(1).max(500), action: z.enum(['add_categories', 'remove_categories', 'archive', 'unarchive', 'set_available', 'set_unavailable', 'set_preferred', 'unset_preferred']), category_ids: idList.optional() }));
  const t = Date.now();
  const stmts: D1PreparedStatement[] = [];
  const ph = b.ids.map(() => '?').join(',');
  if (b.action === 'add_categories' || b.action === 'remove_categories') {
    if (!b.category_ids?.length) throw bad('Choose at least one category.');
    for (const cat of b.category_ids) {
      for (const id of b.ids) {
        stmts.push(b.action === 'add_categories'
          ? c.env.DB.prepare(`INSERT OR IGNORE INTO contractor_categories (contractor_id, category_id) SELECT c.id, k.id FROM contractors c, categories k WHERE c.id = ?1 AND c.org_id = ?3 AND k.id = ?2 AND k.org_id = ?3`).bind(id, cat, o.id)
          : c.env.DB.prepare(`DELETE FROM contractor_categories WHERE contractor_id = ? AND category_id = ? AND contractor_id IN (SELECT id FROM contractors WHERE org_id = ?)`).bind(id, cat, o.id));
      }
    }
  } else {
    const set = { archive: 'archived_at = ?', unarchive: 'archived_at = NULL', set_available: `availability = 'available'`, set_unavailable: `availability = 'unavailable'`, set_preferred: 'is_preferred = 1', unset_preferred: 'is_preferred = 0' }[b.action];
    if (b.action === 'unarchive') {
      // Restoring must not create two live contractors with one phone number.
      const clash = await c.env.DB.prepare(`SELECT 1 FROM contractors a JOIN contractors x ON x.org_id = a.org_id AND x.phone = a.phone AND x.archived_at IS NULL AND x.id <> a.id WHERE a.org_id = ? AND a.id IN (${ph})`).bind(o.id, ...b.ids).first();
      if (clash) throw conflict('Another active contractor already uses one of those phone numbers.');
    }
    stmts.push(b.action === 'archive'
      ? c.env.DB.prepare(`UPDATE contractors SET ${set}, updated_at = ? WHERE org_id = ? AND id IN (${ph})`).bind(t, t, o.id, ...b.ids)
      : c.env.DB.prepare(`UPDATE contractors SET ${set}, updated_at = ? WHERE org_id = ? AND id IN (${ph})`).bind(t, o.id, ...b.ids));
  }
  for (let i = 0; i < stmts.length; i += 90) await c.env.DB.batch(stmts.slice(i, i + 90));
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: `contractors.bulk_${b.action}`, data: { count: b.ids.length } });
  return c.json({ ok: true, count: b.ids.length });
});

async function loadContractor(env: Env, org: OrgRow, id: string) {
  const row = await env.DB.prepare(`SELECT c.*, ${STATUS_SQL} AS status FROM contractors c WHERE c.org_id = ?1 AND c.id = ?3`).bind(org.id, senderKey(org), id).first<Record<string, unknown>>();
  if (!row) throw notFound('Contractor not found');
  return row;
}

contractors.get('/:id', async (c) => {
  const o = c.get('org'), id = c.req.param('id');
  const row = await loadContractor(c.env, o, id);
  const [cats, consents, docs, jobs, activity, stats] = await Promise.all([
    c.env.DB.prepare('SELECT k.id, k.name, cc.is_preferred AS preferred FROM contractor_categories cc JOIN categories k ON k.id = cc.category_id WHERE cc.contractor_id = ? AND k.archived_at IS NULL ORDER BY k.name').bind(id).all(),
    c.env.DB.prepare('SELECT status, source, language_version, consent_text, created_at FROM sms_consents WHERE contractor_id = ? AND org_id = ? ORDER BY created_at DESC LIMIT 20').bind(id, o.id).all(),
    c.env.DB.prepare('SELECT id, kind, filename, size, expires_on, created_at FROM contractor_documents WHERE contractor_id = ? AND org_id = ? ORDER BY created_at DESC').bind(id, o.id).all(),
    c.env.DB.prepare(
      `SELECT j.id, j.title, j.status, j.scheduled_date, j.scheduled_time, j.schedule_type, j.scheduled_end_date, r.response_status, r.responded_at, r.created_at AS invited_at,
              (SELECT a.status FROM job_assignments a WHERE a.job_id = j.id AND a.contractor_id = r.contractor_id ORDER BY a.created_at DESC LIMIT 1) AS assignment_status
       FROM job_recipients r JOIN jobs j ON j.id = r.job_id WHERE r.contractor_id = ? AND r.org_id = ? ORDER BY r.created_at DESC LIMIT 50`).bind(id, o.id).all(),
    c.env.DB.prepare('SELECT action, summary, actor_type, job_id, created_at FROM activity_logs WHERE contractor_id = ? AND org_id = ? ORDER BY created_at DESC LIMIT 40').bind(id, o.id).all(),
    c.env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM job_recipients WHERE contractor_id = ?1 AND wave > 0) AS invited,
              (SELECT COUNT(*) FROM job_recipients WHERE contractor_id = ?1 AND response_status <> 'pending') AS responded,
              (SELECT COUNT(*) FROM job_recipients WHERE contractor_id = ?1 AND response_status = 'declined') AS declined,
              (SELECT COUNT(*) FROM job_assignments WHERE contractor_id = ?1 AND status <> 'canceled') AS accepted,
              (SELECT COUNT(*) FROM job_assignments a JOIN jobs j ON j.id = a.job_id WHERE a.contractor_id = ?1 AND a.status <> 'canceled' AND j.status = 'completed') AS completed,
              (SELECT COUNT(*) FROM job_assignments WHERE contractor_id = ?1 AND status = 'canceled' AND canceled_by = 'contractor') AS withdrawn,
              (SELECT AVG(responded_at - created_at) FROM job_recipients WHERE contractor_id = ?1 AND responded_at IS NOT NULL AND wave > 0) AS avg_response_ms`).bind(id).first(),
  ]);
  const { profile_token_hash: _h, ...safe } = row;
  return c.json({ ...safe, categories: cats.results, consents: consents.results, documents: docs.results, jobs: jobs.results, activity: activity.results, stats });
});

contractors.patch('/:id', requireCap('contractors.write'), async (c) => {
  const o = c.get('org'), id = c.req.param('id');
  const cur = await loadContractor(c.env, o, id);
  const b = await body(c, contractorFields);
  const t = Date.now();
  const stmts: D1PreparedStatement[] = [];
  let phone = cur.phone as string | null;
  if (b.phone !== undefined) {
    phone = b.phone ? normalizePhone(b.phone) : null;
    if (b.phone && !phone) throw bad('Enter a valid 10-digit mobile number.');
    if (phone && phone !== cur.phone) {
      const dup = await c.env.DB.prepare('SELECT 1 FROM contractors WHERE org_id = ? AND phone = ? AND archived_at IS NULL AND id <> ?').bind(o.id, phone, id).first();
      if (dup) throw conflict('Another contractor already has this phone number.', 'duplicate_phone');
    }
    // Consent belongs to a phone number. A new number has not consented to anything.
    if (phone !== cur.phone && cur.sms_consent === 'granted') {
      stmts.push(c.env.DB.prepare(`INSERT INTO sms_consents (id, org_id, contractor_id, phone, status, source, recorded_by, created_at) VALUES (?,?,?,?,'revoked','phone_changed',?,?)`).bind(newId('con'), o.id, id, (cur.phone as string) ?? '', c.get('user').id, t));
      stmts.push(c.env.DB.prepare(`UPDATE contractors SET sms_consent = 'none' WHERE id = ?`).bind(id));
      stmts.push(activityStmt(c.env, { orgId: o.id, contractorId: id, actorType: 'user', actorId: c.get('user').id, action: 'contractor.phone_changed', summary: 'Phone number changed — SMS consent must be collected again', at: t }));
    }
  }
  const cols: Record<string, unknown> = {
    first_name: b.first_name, last_name: b.last_name, company: b.company, email: b.email === undefined ? undefined : b.email || null, specialties: b.specialties, service_areas: normAreas(b.service_areas),
    availability: b.availability, availability_note: b.availability_note, preferred_contact: b.preferred_contact, notes: b.notes, insurance_status: b.insurance_status,
    insurance_expires_on: b.insurance_expires_on === undefined ? undefined : b.insurance_expires_on || null, license_info: b.license_info, is_active: b.is_active === undefined ? undefined : b.is_active ? 1 : 0, is_preferred: b.is_preferred === undefined ? undefined : b.is_preferred ? 1 : 0,
    phone: b.phone === undefined ? undefined : phone,
  };
  const entries = Object.entries(cols).filter(([, v]) => v !== undefined);
  if (entries.length) stmts.unshift(c.env.DB.prepare(`UPDATE contractors SET ${entries.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND org_id = ?`).bind(...entries.map(([, v]) => v), t, id, o.id));
  if (b.category_ids) stmts.push(...(await setCategories(c.env, o.id, id, b.category_ids)));
  stmts.push(...preferredCategoryStmts(c.env, o.id, id, b.preferred_category_ids));
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

contractors.post('/:id/archive', requireCap('contractors.write'), async (c) => {
  const o = c.get('org'), id = c.req.param('id');
  await loadContractor(c.env, o, id);
  const b = await body(c, z.object({ archived: z.boolean() }));
  if (!b.archived) {
    const clash = await c.env.DB.prepare(`SELECT 1 FROM contractors a JOIN contractors x ON x.org_id = a.org_id AND x.phone = a.phone AND x.archived_at IS NULL AND x.id <> a.id WHERE a.id = ?`).bind(id).first();
    if (clash) throw conflict('Another active contractor already uses this phone number.');
  }
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE contractors SET archived_at = ?, updated_at = ? WHERE id = ? AND org_id = ?').bind(b.archived ? Date.now() : null, Date.now(), id, o.id),
    activityStmt(c.env, { orgId: o.id, contractorId: id, actorType: 'user', actorId: c.get('user').id, action: b.archived ? 'contractor.archived' : 'contractor.restored', summary: b.archived ? 'Archived' : 'Restored from archive' }),
  ]);
  return c.json({ ok: true });
});

/**
 * Staff-recorded consent. Granting requires an explicit attestation of how consent was obtained, which is stored.
 * A number that texted STOP can only be re-enabled by the contractor (START, or their own profile page).
 */
contractors.post('/:id/consent', requireCap('contractors.write'), async (c) => {
  const o = c.get('org'), id = c.req.param('id');
  const cur = await loadContractor(c.env, o, id);
  const b = await body(c, z.object({ status: z.enum(['granted', 'revoked']), attestation: optStr(500), consent_date: date.optional() }));
  // Vouching for someone's consent is a compliance decision: owners and admins only. Anyone who can edit contractors may withdraw it.
  if (b.status === 'granted') assertCap(c, 'org.manage');
  const t = Date.now();
  if (b.status === 'granted') {
    if (!cur.phone) throw bad('Add a mobile number first.');
    if (!b.attestation || b.attestation.length < 10) throw bad('Describe how and when this contractor gave consent (for example: "Signed paper consent form on file, 3 Dec 2026").');
    const stopped = await c.env.DB.prepare('SELECT 1 FROM sms_suppressions WHERE phone = ? AND sender_key = ?').bind(cur.phone, senderKey(o)).first();
    if (!b.consent_date || b.consent_date > localDate(t + 86400_000, o.timezone)) throw bad('Enter the date they gave consent (it cannot be in the future).');
    if (stopped) throw conflict('This number replied STOP. Only the contractor can opt back in, by texting START or using their onboarding link.', 'opted_out');
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO sms_consents (id, org_id, contractor_id, phone, status, source, language_version, consent_text, recorded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      // No wording version: the contractor did not see ours. The record is the staff member's own statement.
      .bind(newId('con'), o.id, id, (cur.phone as string) ?? '', b.status, b.status === 'granted' ? 'staff_attested' : 'staff_revoked', null, b.status === 'granted' ? `Staff attestation by ${c.get('user').name} — consent given on ${b.consent_date}: ${b.attestation}` : b.attestation ?? null, c.get('user').id, t),
    c.env.DB.prepare('UPDATE contractors SET sms_consent = ?, updated_at = ? WHERE id = ? AND org_id = ?').bind(b.status, t, id, o.id),
    activityStmt(c.env, { orgId: o.id, contractorId: id, actorType: 'user', actorId: c.get('user').id, action: `consent.${b.status}`, summary: b.status === 'granted' ? 'SMS consent recorded by staff (attested)' : 'SMS consent revoked by staff', at: t }),
  ]);
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: `consent.staff_${b.status}`, target: id });
  if (b.status === 'granted' && cur.sms_consent !== 'granted') {
    const q = optInConfirmStmt(c.env, o, id, cur.phone as string);   // they hear about it straight away, with how to stop
    await q.stmt.run();
    await enqueue(c.env, c.executionCtx, [q.id]);
  }
  return c.json({ ok: true });
});

/** Personal onboarding link. Optionally emailed; never texted (the contractor has not consented yet). */
contractors.post('/:id/invite', requireCap('contractors.write'), async (c) => {
  const o = c.get('org'), id = c.req.param('id');
  const cur = await loadContractor(c.env, o, id);
  const b = await body(c, z.object({ send_email: z.boolean().default(false), shared: z.boolean().default(false) }));
  const t = Date.now();
  let link = await c.env.DB.prepare(`SELECT id FROM onboarding_links WHERE org_id = ? AND contractor_id = ? AND kind = 'personal' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)`).bind(o.id, id, t).first<{ id: string }>();
  if (!link) {
    link = { id: newId('onb') };
    await c.env.DB.prepare(`INSERT INTO onboarding_links (id, org_id, token_hash, kind, contractor_id, created_by, expires_at, created_at) VALUES (?,?,?,'personal',?,?,?,?)`)
      .bind(link.id, o.id, await sha256Hex(await deriveToken(c.env, 'onboard', link.id)), id, c.get('user').id, t + 30 * 86400_000, t).run();
  }
  const url = `${c.env.APP_URL}/join/${await deriveToken(c.env, 'onboard', link.id)}`;
  const stmts: D1PreparedStatement[] = [];
  if (b.send_email || b.shared) stmts.push(c.env.DB.prepare(`UPDATE contractors SET onboarding_status = CASE WHEN onboarding_status = 'completed' THEN 'completed' ELSE 'invited' END, invited_at = COALESCE(invited_at, ?), updated_at = ? WHERE id = ?`).bind(t, t, id));
  const days = orgSettings(o).reminders.onboarding_reminder_days;
  let emailed = false;
  if (b.send_email) {
    if (!cur.email) throw bad('This contractor has no email address. Copy the link and share it another way.');
    await sendEmail(c.env, { to: cur.email as string, fromName: o.name, subject: `${o.name} invited you to their contractor network`, text: `Hi ${(cur.first_name as string) || 'there'},\n\n${o.name} uses TaskBuzz to send job opportunities by text message. Set up your profile in about a minute — no app or password needed:\n${url}` });
    emailed = true;
    if (days > 0) stmts.push(scheduleTaskStmt(c.env, { orgId: o.id, kind: 'onboarding_reminder', contractorId: id, runAt: t + days * 86400_000, dedupeKey: `onbremind:${link.id}`, payload: { url } }));
    stmts.push(activityStmt(c.env, { orgId: o.id, contractorId: id, actorType: 'user', actorId: c.get('user').id, action: 'contractor.invited', summary: 'Onboarding invitation emailed' }));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ url, emailed });
});

contractors.get('/:id/documents/:docId', async (c) => {
  const o = c.get('org');
  const doc = await c.env.DB.prepare('SELECT * FROM contractor_documents WHERE id = ? AND contractor_id = ? AND org_id = ?').bind(c.req.param('docId'), c.req.param('id'), o.id).first<{ r2_key: string; filename: string; content_type: string }>();
  if (!doc) throw notFound();
  const obj = await files(c.env).get(doc.r2_key);
  if (!obj) throw notFound();
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: 'document.downloaded', target: c.req.param('docId') });
  return new Response(obj.body, { headers: { 'content-type': doc.content_type, 'content-disposition': `attachment; filename="${doc.filename.replace(/[^\w.\- ]/g, '_')}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
});

// ───────── Categories ─────────
export const categories = new Hono<AppEnv>();
categories.use('*', requireOrg);

categories.get('/', async (c) => {
  const archived = c.req.query('archived') === '1';
  const rows = await c.env.DB.prepare(
    `SELECT k.id, k.name, k.archived_at,
            (SELECT COUNT(*) FROM contractor_categories cc JOIN contractors c ON c.id = cc.contractor_id WHERE cc.category_id = k.id AND c.archived_at IS NULL) AS contractor_count,
            (SELECT COUNT(*) FROM contractor_categories cc JOIN contractors c ON c.id = cc.contractor_id WHERE cc.category_id = k.id AND c.archived_at IS NULL AND c.sms_consent = 'granted' AND c.is_active = 1) AS reachable_count
     FROM categories k WHERE k.org_id = ? AND k.archived_at IS ${archived ? 'NOT NULL' : 'NULL'} ORDER BY k.name`).bind(c.get('org').id).all();
  return c.json(rows.results);
});
categories.post('/', requireCap('contractors.write'), async (c) => {
  const b = await body(c, z.object({ name: z.string().trim().min(1).max(80) }));
  const o = c.get('org');
  const dup = await c.env.DB.prepare('SELECT 1 FROM categories WHERE org_id = ? AND name = ? AND archived_at IS NULL').bind(o.id, b.name).first();
  if (dup) throw conflict('You already have a category with that name.');
  const id = newId('cat');
  await c.env.DB.prepare('INSERT INTO categories (id, org_id, name, created_at) VALUES (?,?,?,?)').bind(id, o.id, b.name, Date.now()).run();
  return c.json({ id }, 201);
});
categories.patch('/:id', requireCap('contractors.write'), async (c) => {
  const b = await body(c, z.object({ name: z.string().trim().min(1).max(80).optional(), archived: z.boolean().optional() }));
  const o = c.get('org'), id = c.req.param('id');
  const cur = await c.env.DB.prepare('SELECT * FROM categories WHERE id = ? AND org_id = ?').bind(id, o.id).first<{ name: string; archived_at: number | null }>();
  if (!cur) throw notFound();
  const name = b.name ?? cur.name;
  const willBeActive = b.archived === undefined ? !cur.archived_at : !b.archived;
  if (willBeActive) {
    const dup = await c.env.DB.prepare('SELECT 1 FROM categories WHERE org_id = ? AND name = ? AND archived_at IS NULL AND id <> ?').bind(o.id, name, id).first();
    if (dup) throw conflict('You already have a category with that name.');
  }
  await c.env.DB.prepare('UPDATE categories SET name = ?, archived_at = ? WHERE id = ?').bind(name, willBeActive ? null : cur.archived_at ?? Date.now(), id).run();
  return c.json({ ok: true });
});
/** Merge: every contractor, job and template reference moves to the target; the source is archived. */
categories.post('/:id/merge', requireCap('contractors.write'), async (c) => {
  const b = await body(c, z.object({ into: z.string().max(40) }));
  const o = c.get('org'), id = c.req.param('id');
  if (b.into === id) throw bad('Choose a different category to merge into.');
  const both = await c.env.DB.prepare('SELECT id FROM categories WHERE org_id = ? AND id IN (?, ?) AND archived_at IS NULL').bind(o.id, id, b.into).all();
  if (both.results.length !== 2) throw notFound('Category not found');
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT OR IGNORE INTO contractor_categories (contractor_id, category_id) SELECT contractor_id, ? FROM contractor_categories WHERE category_id = ?').bind(b.into, id),
    c.env.DB.prepare('UPDATE contractor_categories SET is_preferred = 1 WHERE category_id = ?1 AND contractor_id IN (SELECT contractor_id FROM contractor_categories WHERE category_id = ?2 AND is_preferred = 1)').bind(b.into, id),
    c.env.DB.prepare('DELETE FROM contractor_categories WHERE category_id = ?').bind(id),
    c.env.DB.prepare('INSERT OR IGNORE INTO job_categories (job_id, category_id) SELECT job_id, ? FROM job_categories WHERE category_id = ?').bind(b.into, id),
    c.env.DB.prepare('DELETE FROM job_categories WHERE category_id = ?').bind(id),
    c.env.DB.prepare('UPDATE categories SET archived_at = ? WHERE id = ?').bind(Date.now(), id),
  ]);
  await audit(c.env, { orgId: o.id, userId: c.get('user').id, action: 'category.merged', target: id, data: { into: b.into } });
  return c.json({ ok: true });
});

// ───────── Saved groups ─────────
export const groups = new Hono<AppEnv>();
groups.use('*', requireOrg);
groups.get('/', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT g.id, g.name, (SELECT json_group_array(gm.contractor_id) FROM contractor_group_members gm JOIN contractors c ON c.id = gm.contractor_id WHERE gm.group_id = g.id AND c.archived_at IS NULL) AS members
     FROM contractor_groups g WHERE g.org_id = ? ORDER BY g.name`).bind(c.get('org').id).all<{ id: string; name: string; members: string }>();
  return c.json(rows.results.map((g) => ({ id: g.id, name: g.name, contractor_ids: JSON.parse(g.members || '[]') as string[] })));
});
const groupBody = z.object({ name: z.string().trim().min(1).max(80), contractor_ids: idList.max(500) });
groups.post('/', requireCap('contractors.write'), async (c) => {
  const b = await body(c, groupBody);
  const o = c.get('org'), id = newId('grp');
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO contractor_groups (id, org_id, name, created_at) VALUES (?,?,?,?)').bind(id, o.id, b.name, Date.now()),
    ...b.contractor_ids.map((cid) => c.env.DB.prepare('INSERT OR IGNORE INTO contractor_group_members (group_id, contractor_id) SELECT ?, id FROM contractors WHERE id = ? AND org_id = ?').bind(id, cid, o.id)),
  ]);
  return c.json({ id }, 201);
});
groups.put('/:id', requireCap('contractors.write'), async (c) => {
  const b = await body(c, groupBody);
  const o = c.get('org'), id = c.req.param('id');
  const g = await c.env.DB.prepare('SELECT 1 FROM contractor_groups WHERE id = ? AND org_id = ?').bind(id, o.id).first();
  if (!g) throw notFound();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE contractor_groups SET name = ? WHERE id = ?').bind(b.name, id),
    c.env.DB.prepare('DELETE FROM contractor_group_members WHERE group_id = ?').bind(id),
    ...b.contractor_ids.map((cid) => c.env.DB.prepare('INSERT OR IGNORE INTO contractor_group_members (group_id, contractor_id) SELECT ?, id FROM contractors WHERE id = ? AND org_id = ?').bind(id, cid, o.id)),
  ]);
  return c.json({ ok: true });
});
groups.delete('/:id', requireCap('contractors.write'), async (c) => {
  await c.env.DB.prepare('DELETE FROM contractor_groups WHERE id = ? AND org_id = ?').bind(c.req.param('id'), c.get('org').id).run();
  return c.json({ ok: true });
});

// ───────── Shareable onboarding links ─────────
export const onboardingLinks = new Hono<AppEnv>();
onboardingLinks.use('*', requireOrg);
onboardingLinks.get('/', async (c) => {
  const o = c.get('org');
  const rows = await c.env.DB.prepare(`SELECT id, label, use_count, expires_at, created_at FROM onboarding_links WHERE org_id = ? AND kind = 'shared' AND revoked_at IS NULL ORDER BY created_at DESC`).bind(o.id).all<{ id: string }>();
  return c.json(await Promise.all(rows.results.map(async (r) => ({ ...r, url: `${c.env.APP_URL}/join/${await deriveToken(c.env, 'onboard', r.id)}` }))));
});
onboardingLinks.post('/', async (c) => {
  assertCap(c, 'contractors.write');
  const b = await body(c, z.object({ label: optStr(80) }));
  const o = c.get('org'), id = newId('onb');
  const token = await deriveToken(c.env, 'onboard', id);
  await c.env.DB.prepare(`INSERT INTO onboarding_links (id, org_id, token_hash, kind, label, created_by, created_at) VALUES (?,?,?,'shared',?,?,?)`).bind(id, o.id, await sha256Hex(token), b.label ?? '', c.get('user').id, Date.now()).run();
  return c.json({ id, url: `${c.env.APP_URL}/join/${token}` }, 201);
});
onboardingLinks.delete('/:id', requireCap('contractors.write'), async (c) => {
  await c.env.DB.prepare('UPDATE onboarding_links SET revoked_at = ? WHERE id = ? AND org_id = ?').bind(Date.now(), c.req.param('id'), c.get('org').id).run();
  return c.json({ ok: true });
});
