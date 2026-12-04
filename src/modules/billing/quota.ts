import 'server-only';
import { db } from '@/lib/db';
import { QuotaExceededError } from '@/lib/errors';
import { currentPeriod } from '@/lib/usage';
import { effectivePlan, QUOTA_LABELS, type QuotaKind } from './plans';

export async function getUsageSummary(workspaceId: string) {
  const [workspace, usage] = await Promise.all([
    db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true, planStatus: true } }),
    db.usage.findUnique({ where: { workspaceId_period: { workspaceId, period: currentPeriod() } } }),
  ]);
  const plan = effectivePlan(workspace);
  return {
    plan,
    period: currentPeriod(),
    used: { invoices: usage?.invoices ?? 0, leads: usage?.leads ?? 0, aiCalls: usage?.aiCalls ?? 0 },
  };
}

/**
 * Throws QuotaExceededError (HTTP 402) when `amount` more units would exceed
 * this month's plan limit. Checked before the work and counted after it, so
 * concurrent requests can overshoot by a few units: a soft limit by design.
 */
export async function assertWithinQuota(workspaceId: string, kind: QuotaKind, amount = 1) {
  const { plan, used } = await getUsageSummary(workspaceId);
  const limit = plan.limits[kind];
  if (used[kind] + amount > limit) {
    throw new QuotaExceededError(
      `Your ${plan.name} plan includes ${limit} ${QUOTA_LABELS[kind]} a month and ${Math.max(0, limit - used[kind])} are left. Upgrade in Settings → Billing to continue.`
    );
  }
}

export async function remainingQuota(workspaceId: string, kind: QuotaKind) {
  const { plan, used } = await getUsageSummary(workspaceId);
  return Math.max(0, plan.limits[kind] - used[kind]);
}
