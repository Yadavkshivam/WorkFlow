# Operations

How NextFlow is run day to day: environments, backups, background jobs and
what to do when something breaks. Deployment steps are in `DEPLOYMENT.md`.

## Environments

| | Local | Staging | Production |
| --- | --- | --- | --- |
| Purpose | Development | Test a release with production-like settings before customers see it | Customers |
| Web app | `npm run dev` or `docker compose up` | Vercel project `nextflow-staging` (or the Production project's Preview env) on `staging.<domain>` | Vercel project `nextflow` on `<domain>` |
| Deploys from | Working tree | `main` after CI passes | Git tag `v*` / promote a tested staging build |
| Database | Docker Postgres (`nextflow_dev`, `nextflow_test`) | Neon branch `staging` (copy of production schema, synthetic data) | Neon `main` branch |
| Sign-in | Clerk development instance | Clerk development instance (separate from local is optional) | Clerk production instance |
| AI | `AI_PROVIDER=mock` or a dev Anthropic key | Anthropic key with a low spend limit | Anthropic production key |
| Billing | Off | Stripe test mode | Stripe live mode |
| Jobs | In-process (`after()`) | Trigger.dev `staging` environment | Trigger.dev `prod` environment |
| Files | `.data/storage` | R2 bucket `nextflow-staging` | R2 bucket `nextflow` |
| Error tracking | Off | Sentry, `SENTRY_ENVIRONMENT=staging` | Sentry, `SENTRY_ENVIRONMENT=production` |

Rules:
- Staging and production never share a database, bucket, Stripe mode, API keys
  or webhook secrets. Copying production data into staging is not allowed
  (personal and financial data); use `npx prisma db seed`-style synthetic data.
- Every migration runs on staging first (`npx prisma migrate deploy`), then
  production. Migrations must be backwards compatible with the previous
  release, so a rollback of the app never needs a schema rollback.
- `npm run check:env` must pass against each environment's variables before
  its first deploy.

### Setting up staging (one time)

1. Neon: create a branch `staging` from `main`, then reset it to an empty
   schema and run `npx prisma migrate deploy` against it.
2. Vercel: create the project (or use the Preview environment) and add the
   staging variables from the table above; attach `staging.<domain>`.
3. Clerk: add `staging.<domain>` to the allowed origins of the instance used.
4. Stripe (test mode): create the two prices and a webhook to
   `https://staging.<domain>/api/webhooks/stripe`.
5. Trigger.dev: `npx trigger.dev deploy --env staging`.

## Backups and restore

| Layer | What | Recovery point |
| --- | --- | --- |
| Neon point-in-time restore | Continuous WAL history (7 days on Launch plan, 30 on Scale) | Any second in the window |
| `scripts/db-backup.sh` | Logical dump (`pg_dump -Fc`) you keep off-platform | Time of the dump |
| R2 | Invoice files; enable bucket versioning / lifecycle rules in Cloudflare | Per object version |

**Weekly drill:** `.github/workflows/backup-drill.yml` dumps production (with a
read-only role in the `BACKUP_DATABASE_URL` secret), restores it into a
throwaway Postgres in the runner and compares row counts. A red run means
backups cannot be trusted; fix it before anything else.

Manual backup and check:

```bash
DATABASE_URL=<read-only production url> scripts/db-backup.sh backups
ADMIN_DATABASE_URL=postgresql://postgres:pass@localhost:55432/postgres \
SOURCE_DATABASE_URL=<same url> scripts/db-restore-check.sh backups/<file>.dump
```

The check restores into a new `restore_check_*` database and always drops it
afterwards; it never writes to the source.

**Restoring production (incident):**
1. Prefer Neon point-in-time restore into a *new branch* at a time before the
   incident; check the data there.
2. Point `DATABASE_URL` in Vercel at the restored branch and redeploy, or copy
   the affected rows back. Never restore over the live branch in place.
3. Record what happened in the incident log (below).

Targets: recovery point ≤ 5 minutes (Neon PITR), recovery time ≤ 1 hour.

## Background jobs

- With Trigger.dev configured, invoice extraction and lead scoring retry 3
  times with exponential backoff (5 s → 60 s). Without it they run in-process
  after the response and retry 3 times (2 s, 4 s); set
  `BACKGROUND_JOB_ATTEMPTS` to change that.
- A job that fails every attempt is added to the **dead-letter list**
  (`JobFailure` table). Admins see unresolved entries at the top of
  **Activity**, with a link to the invoice or lead; its Retry button re-runs
  the job and the entry clears when that succeeds. Failures are also sent to
  Sentry.
- Workflow-app runs record per-step status and can be retried from the run
  page (`/api/apps/runs/:runId/retry`).

## Idempotent APIs

`POST /api/public/apps/:appSlug/runs` and `POST /api/public/leads/:publicId`
accept an `Idempotency-Key` header (1–255 printable characters). A retry with
the same key and body returns the first response with
`Idempotent-Replayed: true` and does no new work; the same key with a different
body gets 422. Keys are kept for 24 hours and purged by the cron route.

## Incident checklist

1. **Detect:** Sentry alert, uptime monitor on `/api/health?deep=1`, or a
   customer report.
2. **Assess:** what is affected (sign-in, uploads, AI, billing), since when,
   which workspaces. Check Vercel, Neon, Clerk, Anthropic and Trigger.dev
   status pages.
3. **Mitigate:** roll back in Vercel (instant), switch `CSP_REPORT_ONLY=true` if
   a new CSP rule broke pages (needs a redeploy), pause Trigger.dev queues if
   jobs are doing damage.
4. **Communicate:** tell affected customers what happened and what to expect.
5. **Follow up:** within a week, write down cause, impact, timeline and the
   change that prevents a repeat.
