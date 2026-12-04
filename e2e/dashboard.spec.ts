import { test, expect } from '@playwright/test';

test.describe('Dashboard Flow', () => {
  test('should redirect unauthenticated users to sign-in', async ({ page }) => {
    await page.goto('/dashboard');
    // Clerk should redirect to the sign-in page
    await expect(page).toHaveURL(/.*sign-in.*/);
  });
});
