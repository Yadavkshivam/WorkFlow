#!/usr/bin/env node
// Makes the zip for the Chrome Web Store, for one NextFlow address:
//   npm run extension:zip -- https://nextflow.your-company.com
//   npm run extension:zip                  -> uses APP_URL (shell, .env.production.local, .env)
//   npm run extension:zip -- http://localhost:3000 --allow-http   -> only for a test
// See docs/CHROME_WEB_STORE.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import nextEnv from '@next/env';
import { collectExtension, websiteAddress, zip } from './extension-package.mjs';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const allowHttp = args.includes('--allow-http');
const [given, ...more] = args.filter((arg) => arg !== '--allow-http');

try {
  if (more.length || given?.startsWith('-')) throw new Error(`I don't understand "${[given, ...more].join(' ')}". Give one address, and --allow-http only for a test.`);
  if (!given) nextEnv.loadEnvConfig(root, false, { info: () => {}, error: console.error });
  const origin = websiteAddress(given ?? process.env.APP_URL, { allowHttp });
  const files = collectExtension(path.join(root, 'chrome-extension'), origin);
  const { version } = JSON.parse(files.get('manifest.json').toString());
  // Each upload to the store needs a higher version than the last one.
  const target = path.join(root, 'dist', `nextflow-extension-${version}${origin.startsWith('https:') ? '' : '-TEST-ONLY'}.zip`);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, zip(files));
  console.log(`Made for ${origin}\n${[...files].map(([name, bytes]) => `  ${name} (${bytes.length} bytes)`).join('\n')}\n\nCreated ${path.relative(root, target)}, version ${version}.`);
  if (!origin.startsWith('https:')) console.log('For a test only: the Chrome Web Store needs an https address.');
} catch (error) {
  console.error(`No zip was made. ${error.message}`);
  process.exit(1);
}
