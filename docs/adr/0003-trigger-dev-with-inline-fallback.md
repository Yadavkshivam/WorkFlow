# 0003: Trigger.dev for background jobs, with an inline fallback

**Status:** Accepted · **Date:** 2026-12

## Context
AI extraction and lead qualification take 5–60 seconds and can fail
transiently. They must not block the request, must retry, and failures must
be visible. Serverless functions have short time limits.

## Decision
Run jobs as Trigger.dev tasks (`src/trigger`) when `TRIGGER_PROJECT_REF` is
set. Without it (local development, small self-hosted installs) the same
module function runs inline after the response with Next.js `after()`, with
retries and exponential backoff (`src/lib/background.ts`). Either way, a job
that fails every attempt is written to the dead-letter list (`JobFailure`)
and shown to admins.

## Consequences
- Local development needs no queue; tests run jobs inline (`BACKGROUND_JOB_ATTEMPTS=1`).
- Task code stays thin: it calls the module function, so the logic is tested once.
- Inline mode is bounded by the function's time limit (60 s); larger installs should configure Trigger.dev.
- Jobs must be idempotent (extraction re-runs replace lines; qualification overwrites the score).
