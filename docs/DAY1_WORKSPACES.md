# Day 1: Workspaces foundation

Every workflow and run now belongs to a **workspace**. A workspace is either a
user's personal workspace or a Clerk Organization (a team). All reads and writes
go through `requireWorkspace(minRole)` in `src/lib/auth/workspace.ts`, which
resolves the workspace from the verified Clerk session, never from the URL or
request body.

| Role | Can |
| --- | --- |
| OWNER | Everything (personal workspace owner, or Clerk custom role `org:owner`) |
| ADMIN | Everything except owner-only actions (Clerk `org:admin`) |
| OPERATOR | Create, edit, run and delete workflows (Clerk `org:member`) |
| VIEWER | Read only (Clerk `org:viewer`, and any unrecognised role) |

## Run locally

1. Start a local Postgres (Docker):

   ```bash
   docker run -d --name nextflow-dev-pg -e POSTGRES_PASSWORD=devpass -e POSTGRES_DB=nextflow_dev -p 55432:5432 postgres:16-alpine
   ```

2. Create `.env.local` with your **development** Clerk keys and the local database:

   ```bash
   DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_dev?sslmode=disable
   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
   CLERK_SECRET_KEY=sk_test_...
   GROQ_API_KEY=...
   ```

   Local databases are allowed only when `NODE_ENV` is not `production`.

3. Apply migrations and start the app:

   ```bash
   npx prisma migrate deploy && npm run dev
   ```

4. Open http://localhost:3000. You land in `/w/<your-workspace>`.

## Existing database created with `db push` (one time)

The repo previously used `prisma db push`, so an existing Neon database has the
tables but no migration history. Baseline it once, then apply the workspace
migration. Take a Neon branch or backup first.

```bash
DATABASE_URL="<neon url>" npx prisma migrate resolve --applied 0_init
DATABASE_URL="<neon url>" npx prisma migrate deploy
```

`20261025000000_workspaces` creates a personal workspace (with an OWNER
membership) for every existing workflow creator, moves their workflows and runs
into it, and converts run `status`/`scope` text to enums in place. Unknown legacy
status values become `failed`. No rows are deleted.

## Clerk Organizations (team workspaces)

Personal workspaces work with no extra setup. For teams:

1. Clerk dashboard → Organizations → enable. Optionally add custom roles
   `org:viewer` and `org:owner`.
2. Set `NEXT_PUBLIC_CLERK_ORGANIZATIONS_ENABLED=true` to show the workspace
   switcher and the invite panel on Settings.
3. Clerk dashboard → Webhooks → add `https://<your-domain>/api/webhooks/clerk`
   with events `organization.*` and `organizationMembership.*`; put its signing
   secret in `CLERK_WEBHOOK_SIGNING_SECRET`.

## Tests

```bash
npx jest
```

The tenant-isolation suite (`src/__tests__/workspace-isolation.integration.test.ts`)
runs only when `TEST_DATABASE_URL` points at a **localhost** database, because it
truncates every table first:

```bash
docker exec nextflow-dev-pg psql -U postgres -c "CREATE DATABASE nextflow_test"
DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx prisma migrate deploy
TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest
```

CI runs the same suite against a throwaway Postgres service and no longer
changes the schema of the shared `DATABASE_URL` database.
