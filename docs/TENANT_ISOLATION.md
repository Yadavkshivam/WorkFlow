# Tenant isolation

How NextFlow keeps one customer's data away from another's, how that is
tested, and what is left to do.

## Model
- A **workspace** is the tenant. Every business table has a `workspaceId`
  column with `onDelete: Cascade` (invoices, documents, purchase orders,
  leads, workflows, runs, apps, records, API keys, usage, audit log, job
  failures, idempotency keys).
- A workspace is either a Clerk Organization (team) or one user's personal
  workspace. Membership and role come from the **verified Clerk session**
  only, never from request parameters.

## Enforcement points

| Layer | Guard | Where |
|---|---|---|
| Identity | Clerk middleware; unauthenticated requests to app routes are redirected or get 401 | `src/proxy.ts` |
| Workspace resolution | The active workspace is derived from the session (`orgId` or user id). A URL slug that doesn't match is not trusted. Closed (deleted) workspaces are refused | `requireWorkspace(minRole)` in `src/lib/auth/workspace.ts` |
| Role | Minimum role per action: VIEWER < OPERATOR < ADMIN < OWNER | same, `hasRole` in `src/lib/auth/roles.ts` |
| Queries | Every module query filters by `workspaceId` from the context: `findFirst({ where: { id, workspaceId } })`, `updateMany({ where: { id, workspaceId } })`. A record is updated by bare id only after it was loaded with that filter in the same function | `src/modules/**` |
| Writes across tables | Child rows (lines, events, flags) carry their own `workspaceId`, so a mismatched parent id cannot attach data to another tenant | schema |
| Files | Storage keys start with the workspace id; downloads go through a route that loads the document by `{ id, workspaceId }` first, then issues a short-lived presigned URL | `src/app/api/invoices/[invoiceId]/document` |
| Public endpoints | Identified by an unguessable public id (lead forms, webhooks) or a hashed key that maps to exactly one workspace. A Chrome connection also maps to one person, whose membership and role there are checked on every request; signed webhooks also check an HMAC and timestamp | `src/app/api/public/**`, `src/modules/apps/api-keys.ts` |
| Background jobs | Jobs receive `{ id, workspaceId }` and re-load with both | `src/modules/invoices/extraction.ts`, `src/modules/leads/qualification.ts` |
| Workflow engine | Nodes with side effects (save record, create lead, HTTP) get the workspace from the run context, not from node data | `src/lib/execution/engine/nodes/*` |
| Caching | Workspace pages are `force-dynamic`; no shared cache of tenant data | pages under `src/app/w` |
| Logs and errors | Logs carry the workspace id but no record content; Sentry drops bodies and cookies | `src/lib/logger.ts`, `src/lib/sentry-privacy.ts` |

## Tests
- `src/__tests__/workspace-isolation.integration.test.ts`: two users and an
  organization; checks that one workspace cannot read, change, run or delete
  another's workflows, that viewers are read-only on the server, and that
  unauthenticated requests are refused.
- `src/__tests__/chrome.integration.test.ts`: a person's Chrome connection sees
  only its workspace, and stops with the person's membership, role, account or
  workspace.
- `src/__tests__/chrome-builder.integration.test.ts`: another workspace, a
  Viewer, someone who left and an API key can't open, change, try, undo or
  publish a workspace's tools from the extension.
- Each module's integration tests include cross-workspace cases (e.g.
  approvals and exports closed to other workspaces, leads and sources scoped,
  audit export scoped, usage report and job failures scoped).
- `src/__tests__/workspace-lifecycle.integration.test.ts`: export contains only
  the workspace's rows; deletion removes only its rows and files.

## Residual risks and next steps
1. **Isolation is enforced in application code, not by the database.** A new
   query that forgets `workspaceId` would leak. Mitigations today: code review
   (CODEOWNERS), module tests. Next step: Postgres **row-level security** with
   `SET app.workspace_id` per transaction, or a Prisma client extension that
   rejects tenant-model queries without a `workspaceId` filter (with an
   explicit allow-list for system jobs such as the reminder cron).
2. **System jobs query across workspaces** (due reminders, scheduled sends,
   purges). They only read ids and then act per workspace; keep them in
   `src/modules/**` with tests.
3. **Shared rate limits** are keyed per workspace or source; a noisy tenant
   cannot exhaust another's quota, but shares infrastructure capacity.
