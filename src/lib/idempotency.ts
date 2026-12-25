import 'server-only';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

// Idempotency-Key support for public write APIs (same contract as Stripe's):
// - First request with a key runs normally; its response is stored for 24 h.
// - A retry with the same key and the same body gets the stored response,
//   marked with "Idempotent-Replayed: true", and the work is not repeated.
// - The same key with a different body is rejected (422): it is a client bug.
// - A retry while the first request is still running gets 409.
// - 5xx, 402 (plan limit) and 429 responses are not stored, so a retry after
//   the problem is fixed does the work.

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/; // printable ASCII, no spaces

export type JsonResult = { status: number; body: unknown };

const json = (status: number, body: unknown, replayed = false) =>
  NextResponse.json(body, { status, headers: replayed ? { 'Idempotent-Replayed': 'true' } : undefined });

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export async function withIdempotency(
  req: Request,
  scope: { workspaceId: string; name: string; body: string },
  handler: () => Promise<JsonResult>,
): Promise<NextResponse> {
  const key = req.headers.get(IDEMPOTENCY_HEADER);
  if (key === null) {
    const result = await handler();
    return json(result.status, result.body);
  }
  if (!KEY_PATTERN.test(key)) {
    return json(400, { error: 'Idempotency-Key must be 1-255 printable characters without spaces.' });
  }

  const requestHash = createHash('sha256').update(scope.body).digest('hex');
  const where = { workspaceId_scope_key: { workspaceId: scope.workspaceId, scope: scope.name, key } };
  const now = new Date();

  // Claim the key. An expired claim is removed first so the key can be reused.
  await db.idempotencyKey.deleteMany({ where: { workspaceId: scope.workspaceId, scope: scope.name, key, expiresAt: { lte: now } } });
  try {
    await db.idempotencyKey.create({
      data: { workspaceId: scope.workspaceId, scope: scope.name, key, requestHash, expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS) },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await db.idempotencyKey.findUnique({ where });
    if (!existing) return json(409, { error: 'A request with this Idempotency-Key is in progress; retry shortly.' });
    if (existing.requestHash !== requestHash) {
      return json(422, { error: 'This Idempotency-Key was already used with a different request body.' });
    }
    if (existing.responseStatus === null) {
      return json(409, { error: 'A request with this Idempotency-Key is in progress; retry shortly.' });
    }
    return json(existing.responseStatus, existing.responseBody, true);
  }

  let result: JsonResult;
  try {
    result = await handler();
  } catch (error) {
    await db.idempotencyKey.delete({ where }).catch(() => undefined);
    throw error;
  }

  if (result.status >= 500 || result.status === 402 || result.status === 429) {
    await db.idempotencyKey.delete({ where }).catch(() => undefined);
  } else {
    await db.idempotencyKey.update({
      where,
      data: { responseStatus: result.status, responseBody: result.body == null ? Prisma.JsonNull : (result.body as Prisma.InputJsonValue) },
    });
  }
  return json(result.status, result.body);
}

/** Housekeeping, run from the cron route. */
export async function purgeExpiredIdempotencyKeys(now = new Date()) {
  const { count } = await db.idempotencyKey.deleteMany({ where: { expiresAt: { lte: now } } });
  return count;
}
