import 'server-only';
import { after } from 'next/server';

/**
 * Runs work after the response is sent. Inside a Next.js request, after()
 * keeps a serverless function alive until the work finishes; elsewhere (scripts,
 * tests) it falls back to a detached promise. Durable retries come from
 * Trigger.dev when it is configured (see the enqueue* helpers).
 */
export function runInBackground(label: string, work: () => Promise<unknown>) {
  const run = () =>
    work().catch((error) => {
      console.error(`${label} failed`, error);
    });
  try {
    after(run);
  } catch {
    void run();
  }
}
