# Deploying NextFlow

Target setup: **Vercel** (web app) + **Neon** (Postgres) + **Clerk** (sign-in) + **Cloudflare R2** (files) + **Anthropic** (AI), with **Trigger.dev** (background jobs with retries), **Stripe**, **Resend** and **Upstash** recommended. Budget about 2–3 hours the first time.

Run `npm run check:env` at any point. It lists what's still missing, without printing secret values.

**In this order:** database and settings (1–7), migrations (1.3), web app (8), background tasks (5.3), schedules (9), then the Chrome extension (12). Updating an existing installation: see [Updating](#updating).

## 1. Database (Neon)

1. Create a project and copy the **pooled** connection string as `DATABASE_URL` (the app uses it). Keep the **direct** connection string (without `-pooler` in the host) for migrations: Prisma Migrate takes a session lock that a transaction pooler doesn't hold reliably.
2. **If your Neon database already has data from the old `db push` setup**, back it up first (Neon → Branches → create a branch). Then baseline it once:

   ```bash
   DATABASE_URL="<direct neon url>" npx prisma migrate resolve --applied 0_init
   ```

3. Apply all migrations (safe to repeat):

   ```bash
   DATABASE_URL="<direct neon url>" npm run db:migrate
   ```

   Every migration after `0_init` is additive or converts data in place; none deletes rows.

   Run this before every deploy that adds a migration: the build doesn't migrate, and new code against an old schema returns errors. The manual **Prisma Migrate Deploy** GitHub workflow does the same; give it the repository secrets `DATABASE_URL` and `DIRECT_DATABASE_URL`, and add required reviewers to its `production` environment.

## 2. Sign-in (Clerk)

1. Create a **production instance** for your domain and copy `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`. `sk_test_` keys are development keys.
2. Team workspaces (optional):
   - Turn on Organizations and add the roles `org:owner` and (optionally) `org:viewer`. Give `org:owner` to the person who runs each team: only an Owner can export or delete a team workspace, and Clerk's default `org:admin` maps to Admin.
   - Set `NEXT_PUBLIC_CLERK_ORGANIZATIONS_ENABLED=true`.
   - Add a webhook to `https://<domain>/api/webhooks/clerk` for these events: `organization.created`, `organization.updated`, `organization.deleted`, `organizationMembership.created`, `organizationMembership.updated`, `organizationMembership.deleted` and `user.deleted`.
   - Set its signing secret as `CLERK_WEBHOOK_SIGNING_SECRET`. Without it, people in teams can't connect their Chrome: it is how NextFlow learns that someone left.
3. Chrome extension: see section 12.

## 3. File storage (Cloudflare R2)

1. Create a **private** bucket (no public access) and an API token with Object Read & Write on it. Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.
2. Add a CORS rule so browsers can upload directly:

   ```json
   [{ "AllowedOrigins": ["https://<domain>"], "AllowedMethods": ["PUT", "GET"], "AllowedHeaders": ["*"], "MaxAgeSeconds": 3600 }]
   ```

## 4. AI (Groq or Anthropic)

Set `GROQ_API_KEY` (free plan: small limits, reads photos but no PDFs) or `ANTHROPIC_API_KEY` (paid, reads PDFs too); details in section 7. Then run `npm run check:ai`: it sends one real text and one real photo, and has to answer -20 for +40 and -60. Make sure `AI_PROVIDER`, `WORKFLOW_AI_PROVIDER`, `INVOICE_AI_PROVIDER` and `LEAD_AI_PROVIDER` are **not** `mock`. The default Anthropic model is `claude-opus-5-5`; override it with `INVOICE_AI_MODEL` / `LEAD_AI_MODEL`. Server-side refusal fallback is turned on in the request.

## 5. Background jobs (Trigger.dev, recommended)

Without Trigger.dev, invoice extraction, lead scoring and workflow runs happen right after the response, inside the same Vercel function (Next.js `after()`). That works, but a job that fails isn't retried and must finish within the function's maximum duration. With Trigger.dev, each job retries up to 3 times.

1. Create a project; set `TRIGGER_PROJECT_REF` and the production `TRIGGER_SECRET_KEY`.
2. Give the Trigger.dev project the same `DATABASE_URL`, AI (`GROQ_API_KEY` or `ANTHROPIC_API_KEY`, and `AI_PROVIDER` if set) and `R2_*` values (Trigger.dev → Environment variables).
3. Deploy the tasks (`execute-workflow`, `extract-invoice`, `qualify-lead`). `trigger.config.ts` reads the project ref from `TRIGGER_PROJECT_REF` (it starts with `proj_`), and the CLI version must match the SDK in `package.json`:

   ```bash
   TRIGGER_PROJECT_REF=proj_... npx trigger.dev@4.9.3 deploy
   ```

Redeploy the tasks whenever `src/trigger/` or the modules they call change.

`trigger.config.ts` builds tasks with the `react-server` condition so the app's `server-only` modules load. A real `trigger.dev deploy` hasn't been run for this version. If the deploy reports a Prisma client or engine problem, add Trigger.dev's Prisma build extension (`@trigger.dev/build`, `prismaExtension`) as their docs describe. Until then, leave `TRIGGER_PROJECT_REF` unset and jobs run in the web function.

## 6. Billing (Stripe, optional)

1. Create two products with **monthly recurring** prices: Starter $29 and Growth $79. Set the price ids as `STRIPE_PRICE_STARTER` and `STRIPE_PRICE_GROWTH`.
2. Set `STRIPE_SECRET_KEY` (live key for launch).
3. Add a webhook endpoint `https://<domain>/api/webhooks/stripe` with events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`. Set its signing secret as `STRIPE_WEBHOOK_SECRET`.
4. Turn on the customer portal (Billing → Customer portal) and allow plan switching between the two prices and cancellation.

Without Stripe, everyone stays on the Free plan and the upgrade buttons explain that billing isn't configured.

## 7. Secrets and optional services

- Security:
  - `APP_ENCRYPTION_KEY`: generate with `openssl rand -base64 32`, set once and never change it. Changing it makes existing webhook secrets unreadable; rotate those instead.
  - `CRON_SECRET`: a long random string.
- `APP_URL=https://<domain>`, also while building: it is written into the public pages for search engines, and into the Chrome extension.
- Email (optional): `RESEND_API_KEY` and a verified `EMAIL_FROM` address.
- Rate limits (required): `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`. Production refuses to run the in-memory limiter, because each server instance would count separately. On exactly one server (a single Docker container) you may set `RATE_LIMIT_ALLOW_MEMORY=true` instead.
- Error tracking (recommended): create a Next.js project in Sentry and set `SENTRY_DSN` (server) and `NEXT_PUBLIC_SENTRY_DSN` (browser). Optional: `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE` (e.g. `0.1`), and for the browser `NEXT_PUBLIC_SENTRY_ENVIRONMENT`, `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE`. Personal data collection is switched off in `src/lib/sentry-privacy.ts`.
- AI: set `GROQ_API_KEY` (free plan: small limits, photos but no PDFs) or `ANTHROPIC_API_KEY` (paid, reads PDFs). With both, Anthropic is used unless `AI_PROVIDER=groq`. `WORKFLOW_AI_PROVIDER`, `INVOICE_AI_PROVIDER` and `LEAD_AI_PROVIDER` choose per feature; never use `mock` in production. The canvas "AI text" step always uses Groq. Optional: `GROQ_TEXT_MODEL`, `GROQ_VISION_MODEL`, `GROQ_MAX_TOKENS_PER_REQUEST`. Run `npm run check:ai` to test the key.
- CSP rollback switch: `CSP_REPORT_ONLY=true` only logs policy violations instead of blocking (see `next.config.ts`).
- Logs: production server logs are one JSON object per line; set `LOG_LEVEL` (`debug`, `info`, `warn`, `error`) to change verbosity.
- AI cost (optional): `AI_PRICES_JSON`, your prices in US dollars per million tokens per model, e.g. `{"claude-opus-5-5":{"input":...,"output":...}}`. Without it the Usage page shows tokens but no cost. See `docs/OBSERVABILITY.md`.
- CI only (optional): `E2E_CLERK_USER_EMAIL` repository secret for the signed-in browser journeys; `ANTHROPIC_API_KEY` secret for the manual AI extraction eval workflow.
- Legal pages: `NEXT_PUBLIC_LEGAL_ENTITY`, `NEXT_PUBLIC_LEGAL_ADDRESS`, `NEXT_PUBLIC_CONTACT_EMAIL`, `NEXT_PUBLIC_LEGAL_JURISDICTION`. After a lawyer reviews `/privacy`, `/terms` and `/dpa`, set `NEXT_PUBLIC_LEGAL_REVIEWED=true` to remove the template banner.

## 8. Web app (Vercel)

1. Import the GitHub repository. The framework is detected from `vercel.json`. Build command `npm run build`, install command `npm ci --legacy-peer-deps`.
2. Add every variable above under Project → Settings → Environment Variables (Production).
3. Check them:

   ```bash
   vercel env pull .env.production.local && npm run check:env
   ```

4. Deploy, then add your domain and update `APP_URL`, Clerk, Stripe, R2 CORS and webhooks to use it.

### Alternative: any container host (Docker)

The `Dockerfile` builds a production image (non-root user, health check on `/api/health`). `NEXT_PUBLIC_*` values are compiled into the browser bundle, so pass them as build arguments; pass every server secret at runtime.

Put the container behind a reverse proxy or load balancer that appends the caller's address to `X-Forwarded-For`. Per-IP rate limits use the entry that your proxies added: set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the app (default `1`). Don't expose the container directly, or callers can choose their own address.

```bash
docker build -t nextflow --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_... --build-arg APP_URL=https://<domain> .
docker run --rm -e DATABASE_URL=... nextflow npx prisma migrate deploy
docker run -d -p 3000:3000 --env-file .env.production nextflow
```

When you start the server yourself, don't use `next start --hostname 127.0.0.1`: Next.js then answers no request at all. Leave the option out, or use `localhost` or `0.0.0.0`.

For local development in containers, `docker compose up --build` starts Postgres, applies migrations and runs the app with hot reload on http://localhost:3000.

## 9. Schedules

`/api/cron/reminders` (lead reminders, and failing runs whose process died) and `/api/cron/apps` (tools that run every hour, day or week) must be called every few minutes. Pick one option:

- **GitHub Actions (any Vercel plan):** `.github/workflows/reminders.yml` and `app-schedules.yml` run every 10 minutes. Set the repository variable `APP_URL` and the secret `CRON_SECRET`.
- **Vercel Cron (Pro plan):** add this to `vercel.json`. Vercel sends the `CRON_SECRET` automatically.

  ```json
  "crons": [
    { "path": "/api/cron/reminders", "schedule": "*/5 * * * *" },
    { "path": "/api/cron/apps", "schedule": "*/10 * * * *" }
  ]
  ```

## 10. CI

`.github/workflows/ci.yml` runs a production dependency audit (fails on high or critical advisories), type-check, lint, tests with a coverage floor (against a throwaway Postgres service), the build, a Docker image build, and the Chrome extension in a real browser (a separate job that needs no secrets). To require these checks before merging, see `docs/BRANCH_PROTECTION.md`. The end-to-end smoke test (browser sign-in redirect) runs only when the first three secrets below are set and is skipped otherwise. Repository secrets: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `DATABASE_URL` (used only to start the app for the end-to-end smoke test) and `TRIGGER_SECRET_KEY`.

## 11. Smoke test after deploy

1. `https://<domain>/api/health?deep=1` → `{"ok":true,"database":"ok"}`.
2. Open `/`, `/pricing`, `/docs`, `/privacy` while signed out.
3. Sign up with a new account. You land in a personal workspace.
4. Upload a real invoice. It reaches *Needs review* with sensible fields. Approve it and export the CSV.
5. Create a hosted form source, submit it from a private window, and check the lead is scored. Draft and approve a follow-up.
6. Schedule a reminder 10 minutes out. After the runner fires, it shows as sent (and is emailed if Resend is set up).
7. Stripe test or live: upgrade to Starter. Settings shows Starter within seconds. Open Manage billing.
8. Press **Create**, describe a tool that adds up a photo, try it with a photo of `+40` and `-60` (the answer is -20), publish and run it.
9. Chrome: connect the extension, right-click selected text and run a tool, insert the answer, then disconnect.
10. `https://<domain>/robots.txt` and `/sitemap.xml` show your domain, and a link to the homepage shows its picture in a chat app.
11. Restore drill: create a Neon branch from a point in time and connect to it once. That proves backups work.

### How large files can be

One request carries at most 4.3 MB, so files can be 3 MB, all files of one run together. A schedule or test case that was saved with a file of 3 to 4 MB is refused from now on: choose a smaller file there. The numbers are in `chrome-extension/limits.js`, for the website, the server and the extension at once.

- **Why:** Vercel refuses requests over 4.5 MB before NextFlow sees them, and a file grows by a third on the way. Photos are made smaller in the browser first, so they are rarely affected. Invoices are not either: they go straight to R2.
- **On your own server** you can raise both numbers. Then also set `experimental.proxyClientMaxBodySize` in `next.config.ts` (Next.js cuts off everything after 10 MB otherwise), `serverActions.bodySizeLimit`, and the limit of your proxy (nginx: `client_max_body_size`), and make a new extension zip.
- **Vercel's 20 MB beta** (`VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`, Pro or Enterprise) was not tried.
- **Answers** have the same 4.5 MB limit unless they are streamed. The canvas gets small pictures while it follows a run, and the data export is streamed. The result of a tool is sent whole: a tool whose answer is several large pictures at once can fail there. None of this was tested on a real Vercel deployment; check it with a 3 MB PDF and a data export after the first one.

## 12. Chrome extension

1. **Before it is in the store** you can use it from a file. Run `npm run extension:zip` with `APP_URL` set (or `npm run extension:zip -- https://<domain>`), unzip `dist/nextflow-extension-<version>.zip` and load the folder on `chrome://extensions` (Developer mode, Load unpacked). Chrome shows an id of 32 letters there.
2. Set `CHROME_EXTENSION_IDS` to that id and deploy again, so people can connect with one click. Without it they can only paste an API key. For teams the Clerk webhook of section 2 has to work.
3. **Publish it** with `docs/CHROME_WEB_STORE.md`: texts, permission reasons, pictures and every step. It needs your own Chrome Web Store developer account. The store gives the extension another id as soon as you upload the zip: add it to `CHROME_EXTENSION_IDS` and deploy before you submit (several ids are separated by commas).
4. **After Google approves it:** set `NEXT_PUBLIC_CHROME_STORE_URL` to its store page, take test ids out of `CHROME_EXTENSION_IDS`, and build and deploy again. The homepage, docs and settings then link to the store.

## Updating

1. Back up the database (Neon: create a branch).
2. Run `npm run check:env` with the production settings; new since the last release: `CHROME_EXTENSION_IDS`, `NEXT_PUBLIC_CHROME_STORE_URL` (both optional), and `user.deleted` in the Clerk webhook.
3. **Migrations first**: `DATABASE_URL="<direct neon url>" npx prisma migrate deploy`. The version that is still running works with the new schema; new code on the old schema does not. All but one only add tables, columns and indexes. **The exception is `20261231040000_answers_keep_their_order`: read the next section before you run it.**
4. Deploy the web app.
5. Redeploy the Trigger.dev tasks, if you use them: they run the same workflow steps, and an old task doesn't know the Calculate step.
6. When files in `chrome-extension/` changed: raise `version` in `manifest.json`, make a new zip and upload it.

### The migration that stops the app for a while

`20261231040000_answers_keep_their_order` changes the type of five columns. Postgres writes `WorkflowReview`, `AppRecord` and `WorkflowRun` anew for that, and lets nobody read or write them until all three are done. Runs, results, history, approvals and records don't answer meanwhile, and running workflows can fail.

1. **Look how large they are:**
   `SELECT relname, pg_size_pretty(pg_total_relation_size(oid)) FROM pg_class WHERE relname IN ('WorkflowRun', 'AppRecord', 'WorkflowReview');`
   Runs keep the photos and PDFs that were submitted, so a thousand runs with a photo can be 1 GB.
2. **Free space:** at least the size of these tables again, until it is done. On Neon it also counts as written data in the history you pay for.
3. **Time:** 1 GB took 26 seconds in a test on a small computer (Postgres 16, 1,000 runs of 1 MB). A small Neon compute can be slower: try it on a Neon branch of your production data first, which also shows the time.
4. **When:** at a quiet hour. Pause the schedulers that call `/api/cron/*`, and wait until no run is going (`SELECT count(*) FROM "WorkflowRun" WHERE status = 'running';`). A few seconds need no announcement; for minutes, tell people.
5. **If it says `canceling statement due to lock timeout`:** something used a table for more than 10 seconds. Nothing was changed. Prisma has noted the migration as failed and does nothing more until you run
   `npx prisma migrate resolve --rolled-back 20261231040000_answers_keep_their_order`
   and then `npx prisma migrate deploy` again. The same goes for a full disk or a lost connection: it happens whole or not at all.
6. **If the tables are too large for a pause** (tens of GB): don't run it as it is. Add new `json` columns, copy in parts while the app runs, and swap the names; ask a developer. Deleting old runs first may be enough.

Checked by hand here with `psql`, not with Prisma against Neon.

## Rollback

- **App:** Vercel → Deployments → promote the previous deployment.
- **Database:** migrations are forward-only. If you have to undo, create a Neon branch from before the release and point `DATABASE_URL` at it.
- **Trigger.dev:** redeploy the previous tasks version from its dashboard.
