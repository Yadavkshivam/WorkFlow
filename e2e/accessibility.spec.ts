import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// WCAG 2.1 A/AA checks on every page a visitor can reach without signing in.
// Signed-in pages are covered by journeys.spec.ts when test credentials exist.
const PUBLIC_PAGES = ['/', '/pricing', '/docs', '/privacy', '/terms', '/dpa'];

for (const path of PUBLIC_PAGES) {
  test(`no WCAG A/AA violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('main, body').first()).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} element(s) — ${v.help}`);
    expect(summary, summary.join('\n')).toEqual([]);
  });
}
