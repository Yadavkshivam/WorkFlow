import * as Sentry from "@sentry/nextjs";
import { SENTRY_DATA_COLLECTION } from "@/lib/sentry-privacy";
import { sanitize } from "@/lib/logger";

// Server-side error tracking. Loaded from instrumentation.ts only when
// SENTRY_DSN is set, so local development and tests send nothing.
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
  release: process.env.SENTRY_RELEASE,
  // Performance tracing is opt-in (it has a cost); errors are always captured.
  tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0),
  // See sentry-privacy.ts: no bodies, cookies, user info or AI content; any
  // extras that do get attached have secret-looking fields redacted.
  dataCollection: SENTRY_DATA_COLLECTION,
  beforeSend(event) {
    if (event.request) {
      delete event.request.data;
      delete event.request.cookies;
      if (event.request.headers) event.request.headers = sanitize(event.request.headers) as Record<string, string>;
    }
    if (event.extra) event.extra = sanitize(event.extra) as Record<string, unknown>;
    return event;
  },
});
