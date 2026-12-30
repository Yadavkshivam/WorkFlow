import * as Sentry from '@sentry/nextjs';
import { logger } from '@/lib/logger';

type Attributes = Record<string, string | number | boolean | undefined>;

/**
 * Runs `work` inside a trace span. With SENTRY_DSN and a non-zero
 * SENTRY_TRACES_SAMPLE_RATE the span is sent to Sentry (which speaks
 * OpenTelemetry), so a request, its background job and its AI call show up
 * as one trace. Without Sentry it is a no-op apart from a debug log line
 * with the duration. Attributes must never contain user content or secrets.
 */
export async function traced<T>(name: string, op: string, attributes: Attributes, work: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const clean = Object.fromEntries(Object.entries(attributes).filter(([, value]) => value !== undefined)) as Record<string, string | number | boolean>;
  try {
    return await Sentry.startSpan({ name, op, attributes: clean }, () => work());
  } finally {
    logger.debug('span finished', { span: name, op, durationMs: Date.now() - started, ...clean });
  }
}
