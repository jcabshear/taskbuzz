import { devices, expect, test } from '@playwright/test';
import { addConsentingContractor, api, futureDate, signUp, smsLinks } from './helpers';

/**
 * The acceptance test from the specification (§35), end to end in real browsers:
 * a business signs up, builds a network, sends a job, a contractor accepts from a phone with no
 * account, everyone else sees it is filled, and the business runs it through to completion.
 */
test('business dispatches a job and a contractor accepts it from a text link', async ({ page, browser }) => {
  const { orgName } = await signUp(page);
  const cats = await api(page, 'GET', '/categories');
  const cleaning = cats.find((c: any) => c.name === 'House cleaning').id;
  await addConsentingContractor(page, 'Maria', 'Lopez', [cleaning]);
  await addConsentingContractor(page, 'Dev', 'Patel', [cleaning]);
  // In the directory but never consented: must not be texted.
  await api(page, 'POST', '/contractors', { first_name: 'Nocon', last_name: 'Sent', phone: '9705550199', category_ids: [cleaning] });

  // ── Create and send (the under-60-seconds path: title, category, when, where, pay) ──
  await page.goto('/app/jobs/new');
  await page.getByLabel('Job title').fill('Move-out cleaning');
  await page.getByRole('group', { name: 'Service category' }).getByRole('button', { name: 'House cleaning' }).click();
  await page.getByLabel('Date', { exact: true }).fill(futureDate(6));
  await page.getByLabel('Time', { exact: true }).fill('10:00');
  await page.getByLabel('City').fill('Grand Junction');
  await page.getByLabel('State').fill('CO');
  await page.getByLabel('Amount in dollars').fill('150');
  await page.getByRole('button', { name: /Property address & access/ }).click();
  await page.getByLabel('Street address').fill('742 Evergreen Terrace');
  await page.getByLabel('Access instructions').fill('Lockbox 4471');
  await page.getByRole('button', { name: /Internal notes & options/ }).click();
  await page.getByLabel('Internal notes').fill('SECRET seller is picky');

  const send = page.getByRole('button', { name: 'Send to 2 contractors' });
  await expect(send).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByText('1', { exact: true }).first()).toBeVisible(); // one left out
  const preview = page.getByText(/TaskBuzz: New job from/);
  await expect(preview).toContainText('Move-out cleaning');
  await expect(preview).toContainText('Reply STOP to opt out.');
  await expect(preview).not.toContainText('SECRET');
  await expect(preview).not.toContainText('742 Evergreen');
  await send.click();
  await page.waitForURL(/\/app\/jobs\/job_/);
  await expect(page.getByText('On its way to 2 contractors')).toBeVisible();
  const jobUrl = page.url().split('?')[0]!;

  // ── The texts ──
  const links = await smsLinks(page);
  expect(links).toHaveLength(2);
  expect(new Set(links.map((l) => l.link)).size).toBe(2);
  for (const l of links) { expect(l.body).not.toContain('SECRET'); expect(l.body).not.toContain('4471'); expect(l.body).not.toContain('742 Evergreen'); }

  // ── Contractor 1 on a phone, signed out, no account ──
  const phone = await browser.newContext({ ...devices['iPhone 13'] });
  const c1 = await phone.newPage();
  await c1.goto(links[0]!.link);
  await expect(c1.getByRole('heading', { name: 'Move-out cleaning' })).toBeVisible();
  await expect(c1.getByText(orgName)).toBeVisible();
  await expect(c1.getByText('$150')).toBeVisible();
  await expect(c1.getByText('742 Evergreen')).toHaveCount(0);          // address hidden until accepted
  await expect(c1.getByText('Lockbox')).toHaveCount(0);
  await expect(c1.getByText('SECRET')).toHaveCount(0);
  // Simply opening (and reloading) the link accepts nothing.
  await c1.reload();
  await page.goto(jobUrl);
  await expect(page.getByText(/Waiting for a contractor to accept/)).toBeVisible();

  await c1.getByRole('button', { name: 'Accept job' }).click();
  await c1.getByRole('button', { name: 'Yes, accept' }).click();
  await expect(c1.getByText(/It’s yours/)).toBeVisible();
  await expect(c1.getByText(/742 Evergreen Terrace/)).toBeVisible();   // now revealed
  await expect(c1.getByText('Lockbox 4471')).toBeVisible();
  await expect(c1.getByText('SECRET')).toHaveCount(0);

  // ── Contractor 2 sees it is filled and can join the backup list ──
  const c2 = await phone.newPage();
  await c2.goto(links[1]!.link);
  await expect(c2.getByText('This job has been filled')).toBeVisible();
  await expect(c2.getByRole('button', { name: 'Accept job' })).toHaveCount(0);
  await expect(c2.getByText('742 Evergreen')).toHaveCount(0);
  await c2.getByRole('button', { name: 'Join the backup list' }).click();
  await expect(c2.getByText(/You’re on the backup list/)).toBeVisible();

  // ── The business sees the confirmation and manages the job to completion ──
  await page.goto(jobUrl);
  await expect(page.getByText('Assigned', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Assigned contractor' })).toBeVisible();
  await expect(page.getByText(/Backup list · 1/)).toBeVisible();
  const mail = await api(page, 'GET', '/dev/emails');
  expect(mail.items.some((m: any) => /accepted: Move-out cleaning/.test(m.subject))).toBe(true);

  await page.getByRole('button', { name: 'Mark in progress' }).click();
  await expect(page.getByText('In progress').first()).toBeVisible();
  await page.getByRole('button', { name: 'Mark completed' }).click();
  // The job is scheduled in the future, so completing it asks first.
  await page.getByRole('dialog').getByRole('button', { name: 'Mark completed' }).click();
  await expect(page.getByText('Completed').first()).toBeVisible();

  // Everything is on the record.
  await page.getByRole('tab', { name: 'Activity' }).click();
  for (const line of ['Job created', /Published to 2 contractors/, /accepted the job/, /joined the backup list/, 'Marked in progress', 'Marked completed']) await expect(page.getByText(line).first()).toBeVisible();
  await page.getByRole('tab', { name: /Messages/ }).click();
  await expect(page.getByText('Assignment confirmation').first()).toBeVisible();
  await expect(page.getByText('Job notification').first()).toBeVisible();
  await phone.close();
});

test('two contractors tapping accept at the same moment: exactly one gets the job', async ({ page, browser }) => {
  await signUp(page);
  await addConsentingContractor(page, 'Ana', 'Ruiz');
  await addConsentingContractor(page, 'Ben', 'Okafor');
  const job = await api(page, 'POST', '/jobs', { title: 'Lawn mowing', comp_type: 'fixed', comp_amount_cents: 6000, schedule_type: 'asap' });
  await api(page, 'POST', `/jobs/${job.id}/publish`, { spec: { type: 'all' } });
  const links = await smsLinks(page);
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const pages = await Promise.all(links.map(async (l) => { const p = await ctx.newPage(); await p.goto(l.link); await p.getByRole('button', { name: 'Accept job' }).click(); await p.getByRole('button', { name: 'Yes, accept' }).waitFor(); return p; }));
  await Promise.all(pages.map((p) => p.getByRole('button', { name: 'Yes, accept' }).click()));
  await expect.poll(async () => (await Promise.all(pages.map((p) => p.getByText(/It’s yours|You have this job/).count()))).reduce((a, b) => a + b, 0)).toBe(1);
  await expect.poll(async () => (await Promise.all(pages.map((p) => p.getByText('This job has been filled').count()))).reduce((a, b) => a + b, 0)).toBe(1);
  const detail = await api(page, 'GET', `/jobs/${job.id}`);
  expect(detail.filled_count).toBe(1);
  expect(detail.assignments.filter((a: any) => a.status !== 'canceled')).toHaveLength(1);
  await ctx.close();
});

test('signed-out visitors are sent to sign in, and an invalid job link shows a friendly message', async ({ page }) => {
  await page.goto('/app/jobs');
  await page.waitForURL(/\/login\?next=/);
  await page.goto('/j/not-a-real-token-000000');
  await expect(page.getByText('This link isn’t valid')).toBeVisible();
});

test('typing fast after starting a job never creates duplicates or sends the wrong title', async ({ page }) => {
  await signUp(page);
  await addConsentingContractor(page, 'Ana', 'Ruiz');
  await page.goto('/app/jobs/new');
  const title = page.getByLabel('Job title');
  await title.pressSequentially('Gutter cle', { delay: 90 });          // autosave fires mid-typing
  await page.waitForTimeout(900);
  await title.pressSequentially('aning at 12 Oak St', { delay: 20 });
  await page.getByRole('radiogroup', { name: 'Recipients' }).getByRole('radio', { name: 'Everyone' }).click();
  await page.getByRole('button', { name: 'Send to 1 contractor' }).click();
  await page.waitForURL(/\/app\/jobs\/job_/);
  const all = await api(page, 'GET', '/jobs?status=');
  const drafts = await api(page, 'GET', '/jobs?status=draft');
  expect(drafts.total).toBe(0);
  expect(all.items.map((j: any) => j.title)).toEqual(['Gutter cleaning at 12 Oak St']);
  const links = await smsLinks(page);
  expect(links[0]!.body).toContain('Gutter cleaning at 12 Oak St');
});

test('leaving the composer right after typing keeps the draft and it is easy to find', async ({ page }) => {
  await signUp(page);
  await page.goto('/app/jobs/new');
  await page.getByLabel('Job title').fill('Half-finished job');
  await page.getByRole('link', { name: 'Contractors' }).first().click();   // leave within the autosave delay
  await expect(page.getByRole('heading', { name: 'Contractors', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Jobs' }).first().click();
  await expect(page.getByText(/You have 1 unsent draft/)).toBeVisible();
  await page.getByRole('button', { name: 'View drafts' }).click();
  await expect(page.getByText('Half-finished job')).toBeVisible();
});

test('preferred contractors: star them, then send a job to preferred first', async ({ page }) => {
  await signUp(page);
  const cats = await api(page, 'GET', '/categories');
  const cleaning = cats.find((c: any) => c.name === 'House cleaning').id;
  await addConsentingContractor(page, 'Stella', 'Starr', [cleaning]);
  await addConsentingContractor(page, 'Paul', 'Plain', [cleaning]);
  await addConsentingContractor(page, 'Pia', 'Plain', [cleaning]);

  // star one in the directory, then filter to preferred
  await page.goto('/app/contractors');
  await page.getByRole('switch', { name: 'Stella Starr is preferred' }).click();
  await expect(page.getByRole('switch', { name: 'Stella Starr is preferred' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Preferred', exact: true }).click();
  await expect(page.getByText('Stella Starr').first()).toBeVisible();
  await expect(page.getByText('Paul Plain')).toHaveCount(0);

  // send preferred first
  await page.goto('/app/jobs/new');
  await page.getByLabel('Job title').fill('Preferred-first clean');
  await page.getByRole('group', { name: 'Service category' }).getByRole('button', { name: 'House cleaning' }).click();
  await expect(page.getByRole('button', { name: 'Send to 3 contractors' })).toBeEnabled({ timeout: 15_000 });
  await page.getByRole('radio', { name: /My preferred contractors first/ }).check();
  const send = page.getByRole('button', { name: 'Send to 1 contractor' });
  await expect(send).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByText(/rest of the selection is texted after 30 minutes/)).toBeVisible();
  await send.click();
  await page.waitForURL(/\/app\/jobs\/job_/);
  let links = await smsLinks(page);
  expect(links.map((l) => l.contractor_name)).toEqual(['Stella Starr']);
  await expect(page.getByText(/preferred contractors first, the rest of the selection after 30 min/)).toBeVisible();

  // nobody accepts: once the wait is over, the rest of the category (and only them) is texted
  const jobId = page.url().split('/jobs/')[1]!.split('?')[0];
  const detail = await api(page, 'GET', `/jobs/${jobId}`);
  expect(detail.priority).toMatchObject({ delay_minutes: 30, spec: { type: 'categories' } });
  expect(detail.recipient_spec.preferred_only).toBe(true);
});

test('preferred for one category only, and starring someone while adding them', async ({ page }) => {
  await signUp(page);
  const cats = await api(page, 'GET', '/categories');
  const id = (n: string) => cats.find((c: any) => c.name === n).id;
  const both = await addConsentingContractor(page, 'Bea', 'Both', [id('House cleaning'), id('Plumbing')]);
  await addConsentingContractor(page, 'Cal', 'Cleaner', [id('House cleaning')]);

  // star Bea for plumbing only, from her profile
  await page.goto(`/app/contractors/${both}`);
  await page.getByRole('switch', { name: 'Preferred for Plumbing' }).click();
  await expect(page.getByRole('switch', { name: 'Preferred for Plumbing' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('switch', { name: 'Preferred for House cleaning' })).toHaveAttribute('aria-checked', 'false');

  // a cleaning job sent "preferred first" has nobody preferred; a plumbing job has Bea
  await page.goto('/app/jobs/new');
  await page.getByLabel('Job title').fill('Category star check');
  const chips = page.getByRole('group', { name: 'Service category' });
  await chips.getByRole('button', { name: 'House cleaning' }).click();
  await page.getByRole('radio', { name: /My preferred contractors first/ }).check();
  await expect(page.getByText(/None of your preferred contractors in this selection/)).toBeVisible({ timeout: 15_000 });
  await chips.getByRole('button', { name: 'House cleaning' }).click();
  await chips.getByRole('button', { name: 'Plumbing' }).click();
  await expect(page.getByRole('button', { name: 'Send to 1 contractor' })).toBeEnabled({ timeout: 15_000 });

  // add someone already marked preferred
  await page.goto('/app/contractors');
  await page.getByRole('button', { name: 'Add contractor' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('First name').fill('Nia');
  await dialog.getByLabel('Last name').fill('Newfave');
  await dialog.getByRole('checkbox', { name: /Preferred contractor/ }).check();
  await dialog.getByRole('button', { name: /Add contractor|Save/ }).click();
  await expect(dialog).toHaveCount(0);
  const list = await api(page, 'GET', '/contractors?preferred=1');
  expect(list.items.map((c: any) => c.first_name).sort()).toEqual(['Bea', 'Nia']);
});
