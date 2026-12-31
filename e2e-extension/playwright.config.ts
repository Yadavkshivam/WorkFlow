import { defineConfig } from '@playwright/test';

// Tests the Chrome extension in chrome-extension/, loaded in a real Chromium,
// against a small local stand-in for the public API (fake-nextflow.ts). Needs
// no database, no Clerk and no network.
//   npx playwright install chromium && npm run test:extension
// CHROMIUM_PATH uses a browser that is already on this computer instead.
export default defineConfig({
  testDir: '.',
  outputDir: '../test-results/extension',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Every test starts its own browser.
  workers: process.env.CI ? 2 : 4,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? 'github' : 'list',
});
