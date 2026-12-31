import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { errorResponse } from '@/lib/api-errors';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { ChangedElsewhereError, ConflictError, ForbiddenError, InputError, NotFoundError, QuotaExceededError } from '@/lib/errors';
import { requestIdOf, withIdempotency, type JsonResult } from '@/lib/idempotency';
import { rateLimit } from '@/lib/rate-limit';
import { readBodyLimited } from '@/lib/request-body';
import { ExtractionError } from '@/integrations/ai/errors';
import { authenticateApiKey } from '@/modules/apps/api-keys';
import { parseJson } from '@/lib/json';
import { TOO_BIG } from '@/lib/limits';

// The guided "Create" screen for the Chrome extension. The same modules as the
// website's, with the same roles and limits; only for people who connected
// their Chrome, never for workspace API keys.

const refused = (status: number, error: string, headers?: HeadersInit) => NextResponse.json({ error }, { status, headers });

async function authenticate(req: Request) {
  const auth = await authenticateApiKey(req);
  if (!auth) return refused(401, 'Invalid or missing key');
  if (!auth.person) return refused(403, 'An API key can only run tools. Connect the extension with your own account to create or change them.');
  const limit = await rateLimit('builder-api', auth.limitId, 240, 60);
  if (!limit.allowed) return refused(429, 'Too many requests. Wait a minute and try again.', { 'Retry-After': String(limit.resetSeconds) });
  return auth.person;
}

/** Answers with what `work` returns. */
export async function builderGet(req: Request, label: string, work: (ctx: WorkspaceContext) => Promise<unknown>) {
  try {
    const person = await authenticate(req);
    if (person instanceof NextResponse) return person;
    return NextResponse.json(await work(person), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error, label);
  }
}

// A definite no, in words for the person. Anything else is thrown on: it
// becomes a 500, which a repeat with the same Idempotency-Key tries again.
function refusal(error: unknown): JsonResult {
  if (error instanceof NotFoundError || error instanceof QuotaExceededError || error instanceof ForbiddenError) return { status: error.status, body: { error: error.message } };
  // `changed`: the panel offers to open the newer version.
  if (error instanceof ChangedElsewhereError) return { status: 422, body: { error: 'This tool was changed somewhere else in the meantime.', changed: true } };
  // A conflict is no 409 here: that means "still working on it" (withIdempotency).
  if (error instanceof InputError || error instanceof ConflictError || error instanceof ExtractionError) return { status: 422, body: { error: error.message } };
  if (error instanceof ZodError) return { status: 422, body: { error: 'Some fields are invalid.' } };
  throw error;
}

/**
 * Does `work` once per Idempotency-Key and answers with its result. It gets two
 * ids: `requestId` stays the same for every repeat, `claimId` is another one
 * after an unexpected error (a try that failed to start may start again). The panel
 * can be closed during a slow answer: asking again with the same key gets it.
 */
export async function builderPost(
  req: Request,
  { name, label, maxBytes = 100_000 }: { name: string; label: string; maxBytes?: number },
  work: (ctx: WorkspaceContext, body: unknown, ids: { requestId?: string; claimId?: string }) => Promise<JsonResult>
) {
  try {
    const person = await authenticate(req);
    if (person instanceof NextResponse) return person;
    const text = await readBodyLimited(req, maxBytes);
    if (text === null) return refused(413, TOO_BIG);
    let body: unknown;
    try {
      body = text ? parseJson(text) : {};
    } catch {
      return refused(400, 'Body must be JSON');
    }
    const scope = { workspaceId: person.workspace.id, name: `builder:${person.userId}:${name}` };
    return await withIdempotency(req, { ...scope, body: text }, (claimId) =>
      work(person, body, { claimId, requestId: requestIdOf(req, scope) }).catch(refusal)
    );
  } catch (error) {
    return errorResponse(error, label);
  }
}

export const done = (body: unknown): JsonResult => ({ status: 200, body });
