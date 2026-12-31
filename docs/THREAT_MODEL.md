# Threat model: public endpoints

Scope: every route reachable without a signed-in session, plus the API-key
routes used by outside systems. Method: STRIDE per entry point (Spoofing,
Tampering, Repudiation, Information disclosure, Denial of service, Elevation of
privilege). Reviewed against the code on the `chore/tier1-hardening` branch.

## What we protect

| Asset | Why it matters |
| --- | --- |
| Invoices, invoice files, line items | Financial data of customers' suppliers; must never cross workspaces |
| Leads (names, emails, phone numbers, messages) | Personal data under GDPR/DPDP |
| Workspace API keys, lead-webhook secrets | Grant write access to a workspace |
| Audit log | Evidence of who approved, exported or deleted what |
| AI and email spend | Each AI call costs money; abuse becomes a bill |

## Trust boundaries

```
Internet ──► Vercel edge / proxy.ts (Clerk session check, public-route list)
         ──► Route handler (input limits, auth: signature / API key / secret)
         ──► src/modules/* (workspace-scoped queries, role checks, plan limits)
         ──► Postgres · R2 · Anthropic · Resend · Stripe
```

Every database query below the route layer filters by `workspaceId`, and the
workspace id always comes from the verified credential, never from the request
body. `src/__tests__/workspace-isolation.integration.test.ts` checks this
across modules.

## Entry points

| Endpoint | Caller | Authentication | Abuse limits |
| --- | --- | --- | --- |
| `POST /api/public/forms/:publicId` | Anyone (embedded lead form) | Unguessable form id; honeypot field | 10/min per IP per form, 300/hour per form, 20 KB body, plan lead cap |
| `POST /api/public/leads/:publicId` | Customer's systems | HMAC-SHA256 signature over `timestamp.body`, 5-minute window, constant-time compare | 120/min per source, 64 KB body, plan lead cap |
| `POST /api/public/apps/:appSlug/runs` | Customer's systems | Workspace API key or a person's Chrome connection (`Bearer nfk_…`, stored as SHA-256) | 60/min per key or person, 4.3 MB body; with an API key the app must have API access switched on |
| `GET /api/public/apps/runs/:runId` | Customer's systems | API key; run must belong to the key's workspace | — |
| `POST /api/public/extension/token` | Chrome extension | One-time code (32 random bytes, 5 minutes, deleted by the first attempt) plus the PKCE secret of the extension that asked | 30/min per IP, 4 KB body |
| `POST /api/public/extension/disconnect` | Chrome extension | Its own connection key; ends only that connection | — |
| `/api/public/builder/**` | Chrome extension | A person's Chrome connection with Operator rights; workspace API keys get 403 | 240/min per person, 20 AI requests per 10 min and 30 runs/min shared with the website, plan AI cap, 100 KB body (4.3 MB for a try) |
| `POST /api/public/mcp` | AI clients | API key (Chrome connections are refused) | 120 requests/min per key; batches capped at 20 messages |
| `POST /api/webhooks/clerk` | Clerk (Svix) | Svix signature (`verifyWebhook`) | — |
| `POST /api/webhooks/stripe` | Stripe | Stripe signature with timestamp tolerance | — |
| `GET /api/cron/*` | Scheduler | `Bearer CRON_SECRET`, constant-time compare; refuses to run in production without a secret | — |
| `GET /api/health` | Uptime monitor | None; returns only `ok` (and database reachability with `?deep=1`) | — |

## STRIDE findings

| # | Threat | Where | Mitigation in place | Status |
| --- | --- | --- | --- | --- |
| S1 | Forged lead webhook | `/api/public/leads` | HMAC signature with a per-source secret, encrypted at rest (`APP_ENCRYPTION_KEY`) | Mitigated |
| S2 | Stolen API key used from elsewhere | API-key routes | Keys hashed at rest, shown once, revocable, `lastUsedAt` visible, every create/revoke audited | Mitigated; see R3 |
| S4 | Someone else's extension or website obtains a Chrome connection | `/connect/chrome` | Signed in; a button press on a page that cannot be framed; codes go only to `https://<id>.chromiumapp.org/` of an id in `CHROME_EXTENSION_IDS`, which Chrome hands to that extension alone; PKCE makes a leaked code worthless; the extension checks `state`. The code is in no log and no Referer (`same-origin` policy) | Mitigated |
| S5 | A Chrome connection outlives the person's rights | Every request with it | Membership and role (Operator or higher) are read again on each request; leaving a team and deleting an account revoke it through the Clerk webhook, and teams can't connect without that webhook; what the webhook said is kept for a day and beats any session token issued before it, so an open tab can't bring back a removed member or an old role (`src/lib/auth/membership.ts`); limit of 10 browsers per person | Mitigated |
| S3 | Forged Clerk or Stripe event (e.g. fake "subscription active") | `/api/webhooks/*` | Provider signature verification before any database write | Mitigated |
| T1 | Replay of a captured, validly signed lead webhook | `/api/public/leads` | 5-minute timestamp window; `external_id` de-duplication; `Idempotency-Key` header replays the first response | Mitigated |
| T2 | Client retries create duplicate app runs (double AI spend, double side effects) | `/api/public/apps/:appSlug/runs` | `Idempotency-Key` header: same key and body return the original run; same key with a different body is rejected (409) | Mitigated |
| T3 | Spreadsheet formula injection through invoice or lead text in CSV exports | Invoice and audit exports | Cells starting with `= + - @` tab or CR are prefixed with `'` | Mitigated |
| T4 | Server-side request forgery from workflow HTTP nodes | `src/lib/execution/http-node.ts` | Private, loopback and link-local addresses blocked after DNS resolution (rebinding-safe), no redirects, 15 s timeout | Mitigated |
| R1 | User denies approving or exporting | Approvals, exports | Append-only audit log (no update/delete helpers), exportable as CSV by admins; the export is itself logged | Mitigated |
| I1 | One workspace reads another's data | All modules | Workspace id from the credential, never from input; isolation integration tests | Mitigated |
| I2 | Internal error details leak to callers | All routes | `errorResponse` returns generic 500s and logs details server-side; logger redacts secret-looking fields; Sentry sends no bodies or cookies | Mitigated |
| I3 | Invoice files fetched without permission | R2 | Private bucket; short-lived presigned URLs created only after a role check | Mitigated |
| I4 | Keys inside HTTP steps reach the browser through the extension's Create screen | `/api/public/builder` | The graph never leaves the server (`viewForExtension`); undo is kept with the workflow | Mitigated |
| I5 | Keys inside HTTP steps reach people who may only look (Viewers), or somebody who is handed the data export | Canvas page, `GET /api/execute`, run history, `/api/workspace/export` | Headers, bodies and full addresses are replaced on the server (`src/lib/execution/mask-secrets.ts`); error messages of runs don't repeat the address. People who may edit a workflow see its keys | Mitigated |
| D1 | Lead-form spam fills the plan's lead quota | `/api/public/forms` | Per-IP and per-form limits, honeypot, body size cap | Partly; see R1 |
| D2 | Expensive AI work triggered in bulk | App runs, MCP | Per-key rate limits; monthly AI-action caps per plan | Mitigated |
| D3 | Rate limits bypassed by spreading requests across server instances | All limited routes | Production refuses to start without the shared Upstash limiter (unless explicitly single-instance) | Mitigated |
| E1 | Viewer performs operator/admin actions | Server actions, API routes | `requireWorkspace(minRole)` on every mutating action; role tests | Mitigated |
| E2 | Script injection in the browser escalates to account takeover | All pages | React escaping; no `dangerouslySetInnerHTML`; Content-Security-Policy (no plugins, no `<base>` hijack, allow-listed hosts) | Mitigated; see R4 |

## Residual risks and follow-ups

| # | Risk | Recommendation |
| --- | --- | --- |
| R1 | Per-IP limits trust `X-Forwarded-For`. Behind Vercel this header is set by the platform; on other hosts a client can rotate it and only the per-form limit (300/hour) still applies. | Behind any other proxy, overwrite `X-Forwarded-For` at the proxy. Add a CAPTCHA (Cloudflare Turnstile) to the form if spam appears. |
| R2 | An MCP batch of 20 messages counts as one request, so the effective limit is up to 2,400 messages a minute per key. | Count batch size against the limit if MCP traffic grows. |
| R3 | API keys never expire. | Add optional expiry dates and a "rotate" action. |
| R4 | The CSP allows inline scripts (needed by Next.js without per-request nonces). | Move to nonce-based CSP once pages render dynamically anyway. |
| R5 | Form ids are bearer secrets embedded in public HTML; anyone can submit leads to a public form. | Intended for public forms. Workspaces can disable or rotate a source. |

## Re-review triggers

Update this document when adding a public route, a new credential type, a new
outbound integration, or a new file type that is rendered in the browser.
