# 0002: Prisma ORM on Postgres (Neon in production)

**Status:** Accepted · **Date:** 2026-12

## Context
Invoices need exact money arithmetic, strong constraints (unique invoice
numbers per vendor, one approval per version) and transactions. Data is
relational (invoices ↔ lines ↔ purchase orders ↔ duplicate flags).

## Decision
Postgres, accessed through Prisma 7 with the `pg` driver adapter. Schema and
migrations live in `prisma/`; production applies them with
`prisma migrate deploy`. Money is `Decimal(14,2)`, never floats. Neon in
production for branching and point-in-time restore.

## Consequences
- Type-safe queries; the schema documents the domain.
- Multi-tenant isolation is by convention (`workspaceId` in every query),
  not enforced by the database; see [TENANT_ISOLATION.md](../TENANT_ISOLATION.md)
  for the guards and the option of Postgres row-level security.
- Every new hot query needs an index; `src/__tests__/query-plans.integration.test.ts`
  fails if one of the busiest queries stops using one.
- Migrations must be backward-compatible with the running version during a
  deploy (add columns with defaults, drop in a later release).
