import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { clerk, setupClerkTestingToken } from '@clerk/testing/playwright';

// The main signed-in journeys. They need a test user in a Clerk *development*
// instance that already belongs to a workspace, and the app running with
// AI_PROVIDER=mock so extraction and qualification finish without a real model:
//   E2E_CLERK_USER_EMAIL=you+clerk_test@example.com  CLERK_SECRET_KEY=sk_test_...
// Without those variables the whole file is skipped.
const email = process.env.E2E_CLERK_USER_EMAIL;
test.skip(!email || !process.env.CLERK_SECRET_KEY, 'Set E2E_CLERK_USER_EMAIL and CLERK_SECRET_KEY to run signed-in journeys.');
test.describe.configure({ mode: 'serial' });

let workspaceBase = '';

async function signIn(page: Page) {
  await setupClerkTestingToken({ page });
  await page.goto('/sign-in');
  await clerk.signIn({ page, emailAddress: email! });
  await page.goto('/w');
  await page.waitForURL(/\/w\/[^/]+/);
  workspaceBase = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test('upload an invoice, review it and approve it', async ({ page }) => {
  await page.goto(`${workspaceBase}/invoices`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload invoices' }).click();
  await (await chooser).setFiles(path.join(__dirname, 'fixtures', 'sample-invoice.pdf'));

  // The new invoice appears in the list; open it once extraction has finished.
  const row = page.getByRole('link', { name: /sample-invoice|INV-E2E-001/ }).first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  await row.click();
  await expect(page.getByText(/Ready for approval|Needs review|Approved/)).toBeVisible({ timeout: 60_000 });

  const approve = page.getByRole('button', { name: /^Approve$/ });
  if (await approve.isVisible()) {
    await approve.click();
    await expect(page.getByText(/Approved/).first()).toBeVisible();
  }
});

test('capture a lead and move it through the pipeline', async ({ page }) => {
  const name = `E2E Lead ${Date.now()}`;
  await page.goto(`${workspaceBase}/leads`);
  await page.getByRole('button', { name: 'New lead' }).click();
  await page.getByPlaceholder('Name *').fill(name);
  await page.getByPlaceholder('Email').fill(`e2e-${Date.now()}@example.com`);
  await page.getByPlaceholder('Company').fill('Example Co');
  await page.getByRole('button', { name: 'Add lead' }).click();
  await expect(page.getByText(name)).toBeVisible({ timeout: 30_000 });

  const move = page.getByRole('combobox', { name: `Move ${name}` });
  if (await move.isVisible()) {
    await move.selectOption({ index: 1 });
    await expect(page.getByText(name)).toBeVisible();
  }
});

test('billing shows the current plan and upgrade options', async ({ page }) => {
  await page.goto(`${workspaceBase}/settings`);
  // Stripe checkout itself is not exercised: it leaves the app.
  await expect(page.getByText(/plan/i).first()).toBeVisible();
  const upgrade = page.getByRole('button', { name: /Upgrade to/ }).first();
  const manage = page.getByRole('button', { name: /Manage billing/i });
  await expect(upgrade.or(manage)).toBeVisible();
});
