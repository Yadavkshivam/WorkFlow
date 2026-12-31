import 'server-only';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { logger } from '@/lib/logger';
import { cut } from '@/lib/text';

export type JobRef = {
  job: string; // e.g. "extract-invoice"
  workspaceId?: string | null;
  targetType?: string;
  targetId?: string;
  payload?: Prisma.InputJsonValue;
};

function safeMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return cut(message, 500) || 'Unknown error';
}

/** Adds a job that failed after its last retry to the dead-letter list. Never throws. */
export async function recordJobFailure(ref: JobRef, error: unknown, attempts: number) {
  try {
    await db.jobFailure.create({
      data: {
        job: ref.job,
        workspaceId: ref.workspaceId ?? null,
        targetType: ref.targetType ?? null,
        targetId: ref.targetId ?? null,
        attempts,
        error: safeMessage(error),
        payload: ref.payload,
      },
    });
  } catch (dbError) {
    // The dead-letter write must not hide the original failure.
    logger.error('Could not record job failure', { job: ref.job, targetId: ref.targetId, error: dbError });
  }
}

/** Marks earlier failures for a target as resolved once a later attempt succeeds. */
export async function resolveJobFailures(workspaceId: string, targetType: string, targetId: string) {
  await db.jobFailure.updateMany({
    where: { workspaceId, targetType, targetId, resolvedAt: null },
    data: { resolvedAt: new Date() },
  });
}
