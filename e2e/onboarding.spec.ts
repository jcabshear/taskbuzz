import { devices, expect, test } from '@playwright/test';
import { api, randomPhone, signUp, smsLinks } from './helpers';

/**
 * Steps 2–4 of the acceptance workflow through the real UI: the business shares an onboarding link,
 * a contractor registers on a phone and gives explicit SMS consent, and only then can they be sent a job.
 */
test('contractor onboards from a shared link, consents, and then receives a job', async ({ page, browser }) => {
  await signUp(page);
  const link = await api(page, 'POST', '/onboarding-links', { label: 'e2e' });
  const phoneNumber = randomPhone();

  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const c = await ctx.newPage();
  await c.goto(new URL(link.url).pathname);
  await c.getByLabel('First name').fill('Nora');
  await c.getByLabel('Last name').fill('Field');
  await c.getByLabel('Mobile number').fill(phoneNumber);
  await c.getByRole('button', { name: 'Continue' }).click();
  await c.getByRole('group', { name: 'Service categories' }).getByRole('button', { name: 'House cleaning' }).click();
  await c.getByRole('button', { name: 'Continue' }).click();
  await c.getByRole('button', { name: 'Continue' }).click();               // insurance step is optional

  // Consent: required disclosures are on screen, the box starts unchecked, and nothing can be agreed until it is ticked.
  await expect(c.getByRole('heading', { name: 'Get jobs by text?' })).toBeVisible();
  const box = c.getByRole('checkbox');
  await expect(box).not.toBeChecked();
  await expect(c.getByText(/depends on how much work comes up/).first()).toBeVisible();
  await expect(c.getByText(/reply STOP at any time/).first()).toBeVisible();
  await expect(c.getByText(/Saying yes is optional/)).toBeVisible();
  await expect(c.getByRole('link', { name: 'Privacy Policy' })).toBeVisible();
  await expect(c.getByRole('link', { name: 'SMS Terms', exact: true })).toBeVisible();
  await expect(c.getByRole('button', { name: 'Agree and finish' })).toBeDisabled();
  await box.check();
  await c.getByRole('button', { name: 'Agree and finish' }).click();
  await expect(c.getByRole('heading', { name: /You’re in, Nora/ })).toBeVisible();

  // The business sees them as reachable, with the consent on record.
  await page.goto('/app/contractors');
  await expect(page.getByText('Nora Field').first()).toBeVisible();
  const list = await api(page, 'GET', '/contractors?q=Nora');
  expect(list.items[0]).toMatchObject({ sms_consent: 'granted', status: 'active' });
  const detail = await api(page, 'GET', `/contractors/${list.items[0].id}`);
  expect(detail.consents[0]).toMatchObject({ status: 'granted', source: 'onboarding_form' });

  // …and a job sent to "House cleaning" now reaches them.
  const cats = await api(page, 'GET', '/categories');
  const cleaning = cats.find((k: any) => k.name === 'House cleaning').id;
  const job = await api(page, 'POST', '/jobs', { title: 'Deep clean', category_ids: [cleaning], schedule_type: 'asap' });
  const res = await api(page, 'POST', `/jobs/${job.id}/publish`, { spec: { type: 'categories', category_ids: [cleaning] } });
  expect(res.recipients).toBe(1);
  const links = await smsLinks(page);
  await c.goto(links[0]!.link);
  await expect(c.getByRole('heading', { name: 'Deep clean' })).toBeVisible();
  await ctx.close();
});

test('a contractor who declines texts is registered but can never be texted', async ({ page, browser }) => {
  await signUp(page);
  const link = await api(page, 'POST', '/onboarding-links', {});
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const c = await ctx.newPage();
  await c.goto(new URL(link.url).pathname);
  await c.getByLabel('First name').fill('Sam');
  await c.getByLabel('Last name').fill('Skip');
  await c.getByLabel('Mobile number').fill(randomPhone());
  await c.getByRole('button', { name: 'Continue' }).click();
  // A work type is required: without one they would never be matched to a job.
  await c.getByRole('button', { name: 'Continue' }).click();
  await expect(c.getByText('Pick at least one kind of work')).toBeVisible();
  await c.getByRole('group', { name: 'Service categories' }).getByRole('button', { name: 'Plumbing' }).click();
  await c.getByRole('button', { name: 'Continue' }).click();
  await c.getByRole('button', { name: 'Continue' }).click();
  await c.getByRole('button', { name: 'Continue without text messages' }).click();
  // some builds confirm this choice in a dialog
  const confirm = c.getByRole('dialog').getByRole('button').last();
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await expect(c.getByRole('heading', { name: /You’re in, Sam/ })).toBeVisible();
  const list = await api(page, 'GET', '/contractors?q=Sam');
  expect(list.items[0].sms_consent).toBe('none');
  const job = await api(page, 'POST', '/jobs', { title: 'Anything' });
  const res = await api(page, 'POST', `/jobs/${job.id}/publish`, { spec: { type: 'all' } });
  expect(res.error.code).toBe('no_recipients');
  await ctx.close();
});

test('core screens render on desktop and phone without errors or horizontal scroll', async ({ page }) => {
  await signUp(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    for (const path of ['/', '/features', '/pricing', '/sms-terms', '/app', '/app/jobs', '/app/jobs?view=calendar', '/app/jobs/new', '/app/contractors', '/app/categories', '/app/messages', '/app/analytics', '/app/settings', '/app/settings/compliance', '/app/dev']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} @${size.width}`).toBeLessThanOrEqual(1);
      await expect(page.locator('h1').first(), `${path} @${size.width}`).toBeVisible();
    }
  }
  expect(errors).toEqual([]);
});

test('reduced-motion preference disables animation', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto('/');
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getComputedTiming().duration as number) > 1).length);
  expect(running).toBe(0);
  await ctx.close();
});

test('every screen has its own title, and keyboard focus follows navigation', async ({ page }) => {
  await signUp(page);
  await page.goto('/app');
  await expect(page).toHaveTitle(/^Dashboard · /);
  await page.getByRole('link', { name: 'Contractors' }).first().click();
  await expect(page).toHaveTitle(/^Contractors · /);
  await expect(page.getByRole('heading', { level: 1, name: 'Contractors' })).toBeFocused();
  await page.getByRole('link', { name: 'Jobs' }).first().click();
  await expect(page).toHaveTitle(/^Jobs · /);
  // tabs follow the arrow-key pattern
  await page.getByRole('tab', { name: 'Active' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Open' })).toHaveAttribute('aria-selected', 'true');
  // a menu returns focus to its button on Escape
  const menu = page.getByRole('button', { name: 'Account menu' }).first();
  await menu.click();
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
});

test('sign-up shows validation errors on the field itself', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Sam');
  await page.getByLabel('Business name').fill('Sam Office');
  await page.getByLabel('Work email').fill(`sam-${Date.now()}@example.test`);
  await page.getByLabel('Password').fill('short');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  const pw = page.getByLabel('Password');
  await expect(pw).toHaveAttribute('aria-invalid', 'true');
  await expect(pw).toBeFocused();
  await expect(page.getByText('Password must be at least 10 characters.')).toBeVisible();
});
