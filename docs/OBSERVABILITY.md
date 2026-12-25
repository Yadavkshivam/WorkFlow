# Observability

What the app records, where to look, and which alerts to set up. All of it is
off or local until you add the keys below; nothing here sends user content.

## Logs
- `src/lib/logger.ts`: one JSON line per entry in production, secrets redacted,
  `LOG_LEVEL` (debug | info | warn | error). Each line can carry the
  workspace id; `logger.child()` tags all lines of one request or job.
- Ship stdout to your host's log tool (Vercel, Render, Fly, or a Docker log driver).

## Traces
- `src/lib/tracing.ts` → `traced(name, op, attributes, work)`. Spans exist for:
  - every background job attempt (`job.<label>`, in `src/lib/background.ts`)
  - every AI call (`ai.invoice_extract`, `ai.lead`, `ai.workflow_assistant`)
  - incoming requests (Sentry's Next.js integration)
- Sentry is OpenTelemetry-based, so a request, the job it starts and the AI
  call inside it appear as one trace. Turn on with:
  `SENTRY_DSN=...` and `SENTRY_TRACES_SAMPLE_RATE=0.1` (10% of requests).
- Span attributes are model names, mime types and attempt numbers only, never
  prompts, documents or personal data.

## Usage and AI cost (in the app)
- **Usage** page (`/w/<slug>/usage`, owners and admins): invoices, leads, AI
  calls, input/output tokens and estimated AI cost per month, plus background
  job failures over the last 7 days.
- Tokens are always recorded (`Usage.aiInputTokens` / `aiOutputTokens`).
  Cost appears once you set the prices you pay, in US dollars per million tokens:
  `AI_PRICES_JSON={"claude-opus-5-5":{"input":<price>,"output":<price>}}`
  (keys match the start of a model id; one entry applies to all models).

## Background jobs
- Failed jobs land in the dead-letter list (`JobFailure`) after all retries.
  Owners/admins see them on **Activity** (with links) and **Usage** (counts).
- Retry: open the invoice or lead and use its retry button; success marks the
  failure resolved.

## Alerts to set up (Sentry → Alerts)
| Alert | Condition | Why |
|---|---|---|
| New issue | first seen, environment = production | new bug |
| Error spike | > 20 events in 5 min | outage or bad deploy |
| Job failures | message `... failed` with `level:error`, > 5 in 1 h | AI provider or storage down |
| Slow AI | p95 of `ai.*` spans > 60 s for 15 min | provider degradation |
| Uptime | `GET /api/health?deep=1` fails 2× in a row (Sentry Uptime or any pinger) | app or database down |

## Dashboards (Sentry → Dashboards)
- Job failures by `span.description` starting with `job.` (count, 24 h).
- AI latency: p50/p95 of `ai.*` spans by model.
- Error rate by route.
Per-workspace AI cost lives in the app's Usage page, because the data is in the database, not in Sentry.
