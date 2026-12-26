# Architecture decision records

Short records of decisions that shape the codebase: the context, the choice,
and what it costs. Add one when a decision would surprise a new engineer.

| # | Decision | Status |
|---|---|---|
| [0001](0001-clerk-for-auth-and-tenancy.md) | Clerk for authentication, organizations and SSO | Accepted |
| [0002](0002-prisma-on-postgres.md) | Prisma ORM on Postgres (Neon in production) | Accepted |
| [0003](0003-trigger-dev-with-inline-fallback.md) | Trigger.dev for background jobs, with an inline fallback | Accepted |
| [0004](0004-business-modules-layer.md) | Business rules live in `src/modules`, routes stay thin | Accepted |
