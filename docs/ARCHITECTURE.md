# Architecture

NextFlow is one Next.js application (UI, API routes and server actions) on
Postgres, with background work in Trigger.dev (or inline when Trigger.dev is
not configured). Every business record belongs to exactly one workspace.

## System context

```mermaid
flowchart LR
  user([Team member<br/>browser]) -->|HTTPS| app
  visitor([Public visitor<br/>lead form, app form]) -->|HTTPS| app
  crm([CRM / Zapier<br/>signed webhooks]) -->|HMAC-signed POST| app
  agent([AI agent<br/>MCP client]) -->|API key| app

  subgraph app [Next.js app]
    ui[Pages and components]
    api[API routes + server actions]
    mod[Business modules<br/>src/modules]
    eng[Workflow engine<br/>src/lib/execution]
    ui --> api --> mod
    api --> eng
    eng --> mod
  end

  mod --> pg[(Postgres<br/>Neon)]
  mod --> r2[(Object storage<br/>Cloudflare R2)]
  mod --> jobs[[Trigger.dev tasks<br/>or inline after()]]
  jobs --> ai[Anthropic API]
  mod --> ai
  api --> clerk[Clerk<br/>auth, orgs, SSO]
  mod --> stripe[Stripe billing]
  mod --> resend[Resend email]
  api --> upstash[(Upstash Redis<br/>rate limits)]
  app -.errors, traces.-> sentry[Sentry]
```

## Request path (upload an invoice)

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API route
  participant M as invoices module
  participant S as R2
  participant J as Job (extraction)
  participant AI as Anthropic
  participant DB as Postgres
  B->>A: POST /api/invoices/uploads (file names, sizes)
  A->>M: requireWorkspace(OPERATOR) → createUploadSlots
  M->>DB: Document rows (PENDING_UPLOAD), quota check
  A-->>B: presigned PUT URLs
  B->>S: PUT file bytes (never through the app)
  B->>A: POST /api/invoices (document ids)
  A->>M: registerUploadedDocuments: sniff type, hash, dedupe
  M->>DB: Invoice rows (UPLOADED), audit log
  M->>J: enqueue extraction (retries, dead-letter)
  J->>S: read file
  J->>AI: structured extraction (traced span)
  J->>DB: fields, checks (validation, duplicates, PO match) → NEEDS_REVIEW
  B->>A: review, approve (version check) → export CSV
```

## Code layout

| Folder | Holds | Rules |
|---|---|---|
| `src/app` | Pages, API routes | Thin: authenticate, parse, call a module, map errors (`errorResponse`) |
| `src/actions` | Server actions | Same as routes; return `ActionResult` |
| `src/modules/<area>` | Business rules: invoices, purchases, leads, apps, billing, audit, workspace, observability | Every function takes a `WorkspaceContext` or `workspaceId` and scopes every query by it |
| `src/lib` | Cross-cutting: auth, db, logger, tracing, rate limits, idempotency, background jobs, workflow engine | No business rules |
| `src/integrations` | Outside services behind interfaces (AI, storage, email) with mock/local versions for dev and tests | Swap by env var |
| `src/trigger` | Trigger.dev task wrappers that call modules | No logic of their own |

## Key decisions
See [adr/](adr/): Clerk for auth and organizations, Prisma on Postgres,
Trigger.dev with an inline fallback, and the business-module layer.

## Cross-cutting concerns
- **Tenant isolation**: [TENANT_ISOLATION.md](TENANT_ISOLATION.md)
- **Security**: [THREAT_MODEL.md](THREAT_MODEL.md) (CSP, rate limits, signed webhooks, secret scanning)
- **Reliability and operations**: [OPERATIONS.md](OPERATIONS.md) (retries, dead-letter list, idempotency keys, backups, staging)
- **Observability**: [OBSERVABILITY.md](OBSERVABILITY.md) (logs, traces, usage and AI cost, alerts)
- **Quality gates**: CI runs type-check, lint, 300+ unit/integration tests with per-folder coverage floors, query-plan checks, build, Docker build, dependency audit, secret scan; browser tests (public pages, accessibility, signed-in journeys) run with Playwright.
