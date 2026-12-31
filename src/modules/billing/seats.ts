import type { Prisma } from '@prisma/client';
import { recordAudit } from '@/lib/audit';
import { db } from '@/lib/db';
import { QuotaExceededError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { effectivePlan } from './plans';

type SeatClient = Pick<Prisma.TransactionClient, 'member' | 'workspace'>;

/**
 * Per-plan seat limit. Existing members always keep access (a downgrade never
 * locks anyone out); only a *new* member beyond the limit is refused. Two
 * people joining at the same instant can exceed the limit by one; the
 * billing panel shows that as over-limit.
 */
export async function assertSeatAvailable(workspaceId: string, client: SeatClient = db) {
  const workspace = await client.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true, planStatus: true } });
  const limit = effectivePlan(workspace).limits.seats;
  const used = await client.member.count({ where: { workspaceId } });
  if (used >= limit) {
    throw new QuotaExceededError(`This workspace has reached its limit of ${limit} members. An owner can upgrade the plan or remove a member.`);
  }
}

const DAY_MS = 24 * 60 * 60_000;

/** Puts it in the activity log, at most once a day per person, so that the owner hears that somebody can't get in. */
export async function noteRefusedMember(workspaceId: string, userId: string) {
  try {
    const entry = { workspaceId, action: 'member.no_seat_left', targetId: userId };
    if (await db.auditLog.findFirst({ where: { ...entry, createdAt: { gt: new Date(Date.now() - DAY_MS) } }, select: { id: true } })) return;
    await recordAudit({ ...entry, actorId: userId, targetType: 'member' });
  } catch (error) {
    logger.error('Noting a refused member failed', { workspaceId, error });
  }
}
