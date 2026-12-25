import 'server-only';
import { after } from 'next/server';
import { logger } from '@/lib/logger';
import { recordJobFailure, type JobRef } from '@/lib/jobs';
import { traced } from '@/lib/tracing';

/**
 * Runs work after the response is sent. Inside a Next.js request, after()
 * keeps a serverless function alive until the work finishes; elsewhere (scripts,
 * tests) it falls back to a detached promise. Durable retries come from
 * Trigger.dev when it is configured (see the enqueue* helpers); this in-process
 * fallback retries a few times with backoff and then dead-letters the job.
 */

export type BackgroundOptions = {
  /** Total attempts, including the first. Default 1 (no retry). */
  attempts?: number;
  /** Delay before the first retry; doubles each time. Default 2 s. */
  backoffMs?: number;
  /** Where to record the job if every attempt fails. */
  deadLetter?: JobRef;
};

/** Attempts for AI jobs run in-process. BACKGROUND_JOB_ATTEMPTS overrides (tests use 1). */
export function inlineJobAttempts() {
  const configured = Number(process.env.BACKGROUND_JOB_ATTEMPTS);
  return Number.isInteger(configured) && configured > 0 ? configured : 3;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withRetries(label: string, work: () => Promise<unknown>, options: BackgroundOptions = {}) {
  const attempts = Math.max(1, options.attempts ?? 1);
  const backoffMs = options.backoffMs ?? 2_000;
  for (let attempt = 1; ; attempt += 1) {
    try {
      // Span names stay low-cardinality: ids are moved out of the name.
      return await traced(`job.${label.replace(/\s*[0-9a-f]{8}-[0-9a-f-]{27}/gi, '').trim()}`, 'job', { attempt }, work);
    } catch (error) {
      if (attempt >= attempts) {
        logger.error(`${label} failed`, { attempts: attempt, error });
        if (options.deadLetter) await recordJobFailure(options.deadLetter, error, attempt);
        return undefined;
      }
      logger.warn(`${label} failed; retrying`, { attempt, error });
      await sleep(backoffMs * 2 ** (attempt - 1));
    }
  }
}

// Starts work now (the caller may wait for its result in this request) and
// keeps a serverless function alive until it finishes, even after the response.
export function runNowAndKeepAlive(label: string, work: () => Promise<unknown>, options?: BackgroundOptions) {
  const promise = withRetries(label, work, options);
  try {
    after(() => promise);
  } catch {
    // Outside a request (scripts, tests) the promise simply runs.
  }
}

export function runInBackground(label: string, work: () => Promise<unknown>, options?: BackgroundOptions) {
  const run = () => withRetries(label, work, options);
  try {
    after(run);
  } catch {
    void run();
  }
}
