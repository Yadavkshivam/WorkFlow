import type { Prisma } from '@prisma/client';

/**
 * For storing graph data (React Flow nodes/edges, run details) in Json columns.
 * These values come from JSON (the browser or a stored run), so they are
 * JSON-serialisable; Prisma's input type just can't see that through their
 * TypeScript types. One documented cast instead of `as any` at every call.
 */
export function asJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}
