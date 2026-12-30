# 0001: Clerk for authentication, organizations and SSO

**Status:** Accepted · **Date:** 2026-12

## Context
The product is multi-tenant from day one: small businesses invite teammates
with different roles, and larger customers will ask for SAML SSO. Building
sign-up, sessions, MFA, invitations and SSO in-house is months of
security-sensitive work.

## Decision
Use Clerk. A Clerk **Organization** is a team workspace; a user without an
active organization uses a personal workspace. The verified Clerk session is
the only source of identity and role (`src/lib/auth/workspace.ts`). Local
`Workspace` and `Member` rows mirror Clerk (via the signed `/api/webhooks/clerk`
webhook and lazily on each request) so queries never call Clerk.

## Consequences
- Enterprise SSO (SAML/OIDC), SCIM and MFA are configuration, not code ([SSO.md](../SSO.md)).
- Vendor dependency: Clerk outage = no sign-ins. Mitigation: Clerk's own SLA; data stays in our Postgres, so a migration is possible.
- Roles beyond Clerk's defaults (`org:owner`, `org:viewer`) are custom Clerk roles that must be created per instance.
- Member rows can lag Clerk by one webhook; access checks always use the live session role.
