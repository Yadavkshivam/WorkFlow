import * as Sentry from "@sentry/nextjs";

// Next.js calls register() once per server runtime at startup.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Fail at startup, not on every request, when production has no shared
    // rate limiter (Upstash) and has not opted out with RATE_LIMIT_ALLOW_MEMORY.
    const { assertRateLimitConfigured } = await import("./lib/rate-limit");
    assertRateLimitConfigured();
  }
  if (!process.env.SENTRY_DSN) return;
  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.server.config");
  }
}

// Reports errors thrown while rendering pages and running route handlers or
// server actions. A no-op when Sentry was not initialised.
export const onRequestError = Sentry.captureRequestError;
