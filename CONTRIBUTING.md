# Contributing

## Setup

```bash
nvm use                 # Node version from .nvmrc
npm ci --legacy-peer-deps
cp .env.example .env    # fill in Clerk keys; AI_PROVIDER=mock works offline
docker compose up -d db # or your own Postgres; see docs/DEPLOYMENT.md
npx prisma migrate deploy
npm run dev
```

## Workflow

1. Branch from `main`: `feat/...`, `fix/...` or `chore/...`.
2. Keep business rules in `src/modules/*`; route handlers and server actions
   only parse input, call a module and shape the response.
3. Every query filters by `workspaceId`; use `requireWorkspace(minRole)`, and in
   pages `pageAccess(minRole)`, which gives a reason to show instead of throwing.
4. Add or update tests with the change. Integration tests need
   `TEST_DATABASE_URL` pointing at a disposable local database.
5. Schema change → `npx prisma migrate dev --name <what_changed>`; never edit
   an applied migration.
6. Open a PR using the template. CI (lint, types, tests, audit, build) must pass
   and a code owner must approve before merge.

## Checks

```bash
npm run lint
npx tsc --noEmit
npm test
npm run build
```

The pre-commit hook (installed by `npm install`) runs lint and the type check
on every commit. Skip it only in an emergency with `git commit --no-verify`.

## Logging

Use `logger` from `@/lib/logger` in server code, never `console.*`. Pass
context as an object: `logger.error('Invoice extraction failed', { invoiceId, error })`.
Never log document contents, email bodies or secrets.
