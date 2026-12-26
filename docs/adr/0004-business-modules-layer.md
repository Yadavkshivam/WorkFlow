# 0004: Business rules live in src/modules; routes stay thin

**Status:** Accepted · **Date:** 2026-12

## Context
The same operation is reached from pages, server actions, public API routes,
Trigger.dev tasks, the MCP endpoint and workflow nodes. Rules copied into each
entry point drift apart, especially permission and quota checks.

## Decision
Each business area has a module in `src/modules/<area>` whose functions take a
`WorkspaceContext` (or a `workspaceId` for system jobs) and do validation, permission-sensitive
writes, audit logging and quota checks. Routes and actions only authenticate
(`requireWorkspace(minRole)`), parse input and map errors. Outside services sit
behind interfaces in `src/integrations` with mock versions.

## Consequences
- Business rules are unit and integration tested without HTTP (most of the
  300+ tests); `src/modules` carries an 85% coverage floor.
- New entry points (e.g. the Create Lead workflow node) reuse the same rules.
- ESLint forbids `any` in server code, so module boundaries stay typed.
