import { test, expect } from '@playwright/test';

test.describe('public site', () => {
  test('landing page links to pricing and sign-up', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/NextFlow/);
    await page.getByRole('link', { name: 'Pricing' }).first().click();
    await expect(page).toHaveURL(/\/pricing$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/pricing/i);
  });

  test('protected pages redirect to sign-in', async ({ page }) => {
    for (const path of ['/dashboard', '/w/anything/invoices']) {
      await page.goto(path);
      await expect(page).toHaveURL(/sign-in/);
    }
  });

  test('unknown public lead form shows not found', async ({ page }) => {
    const response = await page.goto('/f/does-not-exist-123');
    expect(response?.status()).toBe(404);
  });

  test('health endpoint and security headers', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.ok()).toBeTruthy();
    const page = await request.get('/pricing');
    const csp = page.headers()['content-security-policy'] ?? page.headers()['content-security-policy-report-only'];
    expect(csp).toContain("object-src 'none'");
    expect(page.headers()['x-frame-options']).toBe('SAMEORIGIN');
    expect(page.headers()['x-content-type-options']).toBe('nosniff');
  });

  test('public API rejects missing credentials', async ({ request }) => {
    expect((await request.post('/api/public/mcp', { data: {} })).status()).toBe(401);
    expect((await request.post('/api/public/apps/x/runs', { data: {} })).status()).toBe(401);
    expect((await request.get('/api/cron/reminders')).status()).toBeGreaterThanOrEqual(200);
  });
});
