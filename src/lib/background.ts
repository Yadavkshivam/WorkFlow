import 'server-only';
import { after } from 'next/server';
import { logger } from '@/lib/logger';

/**
 * Runs work after the response is sent. Inside a Next.js request, after()
 * keeps a serverless function alive until the work finishes; elsewhere (scripts,
 * tests) it falls back to a detached promise. Durable retries come from
 * Trigger.dev when it is configured (see the enqueue* helpers).
 */
// Starts work now (the caller may wait for its result in this request) and
// keeps a serverless function alive until it finishes, even after the response.
export function runNowAndKeepAlive(label: string, work: () => Promise<unknown>) {
  const promise = work().catch((error) => {
    logger.error(`${label} failed`, error);
  });
  try {
    after(() => promise);
  } catch {
    // Outside a request (scripts, tests) the promise simply runs.
  }
}

export function runInBackground(label: string, work: () => Promise<unknown>) {
  const run = () =>
    work().catch((error) => {
      logger.error(`${label} failed`, error);
    });
  try {
    after(run);
  } catch {
    void run();
  }
}
