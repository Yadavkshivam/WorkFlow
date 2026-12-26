import * as Sentry from "@sentry/nextjs";
import { SENTRY_DATA_COLLECTION } from "@/lib/sentry-privacy";

// Browser error tracking, enabled only when NEXT_PUBLIC_SENTRY_DSN is set at build time.
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? 0),
    dataCollection: SENTRY_DATA_COLLECTION,
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
