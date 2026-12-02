import { expect, type Page } from '@playwright/test';

export const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const randomPhone = () => `970555${String(1000 + Math.floor(Math.random() * 8999))}`;

/** Authenticated API call from inside the page (same cookies + CSRF token the app uses). */
export async function api(page: Page, method: string, path: string, body?: unknown): Promise<any> {
  return page.evaluate(async ([method, path, body]) => {
    const me: any = await (await fetch('/api/auth/me')).json();
    const r = await fetch('/api' + path, { method: method as string, headers: { 'content-type': 'application/json', 'x-csrf-token': me.csrf_token ?? '' }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, [method, path, body] as const);
}

/** Sign up through the UI and confirm the email through the development mailbox. */
export async function signUp(page: Page, orgName = `Summit Realty ${uniq()}`) {
  const email = `owner-${uniq()}@example.test`;
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Olive Owner');
  await page.getByLabel('Business name').fill(orgName);
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('**/app');
  await expect(page.getByText(/Confirm .* to send jobs/)).toBeVisible();
  const mails = await api(page, 'GET', '/dev/emails');
  const token = /token=([\w-]+)/.exec(mails.items[0].body)![1];
  await page.goto(`/verify-email?token=${token}`);
  await expect(page.getByText('Your email is confirmed')).toBeVisible();
  return { email, orgName };
}

export async function addConsentingContractor(page: Page, first: string, last: string, categoryIds: string[] = []) {
  const c = await api(page, 'POST', '/contractors', { first_name: first, last_name: last, phone: randomPhone(), category_ids: categoryIds });
  await api(page, 'POST', `/contractors/${c.id}/consent`, { status: 'granted', attestation: 'Signed consent form on file (test fixture)', consent_date: new Date().toISOString().slice(0, 10) });
  return c.id as string;
}

/** Links "received by text", newest first, from the mock SMS adapter. */
export async function smsLinks(page: Page): Promise<{ link: string; contractor_name: string; body: string }[]> {
  const sms = await api(page, 'GET', '/dev/sms');
  return sms.items.filter((m: any) => m.link && m.kind === 'job_notification');
}
export const futureDate = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
