import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { QuotaExceededError } from '@/lib/errors';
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
