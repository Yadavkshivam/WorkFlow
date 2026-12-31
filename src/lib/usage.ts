import 'server-only';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import type { AiTokenUsage } from '@/lib/ai-usage';

type UsageClient = Pick<Prisma.TransactionClient, 'usage'>;

export function currentPeriod(date = new Date()) {
  return date.toISOString().slice(0, 7); // YYYY-MM
}

// Counts billable work per workspace per month. Plan caps are enforced on Day 6.
export async function incrementUsage(
  workspaceId: string,
  counts: { invoices?: number; leads?: number; aiCalls?: number; tokens?: AiTokenUsage },
  client: UsageClient = db
) {
  const period = currentPeriod();
  await client.usage.upsert({
    where: { workspaceId_period: { workspaceId, period } },
    create: {
      workspaceId,
      period,
      invoices: counts.invoices ?? 0,
      leads: counts.leads ?? 0,
      aiCalls: counts.aiCalls ?? 0,
      aiInputTokens: counts.tokens?.inputTokens ?? 0,
      aiOutputTokens: counts.tokens?.outputTokens ?? 0,
    },
    update: {
      invoices: { increment: counts.invoices ?? 0 },
      leads: { increment: counts.leads ?? 0 },
      aiCalls: { increment: counts.aiCalls ?? 0 },
      aiInputTokens: { increment: counts.tokens?.inputTokens ?? 0 },
      aiOutputTokens: { increment: counts.tokens?.outputTokens ?? 0 },
    },
  });
}
