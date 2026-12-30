# NextFlow

**Describe the task you keep repeating and get your own tool for it, on the website and inside Chrome.**

People say in plain words what they have and what they want back. NextFlow builds a form and the steps behind it; they try it on something real, correct it in words and publish it. AI only reads and writes: numbers are worked out exactly in code (the **Calculate** step), and any tool can wait for a person's approval. Published tools run on the website, in the [Chrome extension](chrome-extension/README.md) (right-click text or a picture, insert the answer into the page), through an API, on a schedule and over MCP. Every tool is a workflow that can be opened on the visual **canvas** (React Flow).

Two ready-made modules share the same foundation (sign-in, workspaces, roles, approvals, audit log, billing):

| Module | What it does |
| --- | --- |
| **Invoices & Purchase** | Upload invoice PDFs or photos. AI extracts the fields, code checks them (totals, duplicates, purchase-order mismatches), a reviewer fixes what's flagged, then approves and exports to CSV. |
| **Lead Follow-up** | Capture leads from a hosted form, a signed webhook or by hand. AI scores each lead against your ideal customer and drafts a personal follow-up that you approve and send from your own mailbox. Reminders keep leads from going cold. |

> The modules never pay, post or email a lead without a person deciding. The app never sends email to leads.

## Features

**Invoices**
- Drag-and-drop upload (PDF, PNG, JPEG; 10 MB and 10 pages each; 20 at a time). File type is checked from the bytes; an identical re-upload is refused.
- Claude reads each invoice into structured fields with per-field confidence; low-confidence fields are highlighted.
- Deterministic checks (not AI): required fields, line items add up, subtotal + tax = total to the cent, due date order, duplicate detection (same vendor + number, or same vendor + total within 7 days), and 2-way purchase-order matching with exact quantity and price differences.
- Review screen with the document beside editable fields and optimistic locking.
- Approve, reject (with reason), or Admin override with a recorded note; one approvals inbox across modules.
- CSV export (one row per invoice or per line) of approved invoices only, idempotent and audited. Purchase orders by form or CSV import.

**Leads**
- Pipeline board (New → Contacted → Qualified → Proposal → Won/Lost) with drag and drop.
- Intake: manual, hosted form (`/f/<id>`, honeypot and rate limits), HMAC-signed webhook (`external_id` makes retries safe). De-duplicated by email per workspace.
- AI scoring (0–100, Hot/Warm/Cold, reason) and follow-up drafts in your tone; drafts need approval before they can be copied or opened in your mail app.
- Reminders in the owner's time zone, fired exactly once by a cron endpoint; optional email via Resend.

**Platform**
- Workspaces: personal, or team workspaces through Clerk Organizations. Roles: Owner, Admin, Operator, Viewer, enforced on the server.
- Append-only activity log, private file storage with signed access, encrypted webhook secrets.
- Plans (Free, Starter, Growth) with monthly usage limits and Stripe checkout, customer portal and webhook sync.
- Landing, pricing, documentation and legal-page templates; security headers; health check.

## Tech stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · Prisma 7 + PostgreSQL (Neon) · Clerk · Anthropic Claude (`@anthropic-ai/sdk`) · Cloudflare R2 · Trigger.dev · Stripe · Resend · Upstash Redis · React Flow · Jest + Playwright.

## Quick start (local)

Requirements: Node 20+, Docker (for a local Postgres), a free [Clerk](https://clerk.com) development app.

```bash
# 1. Install
npm install --legacy-peer-deps

# 2. Local Postgres
docker run -d --name nextflow-pg -e POSTGRES_PASSWORD=devpass -e POSTGRES_DB=nextflow_dev \
  -p 55432:5432 postgres:16-alpine

# 3. Configure
cp .env.example .env
```

Fill in `.env` for local development:

```bash
DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_dev?sslmode=disable
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
CLERK_SECRET_KEY=sk_test_...
AI_PROVIDER=mock        # fake but consistent AI, no API key needed (development only)
```

```bash
# 4. Create the tables and start
npm run db:migrate
npm run dev
```

Open http://localhost:3000 (Next.js uses the next free port if 3000 is taken), sign up, and you land in your personal workspace. Use `ANTHROPIC_API_KEY` instead of `AI_PROVIDER=mock` to try real extraction.

Uploaded files go to `.data/storage` locally. Jobs run right after the response; no Trigger.dev needed.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` / `build` / `start` | Run, build, serve |
| `npm run lint` / `npx tsc --noEmit` | Lint and type-check |
| `npm test` | Unit tests; database tests run only when `TEST_DATABASE_URL` is set |
| `npm run db:migrate` | Apply Prisma migrations (`prisma migrate deploy`) |
| `npm run check:env` | Report missing or invalid production settings (never prints secrets) |
| `npm run check:ai` | Try the AI key with one real text and one real photo |
| `npm run test:extension` | Test the Chrome extension in a real Chromium |
| `npm run extension:zip` | Make the extension's zip for the Chrome Web Store, for the address in `APP_URL` |

### Tests

```bash
docker exec nextflow-pg psql -U postgres -c "CREATE DATABASE nextflow_test"
DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx prisma migrate deploy
TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand
```

The integration suites wipe `TEST_DATABASE_URL` (it must be on localhost) and cover tenant isolation, roles, approvals, export, lead intake and webhooks, reminders, plan limits and Stripe sync.

## Project structure

```text
src/
  app/
    (marketing)/        landing, pricing, docs, privacy, terms, DPA
    w/[slug]/           workspace app: invoices, purchase-orders, leads, approvals, workflows, activity, settings
    f/[publicId]/       public hosted lead form
    api/                invoices, exports, public intake, cron, health, webhooks (Clerk, Stripe), workflow execution
    workflow/[id]/      visual workflow canvas
  modules/              business rules: invoices, purchases, leads, billing
  integrations/         ai (Claude), storage (R2/local), email (Resend)
  actions/              server actions (each starts with a workspace role check)
  lib/                  auth + roles, audit log, usage, rate limiting, crypto, execution engine
  trigger/              Trigger.dev tasks
prisma/                 schema and migrations
docs/                   deployment, launch and per-day implementation notes
scripts/                env checker and database helper
```

Business rules live in `modules/` as plain functions so the UI, API routes, jobs and tests all use the same code. Every query is scoped by `workspaceId` through `requireWorkspace(minRole)`.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): system diagram, request flow, code layout; decisions in [docs/adr/](docs/adr/)
- [docs/TENANT_ISOLATION.md](docs/TENANT_ISOLATION.md): how workspaces are kept apart, and how it is tested
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), [docs/OPERATIONS.md](docs/OPERATIONS.md), [docs/OBSERVABILITY.md](docs/OBSERVABILITY.md), [docs/SSO.md](docs/SSO.md)
- Demo data: `npm run seed:demo -- --user <your Clerk user id>` (local database, mock AI)
- Quality: `npm test` (unit + integration), `npm run test:e2e` (browser + accessibility), `npm run eval:extraction` (AI accuracy), `scripts/load/` (k6)
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): production setup for Vercel, Neon, Clerk, R2, Stripe and the rest, plus a post-deploy smoke test and rollback
- [docs/LAUNCH.md](docs/LAUNCH.md): go-live checklist, known limits, launch copy
- [docs/DAY1_WORKSPACES.md](docs/DAY1_WORKSPACES.md): workspaces, roles and migrations
- [docs/DAY2_3_INVOICES.md](docs/DAY2_3_INVOICES.md): invoice upload, extraction, checks, purchase orders
- [docs/DAY4_5_APPROVALS_LEADS.md](docs/DAY4_5_APPROVALS_LEADS.md): approvals, export, leads, reminders
- `.env.example`: every environment variable, with comments

## Deployment

Target: Vercel + Neon + Clerk + Cloudflare R2, with Anthropic for AI and Stripe, Trigger.dev, Resend and Upstash as recommended extras. Follow [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and run `npm run check:env` before the first deploy. CI (`.github/workflows/ci.yml`) runs type-check, lint, tests against a throwaway Postgres, and the build; `.github/workflows/reminders.yml` runs the reminder cron.

## Security notes

- Roles are checked on the server for every action; hiding a button is never the control.
- Documents and lead text are treated as untrusted data in every AI prompt, and AI output is validated before it touches a record.
- Webhooks verify signatures with a timestamp window; the public form uses an unguessable id, a honeypot and rate limits.
- Webhook secrets are encrypted at rest, files stay in a private bucket, and exports and downloads are audited.

Report security issues privately to the maintainer rather than in a public issue.

## Status

Feature-complete for a first paid beta. Not built yet: invoice nodes on the workflow canvas (invoices enter through the upload pipeline), lead CSV import and a notification bell. See [docs/LAUNCH.md](docs/LAUNCH.md).
