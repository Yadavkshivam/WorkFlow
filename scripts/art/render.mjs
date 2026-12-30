// Draws a picture from an HTML file in this folder:
//   node scripts/art/render.mjs og.html src/app/opengraph-image.png 1200 630
// Uses Playwright's Chromium, or the browser in CHROMIUM_PATH.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const [source, target, width, height] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) } });
await page.goto(pathToFileURL(path.join(import.meta.dirname, source)).href);
await page.screenshot({ path: target });
await browser.close();
