// How the browser talks to the server: one place that knows connections drop.
// Nothing here throws, so no button can stay busy and no screen can stop
// asking because of one lost request.

import { isTooBig, TOO_BIG } from './limits';

export type Answer<T> = { ok: true; data: T } | { ok: false; error: string; status: number; data?: Record<string, unknown> };

/** Nobody answered (status 0). */
export const NO_CONNECTION = 'There is no connection. Check your internet and try again.';
export const SIGNED_OUT = 'You are signed out. Sign in again in another tab, then try again here.';
/** More than one request can carry; sending it again never helps (status 413). */
const tooBig = { ok: false as const, error: TOO_BIG, status: 413 };
const NOT_THROUGH = 'That did not go through. Try again in a moment.';

/**
 * Sends a request and reads its JSON answer. A page instead of JSON means that
 * the sign-in check answered: the session has ended.
 */
export async function requestJson<T>(url: string, { timeoutMs = 60_000, signal, ...init }: RequestInit & { timeoutMs?: number } = {}): Promise<Answer<T>> {
  // Whatever stands before us, Vercel for one, refuses it too, but only after the upload.
  if (typeof init.body === 'string' && isTooBig(init.body)) return tooBig;
  const abort = new AbortController();
  const stop = () => abort.abort();
  // A connection that died without a word would otherwise be waited for for ever.
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener('abort', stop);
  try {
    if (signal?.aborted) stop();
    const response = await fetch(url, { ...init, signal: abort.signal });
    const status = response.status ?? (response.ok ? 200 : 500);
    const data = await response.json().catch(() => undefined);
    if (response.ok && data !== undefined) return { ok: true, data: data as T };
    if (status === 413) return tooBig; // with or without our own words
    if (status === 401 || (data === undefined && status < 500)) return { ok: false, error: SIGNED_OUT, status: 401 };
    return { ok: false, error: typeof data?.error === 'string' ? data.error : NOT_THROUGH, status, data };
  } catch {
    return { ok: false, error: NO_CONNECTION, status: 0 };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

export const sendJson = <T>(url: string, body: unknown, init: RequestInit & { timeoutMs?: number } = {}) =>
  requestJson<T>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...init });

/** Calls a server action. They throw when the connection is lost; this says so instead. `sent`: what goes with it, when it can hold files. */
export async function attempt<T>(action: () => Promise<T>, sent?: unknown): Promise<T | { ok: false; error: string }> {
  if (sent !== undefined && isTooBig(JSON.stringify(sent))) return { ok: false, error: TOO_BIG };
  try {
    return await action();
  } catch {
    return { ok: false, error: typeof navigator !== 'undefined' && navigator.onLine === false ? NO_CONNECTION : 'That did not go through. Check your connection and try again.' };
  }
}

const SLOWEST_MS = 10_000;

/** Waits, but not longer than until the connection is back or `signal` ends it. */
function pause(ms: number, signal: AbortSignal | undefined, untilOnline: boolean) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      window.removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
    if (untilOnline) window.addEventListener('online', done);
  });
}

/** Worth asking again: nobody answered, the server had a problem or was busy, or the person has to sign in first. */
const mayPass = (status: number) => status === 0 || status >= 500 || status === 401 || status === 408 || status === 429;

/**
 * Asks again and again until the answer is final. Lost requests only slow it
 * down: the work goes on at the server, so there is always something to wait
 * for. It ends early on a definite no (deleted, no access) and with null when
 * `signal` is aborted. `onTrouble` gets the reason once two requests in a row
 * were lost, and null when it works again.
 */
export async function pollUntilDone<T>(
  load: (signal?: AbortSignal) => Promise<Answer<T>>,
  { isDone, onUpdate, onTrouble, signal, everyMs = 1_200 }: { isDone: (data: T) => boolean; onUpdate?: (data: T) => void; onTrouble?: (error: string | null) => void; signal?: AbortSignal; everyMs?: number }
): Promise<Answer<T> | null> {
  let missed = 0;
  for (;;) {
    await pause(Math.min(everyMs * 2 ** missed, Math.max(SLOWEST_MS, everyMs)), signal, missed > 0);
    if (signal?.aborted) return null;
    const answer = await load(signal);
    if (signal?.aborted) return null;
    if (!answer.ok) {
      if (!mayPass(answer.status)) return answer;
      missed = Math.min(missed + 1, 10);
      if (missed === 2) onTrouble?.(answer.error);
      continue;
    }
    if (missed > 1) onTrouble?.(null);
    missed = 0;
    onUpdate?.(answer.data);
    if (isDone(answer.data)) return answer;
  }
}
