import { describe, expect, it } from 'vitest';
import { CONSENT_VERSION, consentText, formatUsPhone } from '../src/shared/constants';
import { addContractor, categoryId, createJob, db, messagesFor, one, phone, raw, signup } from './helpers';

async function sharedLink(a: Awaited<ReturnType<typeof signup>>) {
  const res = await a.client.post('/api/onboarding-links', { label: 'Website' });
  expect(res.status).toBe(201);
  return String(res.data.url).split('/join/')[1]!;
}
const onboard = async (token: string, body: Record<string, unknown>) => {
  const res = await raw('POST', `/api/public/onboard/${token}`, { body });
  return { status: res.status, data: (await res.json()) as any };
};

describe('contractor directory', () => {
  it('adding a contractor never grants SMS consent', async () => {
    const a = await signup();
    const c = await addContractor(a, { consent: false });
    const row = await one('SELECT sms_consent, onboarding_status FROM contractors WHERE id = ?', c.id);
    expect(row.sms_consent).toBe('none');
    expect(await one('SELECT COUNT(*) AS n FROM sms_consents WHERE contractor_id = ?', c.id)).toEqual({ n: 0 });
    const detail = await a.client.get(`/api/contractors/${c.id}`);
    expect(detail.data.status).toBe('pending_invitation');
  });

  it('staff can only record consent with an attestation, and it is logged', async () => {
    const a = await signup();
    const c = await addContractor(a, { consent: false });
    expect((await a.client.post(`/api/contractors/${c.id}/consent`, { status: 'granted' })).status).toBe(400);
    expect((await a.client.post(`/api/contractors/${c.id}/consent`, { status: 'granted', attestation: 'Verbal consent by phone, noted by Olive' })).status).toBe(400);            // when?
    expect((await a.client.post(`/api/contractors/${c.id}/consent`, { status: 'granted', attestation: 'Verbal consent by phone, noted by Olive', consent_date: '2999-01-01' })).status).toBe(400);
    expect((await a.client.post(`/api/contractors/${c.id}/consent`, { status: 'granted', attestation: 'Verbal consent by phone, noted by Olive', consent_date: '2026-11-30' })).status).toBe(200);
    const led = await one('SELECT status, source, consent_text, recorded_by, language_version FROM sms_consents WHERE contractor_id = ?', c.id);
    // no wording version: the contractor never saw our wording, so we do not claim they did
    expect(led).toMatchObject({ status: 'granted', source: 'staff_attested', recorded_by: a.userId, language_version: null });
    expect(led.consent_text).toContain('Verbal consent');
    expect(led.consent_text).toContain('2026-11-30');
    // and the contractor is told straight away, with how to stop
    const texts = await messagesFor('contractor_id = ?', c.id);
    expect(texts.map((m) => m.kind)).toEqual(['opt_in']);
    expect(texts[0].body).toMatch(/STOP/);
  });

  it('rejects invalid numbers and duplicate phone numbers within an organization', async () => {
    const a = await signup();
    const c = await addContractor(a);
    expect((await a.client.post('/api/contractors', { first_name: 'Bad', phone: '555-1234' })).status).toBe(400);
    const dup = await a.client.post('/api/contractors', { first_name: 'Dup', phone: c.phone.replace('+1', '') });
    expect(dup.status).toBe(409);
    expect(dup.data.error.code).toBe('duplicate_phone');
  });

  it('changing a phone number resets consent, because consent belongs to the number', async () => {
    const a = await signup();
    const c = await addContractor(a);
    await a.client.patch(`/api/contractors/${c.id}`, { phone: phone() });
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', c.id)).sms_consent).toBe('none');
    expect((await one(`SELECT source FROM sms_consents WHERE contractor_id = ? ORDER BY created_at DESC, rowid DESC`, c.id)).source).toBe('phone_changed');
  });

  it('searches, filters, bulk-assigns categories and bulk-archives', async () => {
    const a = await signup();
    const plumbing = await categoryId(a, 'Plumbing');
    const c1 = await addContractor(a, { first: 'Zelda', areas: 'Fruita, Palisade' }), c2 = await addContractor(a, { first: 'Yusuf', consent: false }), c3 = await addContractor(a, { first: 'Xavier', availability: 'unavailable' });
    expect((await a.client.get('/api/contractors?q=zeld')).data.items.map((x: any) => x.id)).toEqual([c1.id]);
    expect((await a.client.get(`/api/contractors?q=${c2.phone.slice(-7)}`)).data.items.map((x: any) => x.id)).toEqual([c2.id]);
    expect((await a.client.get('/api/contractors?area=fruita')).data.total).toBe(1);
    expect((await a.client.get('/api/contractors?availability=unavailable')).data.items.map((x: any) => x.id)).toEqual([c3.id]);
    expect((await a.client.get('/api/contractors?status=pending_invitation')).data.items.map((x: any) => x.id)).toEqual([c2.id]);
    expect((await a.client.get('/api/contractors?status=unavailable')).data.items.map((x: any) => x.id)).toEqual([c3.id]);

    await a.client.post('/api/contractors/bulk', { ids: [c1.id, c2.id], action: 'add_categories', category_ids: [plumbing] });
    expect((await a.client.get(`/api/contractors?category=${plumbing}`)).data.total).toBe(2);
    expect((await a.client.get('/api/categories')).data.find((k: any) => k.id === plumbing).contractor_count).toBe(2);
    await a.client.post('/api/contractors/bulk', { ids: [c1.id, c2.id], action: 'archive' });
    expect((await a.client.get('/api/contractors')).data.total).toBe(1);
    expect((await a.client.get('/api/contractors?status=archived')).data.total).toBe(2);
    expect((await a.client.get('/api/categories')).data.find((k: any) => k.id === plumbing).contractor_count).toBe(0);
  });

  it('renames, merges and archives categories', async () => {
    const a = await signup();
    const cleaning = await categoryId(a, 'House cleaning'), deep = await categoryId(a, 'Deep cleaning');
    const c1 = await addContractor(a, { categoryIds: [cleaning] }), c2 = await addContractor(a, { categoryIds: [deep, cleaning] });
    const jobId = await createJob(a, { category_ids: [deep] });
    expect((await a.client.patch(`/api/categories/${cleaning}`, { name: 'Deep cleaning' })).status).toBe(409);
    expect((await a.client.patch(`/api/categories/${cleaning}`, { name: 'Cleaning' })).status).toBe(200);
    expect((await a.client.post(`/api/categories/${deep}/merge`, { into: cleaning })).status).toBe(200);
    const cats = (await a.client.get('/api/categories')).data;
    expect(cats.find((k: any) => k.id === deep)).toBeUndefined();
    expect(cats.find((k: any) => k.id === cleaning)).toMatchObject({ name: 'Cleaning', contractor_count: 2 });
    expect((await a.client.get(`/api/jobs/${jobId}`)).data.categories.map((k: any) => k.id)).toEqual([cleaning]);
    void c1; void c2;
  });

  it('detects potential duplicates', async () => {
    const a = await signup();
    await a.client.post('/api/contractors', { first_name: 'Maria', last_name: 'Lopez', phone: phone() });
    await a.client.post('/api/contractors', { first_name: 'maria', last_name: 'lopez', phone: phone() });
    const dups = await a.client.get('/api/contractors/duplicates');
    expect(dups.data.length).toBe(1);
    expect(dups.data[0].reason).toBe('Same name');
  });
});

describe('CSV import', () => {
  const csv = (p1: string, p2: string) => [
    'First Name,Last Name,Company,Mobile,Email,Categories,Service Areas',
    `Ana,"Ruiz, Jr.",Sparkle LLC,${p1},ana@example.test,"House cleaning; Window washing","Fruita, Palisade"`,
    `Ben,Okafor,,${p2},not-an-email,Plumbing,`,
    'Cara,Nguyen,,555-12,,Plumbing,',
    `Dev,Patel,,${p1},,,`,
    ',,,,,,',
  ].join('\r\n');

  it('previews with dry_run, then imports valid rows, skips bad ones, and grants no consent', async () => {
    const a = await signup();
    const p1 = '(970) 555-0142', p2 = '970.555.0143';
    const dry = await a.client.post('/api/contractors/import', { csv: csv(p1, p2), dry_run: true });
    expect(dry.status).toBe(200);
    expect(dry.data).toMatchObject({ dry_run: true, created: 1, skipped: 3 });
    expect((await a.client.get('/api/contractors')).data.total).toBe(0);

    const res = await a.client.post('/api/contractors/import', { csv: csv(p1, p2) });
    expect(res.data.created).toBe(1);
    expect(res.data.new_categories).toEqual(['Window washing']);
    expect(res.data.rows.map((r: any) => r.reason)).toEqual([expect.stringContaining('Invalid email'), expect.stringContaining('Invalid phone'), expect.stringContaining('earlier row')]);
    const list = (await a.client.get('/api/contractors')).data.items;
    expect(list.length).toBe(1);
    expect(list[0]).toMatchObject({ first_name: 'Ana', last_name: 'Ruiz, Jr.', phone: '+19705550142', sms_consent: 'none', service_areas: 'Fruita, Palisade' });
    expect(list[0].categories.map((k: any) => k.name).sort()).toEqual(['House cleaning', 'Window washing']);

    // importing the same file again creates nothing
    expect((await a.client.post('/api/contractors/import', { csv: csv(p1, p2) })).data.created).toBe(0);
  });

  it('imports ZIP and insurance-expiry columns and reports any column it ignored', async () => {
    const a = await signup();
    const file = ['Name,Phone,Zip,Insurance Expiry,Favourite Colour', 'Pat Vendor,512-555-0111,78701,6/30/2027,blue', 'Pat Twin,(512) 555-0111,78702,,red'].join('\n');
    const res = await a.client.post('/api/contractors/import', { csv: file });
    expect(res.data).toMatchObject({ created: 1, skipped: 1, columns_ignored: ['Favourite Colour'] });
    expect(res.data.rows[0].reason).toContain('earlier row in this file');
    const c = (await a.client.get('/api/contractors')).data.items[0];
    expect(c).toMatchObject({ service_areas: '78701', insurance_status: 'insured', insurance_expires_on: '2027-06-30' });
    expect((await a.client.get('/api/contractors?area=78701')).data.total).toBe(1);
  });

  it('lets the reviewer remap or ignore columns', async () => {
    const a = await signup();
    const file = 'Vendor,Cell,Trade,Region\nPat Vendor,512-555-0177,Plumbing,North Austin';
    const guess = await a.client.post('/api/contractors/import', { csv: file, dry_run: true });
    expect(guess.data.columns.map((c: any) => [c.header, c.field])).toEqual([['Vendor', 'name'], ['Cell', 'phone'], ['Trade', 'categories'], ['Region', null]]);
    // awkward real-world headers are understood, and a file with nothing recognisable still reaches the mapping step
    const awkward = await a.client.post('/api/contractors/import', { csv: 'Vendor Name,Cell #,Trade(s),COI Expiry\nPat Vendor,512-555-0190,Staging / Plumbing,6/30/2027', dry_run: true });
    expect(awkward.data.columns.map((c: any) => c.field)).toEqual(['name', 'phone', 'categories', 'insurance_expires_on']);
    expect(awkward.data.new_categories).toEqual([]);                      // "Staging" matched the existing "Home staging"
    const unknown = await a.client.post('/api/contractors/import', { csv: 'Who,Digits\nPat,512-555-0191', dry_run: true });
    expect(unknown.status).toBe(200);
    expect(unknown.data.columns.map((c: any) => c.field)).toEqual([null, null]);
    const res = await a.client.post('/api/contractors/import', { csv: file, mapping: { Vendor: 'name', Region: 'service_areas', Trade: '' } });
    expect(res.data).toMatchObject({ created: 1, columns_ignored: ['Trade'] });
    expect((await a.client.get('/api/contractors')).data.items[0]).toMatchObject({ first_name: 'Pat', last_name: 'Vendor', service_areas: 'North Austin', categories: [] });
  });

  it('exports contractors as CSV and neutralises spreadsheet formulas', async () => {
    const a = await signup();
    const plain = await a.client.post('/api/contractors', { company: 'Acme Plumbing LLC', phone: '5125550114' });
    expect(plain.status).toBe(201);
    await a.client.post('/api/contractors', { first_name: '=HYPERLINK("http://evil")', last_name: 'X', phone: phone() });
    const res = await a.client.get('/api/contractors/export');
    expect(res.res.headers.get('content-type')).toContain('text/csv');
    expect(res.data).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(res.data).toContain(',+15125550114,');          // phone numbers stay machine-readable (no leading apostrophe)
    expect(res.data).not.toContain("'+1512");
  });
});

describe('contractor onboarding and consent', () => {
  const form = (p: string, extra: Record<string, unknown> = {}) => ({ first_name: 'Nora', last_name: 'Field', company: 'Field Works', phone: p, email: 'nora@example.test', specialties: 'Move-out cleans', service_areas: 'Grand Junction', has_insurance: true, sms_consent: true, consent_version: CONSENT_VERSION, ...extra });

  it('shows the organization, categories and the exact consent language without requiring an account', async () => {
    const a = await signup();
    const token = await sharedLink(a);
    const res = await raw('GET', `/api/public/onboard/${token}`);
    const data = (await res.json()) as any;
    expect(res.status).toBe(200);
    expect(data.org.name).toBe(a.orgName);
    expect(data.categories.length).toBeGreaterThan(10);
    expect(data.consent.text).toMatch(/reply STOP at any time/);
    expect(data.consent.text).toMatch(/HELP for help/);
    expect(data.consent.text).toMatch(/depends on how much work/);          // frequency disclosure
    expect(data.consent.text).toContain('message and data rates may apply');
    expect(data.consent.text).toMatch(/optional .* do not have to agree/);
    expect(data.consent.text).toContain(a.orgName);
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('records explicit consent with timestamp, source, language version, text, IP and user agent, and sends an opt-in confirmation', async () => {
    const a = await signup();
    const token = await sharedLink(a);
    const p = phone();
    const cat = await categoryId(a, 'House cleaning');
    const res = await raw('POST', `/api/public/onboard/${token}`, { body: form(p, { category_ids: [cat] }), headers: { 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'TestPhone/1.0' } });
    expect(res.status).toBe(201);
    const c = await one('SELECT * FROM contractors WHERE org_id = ? AND phone = ?', a.orgId, p);
    expect(c).toMatchObject({ first_name: 'Nora', sms_consent: 'granted', onboarding_status: 'completed', insurance_status: 'insured' });
    const led = await one('SELECT * FROM sms_consents WHERE contractor_id = ?', c.id);
    expect(led).toMatchObject({ status: 'granted', source: 'onboarding_form', language_version: CONSENT_VERSION, ip: '203.0.113.9', user_agent: 'TestPhone/1.0', phone: p });
    expect(led.consent_text).toContain('reply STOP');
    expect(led.consent_text).toBe(consentText(a.orgName, formatUsPhone(p)));        // exactly what the form displays for this number
    expect(led.consent_text).toContain(`(${p.slice(2, 5)}) ${p.slice(5, 8)}-${p.slice(8)}`);   // the stored wording names the exact number
    expect(led.created_at).toBeGreaterThan(Date.now() - 10_000);
    const msgs = await messagesFor('contractor_id = ?', c.id);
    expect(msgs.length).toBe(1);
    expect(msgs[0]).toMatchObject({ kind: 'opt_in', status: 'delivered' });
    expect(msgs[0].body).toMatch(/STOP/);
    expect(msgs[0].body).toMatch(/HELP/);
    expect((await a.client.get(`/api/contractors/${c.id}`)).data.categories.map((k: any) => k.id)).toEqual([cat]);
  });

  it('lets a contractor join WITHOUT consent, and then never texts them', async () => {
    const a = await signup();
    const token = await sharedLink(a);
    const p = phone();
    const res = await onboard(token, form(p, { sms_consent: false }));
    expect(res.status).toBe(201);
    expect(res.data.sms_consent).toBe(false);
    const c = await one('SELECT id, sms_consent FROM contractors WHERE org_id = ? AND phone = ?', a.orgId, p);
    expect(c.sms_consent).toBe('none');
    expect(await messagesFor('contractor_id = ?', c.id)).toEqual([]);
    const jobId = await createJob(a);
    const pub = await a.client.post(`/api/jobs/${jobId}/publish`, { spec: { type: 'all' } });
    expect(pub.status).toBe(400);
    expect(pub.data.error.code).toBe('no_recipients');
  });

  it('refuses consent given against outdated consent language, and missing required fields', async () => {
    const a = await signup();
    const token = await sharedLink(a);
    expect((await onboard(token, form(phone(), { consent_version: 'old' }))).status).toBe(400);
    expect((await onboard(token, form(phone(), { first_name: '' }))).status).toBe(400);
    expect((await onboard(token, { ...form(phone()), sms_consent: undefined })).status).toBe(400);
    expect((await onboard(token, form('12345'))).status).toBe(400);
  });

  it('a shared link cannot be used to overwrite an existing contractor’s identity or notes', async () => {
    const a = await signup();
    const existing = await addContractor(a, { first: 'Original', consent: false });
    await a.client.patch(`/api/contractors/${existing.id}`, { notes: 'Preferred vendor' });
    const token = await sharedLink(a);
    await onboard(token, form(existing.phone, { first_name: 'Imposter', last_name: 'Person' }));
    const row = await one('SELECT first_name, notes, sms_consent FROM contractors WHERE id = ?', existing.id);
    expect(row).toMatchObject({ first_name: 'Original', notes: 'Preferred vendor', sms_consent: 'granted' });
    expect(await one('SELECT COUNT(*) AS n FROM contractors WHERE org_id = ?', a.orgId)).toEqual({ n: 1 });
  });

  it('personal links prefill and update the invited contractor; revoked links stop working', async () => {
    const a = await signup();
    const c = await addContractor(a, { first: 'Invited', consent: false });
    const peek = await a.client.post(`/api/contractors/${c.id}/invite`, {});
    expect(peek.status).toBe(200);
    // Merely looking at the link does not mark the contractor as invited; sharing it does.
    expect((await one('SELECT onboarding_status FROM contractors WHERE id = ?', c.id)).onboarding_status).toBe('not_invited');
    const inv = await a.client.post(`/api/contractors/${c.id}/invite`, { shared: true });
    const token = String(inv.data.url).split('/join/')[1]!;
    const get = (await (await raw('GET', `/api/public/onboard/${token}`)).json()) as any;
    expect(get.prefill).toMatchObject({ first_name: 'Invited', phone: c.phone });
    expect((await one('SELECT onboarding_status FROM contractors WHERE id = ?', c.id)).onboarding_status).toBe('invited');
    expect((await onboard(token, form(c.phone, { first_name: 'Invited', last_name: 'Updated' }))).status).toBe(201);
    expect(await one('SELECT last_name, onboarding_status, sms_consent FROM contractors WHERE id = ?', c.id)).toEqual({ last_name: 'Updated', onboarding_status: 'completed', sms_consent: 'granted' });

    const shared = await a.client.post('/api/onboarding-links', {});
    const st = String(shared.data.url).split('/join/')[1]!;
    await a.client.del(`/api/onboarding-links/${shared.data.id}`);
    expect((await raw('GET', `/api/public/onboard/${st}`)).status).toBe(404);
    expect((await onboard(st, form(phone()))).status).toBe(404);
    expect((await raw('GET', `/api/public/onboard/${'z'.repeat(22)}`)).status).toBe(404);
  });

  it('gives the contractor a self-service profile link to update details and turn texts off and on', async () => {
    const a = await signup();
    const token = await sharedLink(a);
    const p = phone();
    const res = await onboard(token, form(p));
    const pt = String(res.data.profile_url).split('/p/')[1]!;
    const prof = (await (await raw('GET', `/api/public/profile/${pt}`)).json()) as any;
    expect(prof.profile).toMatchObject({ first_name: 'Nora', sms_consent: true, phone_last4: p.slice(-4) });
    expect(JSON.stringify(prof)).not.toContain(p);          // full number is not echoed back
    expect(JSON.stringify(prof)).not.toContain('notes');    // internal notes never leave

    expect((await raw('PATCH', `/api/public/profile/${pt}`, { body: { availability: 'unavailable', sms_consent: false } })).status).toBe(200);
    const c = await one('SELECT id, availability, sms_consent FROM contractors WHERE org_id = ? AND phone = ?', a.orgId, p);
    expect(c).toMatchObject({ availability: 'unavailable', sms_consent: 'revoked' });
    expect((await one('SELECT source, status FROM sms_consents WHERE contractor_id = ? ORDER BY created_at DESC, rowid DESC', c.id))).toEqual({ source: 'profile_page', status: 'revoked' });
    // turning texts back on needs the current consent version, i.e. the checkbox next to the current language
    expect((await raw('PATCH', `/api/public/profile/${pt}`, { body: { sms_consent: true } })).status).toBe(400);
    expect((await raw('PATCH', `/api/public/profile/${pt}`, { body: { sms_consent: true, consent_version: CONSENT_VERSION } })).status).toBe(200);
    expect((await one('SELECT sms_consent FROM contractors WHERE id = ?', c.id)).sms_consent).toBe('granted');
    expect((await raw('GET', `/api/public/profile/${'q'.repeat(22)}`)).status).toBe(404);
    // the profile lists their own jobs with their own links, and an owner can pull a consent report
    const jobId = (await a.client.post('/api/jobs', { title: 'Profile job', schedule_type: 'asap' })).data.id;
    await a.client.patch(`/api/contractors/${c.id}`, { availability: 'available' });
    await a.client.post(`/api/jobs/${jobId}/publish`, { spec: { type: 'all' } });
    const again = (await (await raw('GET', `/api/public/profile/${pt}`)).json()) as any;
    expect(again.jobs).toEqual([expect.objectContaining({ title: 'Profile job', kind: 'open', url: expect.stringMatching(/^\/j\/[\w-]{22}$/) })]);
    const comp = await a.client.get('/api/org/compliance');
    expect(comp.data.counts).toMatchObject({ total: 1, granted: 1 });
    expect(comp.data.granted_by_source).toEqual([{ source: 'profile_page', n: 1 }]);
    const report = await a.client.get('/api/org/consent-report.csv');
    expect(report.data).toContain('onboarding_form');
    expect(report.data).toContain('profile_page');
    void db;
  });
});
