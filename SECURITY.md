# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them
privately through GitHub: **Security → Report a vulnerability** on this
repository. You will get a reply within 3 working days, and a fix or mitigation
plan within 14 days for confirmed issues.

Include the affected URL or file, steps to reproduce, and the impact you
observed. Do not access other customers' data while testing.

## How the platform protects data

- **Tenant isolation**: every record belongs to a workspace; all queries are
  scoped by `workspaceId` and checked against the caller's role
  (OWNER / ADMIN / OPERATOR / VIEWER).
- **Audit trail**: approvals, exports, role changes and billing events are
  written to an append-only audit log.
- **Secrets**: API keys are stored as SHA-256 hashes; webhooks (Clerk, Stripe)
  are signature-verified; nothing secret is logged (the logger redacts
  secret-looking fields).
- **Outbound requests**: workflow HTTP nodes block private and link-local
  addresses, do not follow redirects and time out after 15 seconds.
- **Abuse limits**: public lead forms, webhooks and the MCP endpoint are rate
  limited; usage is capped per plan.
- **Dependencies**: `npm audit` runs in CI and Dependabot opens update PRs weekly.
- **Error tracking**: Sentry (when enabled) receives no request bodies,
  cookies, user details or AI prompt content.

## Supported versions

Only the latest deployment of `main` receives security fixes.
