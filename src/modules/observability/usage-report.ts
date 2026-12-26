import 'server-only';
import { db } from '@/lib/db';
import { currentPeriod } from '@/lib/usage';
import { ceilingPrice, estimateCostUsd, parsePriceTable, type PriceTable } from '@/lib/ai-usage';

export type UsageRow = {
  period: string;
  invoices: number;
  leads: number;
  aiCalls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
};

export type JobHealth = { job: string; failures: number; unresolved: number };

// Last `months` calendar months, newest first, including months with no usage.
export function recentPeriods(months: number, now = new Date()): string[] {
  const periods: string[] = [];
  for (let i = 0; i < months; i += 1) {
    periods.push(currentPeriod(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  }
  return periods;
}

/**
 * Usage, AI tokens and estimated AI cost per month, plus background-job
 * failures over the last 7 days, for one workspace. Cost uses AI_PRICES_JSON
 * (null when no prices are configured).
 */
export async function usageReport(workspaceId: string, { months = 6, prices = parsePriceTable(process.env.AI_PRICES_JSON), now = new Date() }: { months?: number; prices?: PriceTable; now?: Date } = {}) {
  const periods = recentPeriods(months, now);
  const rows = await db.usage.findMany({ where: { workspaceId, period: { in: periods } } });
  const byPeriod = new Map(rows.map((row) => [row.period, row]));
  // Monthly tokens are not split by model, so with several prices the cost is an upper bound.
  const monthlyPrice = ceilingPrice(prices);
  const usage: UsageRow[] = periods.map((period) => {
    const row = byPeriod.get(period);
    const tokens = { inputTokens: row?.aiInputTokens ?? 0, outputTokens: row?.aiOutputTokens ?? 0 };
    return {
      period,
      invoices: row?.invoices ?? 0,
      leads: row?.leads ?? 0,
      aiCalls: row?.aiCalls ?? 0,
      ...tokens,
      estimatedCostUsd: estimateCostUsd(tokens, monthlyPrice),
    };
  });

  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const failures = await db.jobFailure.groupBy({
    by: ['job'],
    where: { workspaceId, createdAt: { gte: since } },
    _count: { _all: true },
  });
  const unresolved = await db.jobFailure.groupBy({
    by: ['job'],
    where: { workspaceId, resolvedAt: null },
    _count: { _all: true },
  });
  const jobs = new Map<string, JobHealth>();
  for (const f of failures) jobs.set(f.job, { job: f.job, failures: f._count._all, unresolved: 0 });
  for (const u of unresolved) jobs.set(u.job, { job: u.job, failures: jobs.get(u.job)?.failures ?? 0, unresolved: u._count._all });

  return { usage, jobs: [...jobs.values()].sort((a, b) => b.failures - a.failures), pricesConfigured: Object.keys(prices).length > 0, costIsUpperBound: Object.keys(prices).length > 1 };
}
