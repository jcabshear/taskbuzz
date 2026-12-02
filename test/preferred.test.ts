import { describe, expect, it } from 'vitest';
import { addContractor, categoryId, createJob, db, env, linkToken, messagesFor, publish, respondAs, signup } from './helpers';
import { runDueTasks } from '../src/worker/services/tasks';

const notified = async (jobId: string) => (await messagesFor(`job_id = ? AND kind = 'job_notification'`, jobId)).map((m) => m.contractor_id).sort();

describe('preferred contractors', () => {
  it('can be starred, filtered, sorted, bulk-changed, imported and exported', async () => {
    const a = await signup();
    const c1 = await addContractor(a, { first: 'Zed' }), c2 = await addContractor(a, { first: 'Amy' }), c3 = await addContractor(a, { first: 'Bob' });
    expect((await a.client.patch(`/api/contractors/${c1.id}`, { is_preferred: true })).status).toBe(200);
    expect((await a.client.get('/api/contractors?preferred=1')).data.items.map((x: any) => x.id)).toEqual([c1.id]);
    expect((await a.client.get('/api/contractors?sort=preferred')).data.items.map((x: any) => x.first_name)).toEqual(['Zed', 'Amy', 'Bob']);
    await a.client.post('/api/contractors/bulk', { ids: [c2.id, c3.id], action: 'set_preferred' });
    await a.client.post('/api/contractors/bulk', { ids: [c3.id], action: 'unset_preferred' });
    expect((await a.client.get('/api/contractors?preferred=1')).data.total).toBe(2);
    expect((await a.client.get(`/api/contractors/${c2.id}`)).data.is_preferred).toBe(1);

    const imp = await a.client.post('/api/contractors/import', { csv: 'Name,Phone,Preferred?\nPat Star,512-555-0181,Yes\nLee Plain,512-555-0182,' });
    expect(imp.data).toMatchObject({ created: 2, columns_ignored: [] });
    const starred = (await a.client.get('/api/contractors?preferred=1')).data.items.map((x: any) => x.first_name).sort();
    expect(starred).toEqual(['Amy', 'Pat', 'Zed']);
    const csv = (await a.client.get('/api/contractors/export')).data as string;
    expect(csv.split('\r\n')[0]).toContain('Preferred');
    expect(csv).toMatch(/Pat,Star,,\+15125550181,,yes,/);
  });

  it('preferred first: only preferred contractors in the selection are texted, then the rest of the SAME selection', async () => {
    const a = await signup();
    const cleaning = await categoryId(a, 'House cleaning'), plumbing = await categoryId(a, 'Plumbing');
    const star = await addContractor(a, { categoryIds: [cleaning] }), plain1 = await addContractor(a, { categoryIds: [cleaning] }), plain2 = await addContractor(a, { categoryIds: [cleaning] });
    const starPlumber = await addContractor(a, { categoryIds: [plumbing] }), plumber = await addContractor(a, { categoryIds: [plumbing] });
    for (const c of [star, starPlumber]) await a.client.patch(`/api/contractors/${c.id}`, { is_preferred: true });
    const sel = { type: 'categories', category_ids: [cleaning] };

    // the preview for the first wave shows only the preferred people in this category
    const draft = await createJob(a, { category_ids: [cleaning], priority: { delay_minutes: 30, spec: sel } });
    const preview = await a.client.post(`/api/jobs/${draft}/preview`, { spec: { ...sel, preferred_only: true } });
    expect(preview.data.eligible.map((e: any) => e.id)).toEqual([star.id]);

    await publish(a, draft, { ...sel, preferred_only: true });
    expect(await notified(draft)).toEqual([star.id]);

    // nobody takes it → after the delay the rest of the category is texted; never the plumbers, never the preferred one twice
    await db.prepare(`UPDATE scheduled_tasks SET run_at = 1 WHERE job_id = ? AND kind = 'priority_wave'`).bind(draft).run();
    await runDueTasks(env, null);
    expect(await notified(draft)).toEqual([star.id, plain1.id, plain2.id].sort());
    expect(await notified(draft)).not.toContain(starPlumber.id);
    expect(await notified(draft)).not.toContain(plumber.id);
    const waves = await db.prepare('SELECT contractor_id, wave FROM job_recipients WHERE job_id = ?').bind(draft).all<any>();
    expect(waves.results.find((r) => r.contractor_id === star.id).wave).toBe(1);
    expect(waves.results.find((r) => r.contractor_id === plain1.id).wave).toBe(2);

    // if a preferred contractor accepts in time, nobody else is ever texted
    const quick = await createJob(a, { category_ids: [cleaning], priority: { delay_minutes: 30, spec: sel } });
    await publish(a, quick, { ...sel, preferred_only: true });
    await respondAs(await linkToken(quick, star.id), 'accept');
    await db.prepare(`UPDATE scheduled_tasks SET run_at = 1 WHERE job_id = ? AND kind = 'priority_wave'`).bind(quick).run();
    await runDueTasks(env, null);
    expect(await notified(quick)).toEqual([star.id]);
  });

  it('a preferred contractor without consent or who opted out is still never texted', async () => {
    const a = await signup();
    const star = await addContractor(a, { consent: false });
    await a.client.patch(`/api/contractors/${star.id}`, { is_preferred: true });
    const job = await createJob(a);
    const res = await a.client.post(`/api/jobs/${job}/publish`, { spec: { type: 'all', preferred_only: true } });
    expect(res.status).toBe(400);
    expect(res.data.error.code).toBe('no_recipients');
  });

  it('per-category stars: preferred for plumbing is not preferred for cleaning', async () => {
    const a = await signup();
    const cleaning = await categoryId(a, 'House cleaning'), plumbing = await categoryId(a, 'Plumbing');
    const both = await addContractor(a, { first: 'Both', categoryIds: [cleaning, plumbing] });       // starred for plumbing only
    const cleaner = await addContractor(a, { first: 'Cleaner', categoryIds: [cleaning] });           // starred for cleaning
    const overall = await addContractor(a, { first: 'Overall', categoryIds: [cleaning, plumbing] }); // starred overall
    const plain = await addContractor(a, { first: 'Plain', categoryIds: [cleaning, plumbing] });
    await a.client.patch(`/api/contractors/${both.id}`, { preferred_category_ids: [plumbing] });
    await a.client.patch(`/api/contractors/${cleaner.id}`, { preferred_category_ids: [cleaning] });
    await a.client.patch(`/api/contractors/${overall.id}`, { is_preferred: true });

    const eligible = async (spec: Record<string, unknown>) => {
      const job = await createJob(a);
      return (await a.client.post(`/api/jobs/${job}/preview`, { spec })).data.eligible.map((e: any) => e.id).sort();
    };
    expect(await eligible({ type: 'categories', category_ids: [cleaning], preferred_only: true })).toEqual([cleaner.id, overall.id].sort());
    expect(await eligible({ type: 'categories', category_ids: [plumbing], preferred_only: true })).toEqual([both.id, overall.id].sort());
    expect(await eligible({ type: 'all', preferred_only: true })).toEqual([both.id, cleaner.id, overall.id].sort());
    expect(await eligible({ type: 'categories', category_ids: [cleaning] })).toContain(plain.id);

    // directory: the filter follows the category being viewed; each chip says whether it is starred
    const ids = async (q: string) => (await a.client.get(`/api/contractors?preferred=1${q}`)).data.items.map((x: any) => x.id).sort();
    expect(await ids('')).toEqual([both.id, cleaner.id, overall.id].sort());
    expect(await ids(`&category=${cleaning}`)).toEqual([cleaner.id, overall.id].sort());
    const detail = (await a.client.get(`/api/contractors/${both.id}`)).data;
    expect(detail.categories.find((k: any) => k.id === plumbing).preferred).toBe(1);
    expect(detail.categories.find((k: any) => k.id === cleaning).preferred).toBe(0);

    // editing categories keeps the star on a category that stays, and drops it with a category that goes
    await a.client.patch(`/api/contractors/${both.id}`, { category_ids: [plumbing] });
    expect((await a.client.get(`/api/contractors/${both.id}`)).data.categories).toEqual([expect.objectContaining({ id: plumbing, preferred: 1 })]);
    // a star cannot be put on a category the contractor is not in, or on another organization's contractor
    await a.client.patch(`/api/contractors/${cleaner.id}`, { preferred_category_ids: [plumbing] });
    expect((await a.client.get(`/api/contractors/${cleaner.id}`)).data.categories).toEqual([expect.objectContaining({ id: cleaning, preferred: 0 })]);
    const other = await signup();
    expect((await other.client.patch(`/api/contractors/${both.id}`, { preferred_category_ids: [] })).status).toBe(404);
    expect((await a.client.get(`/api/contractors/${both.id}`)).data.categories[0].preferred).toBe(1);

    // merging categories carries the star across
    const deep = await categoryId(a, 'Deep cleaning');
    await a.client.patch(`/api/contractors/${both.id}`, { category_ids: [plumbing, deep] });
    await a.client.post(`/api/categories/${plumbing}/merge`, { into: deep });
    expect((await a.client.get(`/api/contractors/${both.id}`)).data.categories).toEqual([expect.objectContaining({ id: deep, preferred: 1 })]);
  });

  it('a contractor can be starred when they are added', async () => {
    const a = await signup();
    const cleaning = await categoryId(a, 'House cleaning');
    const res = await a.client.post('/api/contractors', { first_name: 'New', last_name: 'Fave', phone: '5125550166', category_ids: [cleaning], is_preferred: true, preferred_category_ids: [cleaning] });
    expect(res.status).toBe(201);
    const d = (await a.client.get(`/api/contractors/${res.data.id}`)).data;
    expect(d.is_preferred).toBe(1);
    expect(d.categories[0].preferred).toBe(1);
  });
});
