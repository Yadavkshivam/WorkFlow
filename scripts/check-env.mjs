#!/usr/bin/env node
// Checks that production configuration is complete before a deploy.
//   npm run check:env              -> reads the shell env plus .env.production*.local / .env
//   vercel env pull .env.production.local && npm run check:env
// Exits 1 if anything required is missing or invalid. Never prints secret values.
import nextEnv from '@next/env';

nextEnv.loadEnvConfig(process.cwd(), false, { info: () => {}, error: console.error });
const env = process.env;

const problems = [];
const warnings = [];
const has = (key) => Boolean(env[key] && env[key].trim());
const need = (key, why) => {
  if (!has(key)) problems.push(`${key} is missing — ${why}`);
};
const want = (key, why) => {
  if (!has(key)) warnings.push(`${key} is not set — ${why}`);
};

// Core
need('DATABASE_URL', 'Neon Postgres connection string');
if (has('DATABASE_URL') && /localhost|127\.0\.0\.1/.test(env.DATABASE_URL)) problems.push('DATABASE_URL points to localhost; production refuses it');
if (env.ALLOW_LOCAL_DATABASE === 'true') problems.push('ALLOW_LOCAL_DATABASE=true is for CI only; remove it');
need('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'Clerk production instance');
need('CLERK_SECRET_KEY', 'Clerk production instance');
if (has('CLERK_SECRET_KEY') && env.CLERK_SECRET_KEY.startsWith('sk_test_')) warnings.push('CLERK_SECRET_KEY is a development key (sk_test_); use the production instance for launch');
need('APP_URL', 'public https URL used in links, emails and Stripe redirects');
if (has('APP_URL')) {
  try {
    const { protocol, hostname, pathname } = new URL(env.APP_URL);
    if (protocol !== 'https:') problems.push('APP_URL must start with https://');
    if (/(^|\.)example\.(com|org|net)$/.test(hostname)) problems.push('APP_URL is still the example address');
    if (pathname !== '/') warnings.push('APP_URL should be only the address of the website, without a path');
  } catch {
    problems.push('APP_URL is not a full address, such as https://nextflow.your-company.com');
  }
}

// Security
need('APP_ENCRYPTION_KEY', 'encrypts webhook secrets (openssl rand -base64 32)');
if (has('APP_ENCRYPTION_KEY') && Buffer.from(env.APP_ENCRYPTION_KEY, 'base64').length !== 32) problems.push('APP_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
need('CRON_SECRET', 'protects /api/cron/reminders and /api/cron/apps');
want('CLERK_WEBHOOK_SIGNING_SECRET', 'needed if Clerk Organizations (team workspaces) are enabled, and for personal accounts too: without it (and the user.deleted event) the Chrome extension of a deleted account keeps working');

// Chrome extension
want('CHROME_EXTENSION_IDS', 'lets people connect the Chrome extension with one click; they need a pasted API key otherwise');
for (const id of (env.CHROME_EXTENSION_IDS ?? '').split(',').map((item) => item.trim()).filter(Boolean)) {
  if (!/^[a-p]{32}$/.test(id)) problems.push(`CHROME_EXTENSION_IDS contains "${id}", which is not an extension id (32 letters from a to p)`);
  if (id === 'agkopnnhoaedfdaidlpgicjhdoljagcd') warnings.push('CHROME_EXTENSION_IDS lists the id of the extension loaded from this repository; anyone can build one with that id, so list it only while testing');
}
if (has('CHROME_EXTENSION_IDS') && env.NEXT_PUBLIC_CLERK_ORGANIZATIONS_ENABLED === 'true' && !has('CLERK_WEBHOOK_SIGNING_SECRET')) {
  problems.push('CLERK_WEBHOOK_SIGNING_SECRET is missing — people in teams cannot connect Chrome without it');
}

if (has('NEXT_PUBLIC_CHROME_STORE_URL')) {
  if (!/^https:\/\/(chromewebstore|chrome)\.google\.com\//.test(env.NEXT_PUBLIC_CHROME_STORE_URL)) problems.push('NEXT_PUBLIC_CHROME_STORE_URL must be the extension\'s page on https://chromewebstore.google.com/');
  else if (!has('CHROME_EXTENSION_IDS')) problems.push('CHROME_EXTENSION_IDS is missing — people who install the extension from the store could not connect it');
  else if (!env.CHROME_EXTENSION_IDS.split(',').some((id) => env.NEXT_PUBLIC_CHROME_STORE_URL.includes(id.trim()))) warnings.push('NEXT_PUBLIC_CHROME_STORE_URL shows an extension whose id is not in CHROME_EXTENSION_IDS');
}

// AI
if (!has('ANTHROPIC_API_KEY')) need('GROQ_API_KEY', 'AI for workflows, invoices and leads (or set ANTHROPIC_API_KEY)');
if (env.AI_PROVIDER === 'anthropic') need('ANTHROPIC_API_KEY', 'AI_PROVIDER=anthropic');
if (env.AI_PROVIDER === 'groq') need('GROQ_API_KEY', 'AI_PROVIDER=groq');
want('GROQ_API_KEY', 'the "AI text" step on the canvas; it fails without it');
for (const key of ['AI_PROVIDER', 'INVOICE_AI_PROVIDER', 'LEAD_AI_PROVIDER', 'WORKFLOW_AI_PROVIDER']) {
  if (env[key] === 'mock') problems.push(`${key}=mock is for development only; remove it`);
}

// Storage
for (const key of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']) need(key, 'private invoice file storage');

// Background jobs: without Trigger.dev they run after the response inside the
// web function (no automatic retries, bounded by the function's max duration).
want('TRIGGER_PROJECT_REF', 'durable background jobs with retries (Trigger.dev); jobs otherwise run in the web function');
if (has('TRIGGER_PROJECT_REF')) need('TRIGGER_SECRET_KEY', 'Trigger.dev secret key for the project');

// Billing
const billing = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_STARTER', 'STRIPE_PRICE_GROWTH'];
if (billing.some(has)) for (const key of billing) need(key, 'all four Stripe settings are needed together');
else warnings.push('Stripe is not configured — only the Free plan can be used');
if (has('STRIPE_SECRET_KEY') && env.STRIPE_SECRET_KEY.startsWith('sk_test_')) warnings.push('STRIPE_SECRET_KEY is a test-mode key');

// Optional services
want('RESEND_API_KEY', 'reminder emails (reminders still show in the app)');
if (has('RESEND_API_KEY')) need('EMAIL_FROM', 'sender address for reminder emails');
// Rate limits: required, because in-memory counters are per instance.
if (env.RATE_LIMIT_ALLOW_MEMORY === 'true') warnings.push('RATE_LIMIT_ALLOW_MEMORY=true: rate limits are per instance; only safe with exactly one server');
else {
  need('UPSTASH_REDIS_REST_URL', 'rate limits shared across server instances (or RATE_LIMIT_ALLOW_MEMORY=true on a single server)');
  need('UPSTASH_REDIS_REST_TOKEN', 'Upstash token');
}

// Public details shown on legal pages
want('NEXT_PUBLIC_LEGAL_ENTITY', 'company name on legal pages and footer');
want('NEXT_PUBLIC_LEGAL_ADDRESS', 'registered address on legal pages');
want('NEXT_PUBLIC_CONTACT_EMAIL', 'support address on legal pages');
want('NEXT_PUBLIC_LEGAL_JURISDICTION', 'governing law in the terms');
if (env.NEXT_PUBLIC_LEGAL_REVIEWED !== 'true') warnings.push('NEXT_PUBLIC_LEGAL_REVIEWED is not "true" — legal pages show the "template" banner until reviewed');

for (const line of warnings) console.log(`  warn  ${line}`);
for (const line of problems) console.log(`  FAIL  ${line}`);
console.log(problems.length ? `\n${problems.length} required setting(s) need attention.` : '\nAll required production settings are present.');
process.exit(problems.length ? 1 : 0);
