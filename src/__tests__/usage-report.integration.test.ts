/**
 * @jest-environment node
 *
 * Usage page data: monthly usage with AI tokens and cost, and job failures.
 */
jest.mock('server-only', () => ({}));

import { db } from '@/lib/db';
import { incrementUsage } from '@/lib/usage';
import { recordJobFailure } from '@/lib/jobs';
import { recentPeriods, usageReport } from '@/modules/observability/usage-report';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

describe('recentPeriods', () => {
  it('lists months newest first across a year boundary', () => {
    expect(recentPeriods(3, new Date('2027-02-15T00:00:00Z'))).toEqual(['2027-02', '2027-01', '2026-12']);
  });
});

describeDb('usageReport', () => {
  let workspaceId: string;
  let otherId: string;

  beforeAll(async () => {
    await db.$executeRawUnsafe('TRUNCATE "JobFailure", "Usage", "Member", "Workspace" CASCADE');
    workspaceId = (await db.workspace.create({ data: { name: 'Usage', slug: 'usage-ws' } })).id;
    otherId = (await db.workspace.create({ data: { name: 'Other', slug: 'usage-other' } })).id;
    await incrementUsage(workspaceId, { invoices: 2, aiCalls: 3, tokens: { inputTokens: 1_000_000, outputTokens: 500_000 } });
    await incrementUsage(workspaceId, { aiCalls: 1, tokens: { inputTokens: 1_000_000, outputTokens: 500_000 } });
    await incrementUsage(otherId, { aiCalls: 99, tokens: { inputTokens: 9, outputTokens: 9 } });
    await recordJobFailure({ workspaceId, job: 'invoice.extract', targetType: 'invoice', targetId: 'i1' }, new Error('x'), 3);
    await recordJobFailure({ workspaceId, job: 'invoice.extract', targetType: 'invoice', targetId: 'i2' }, new Error('y'), 3);
    await recordJobFailure({ workspaceId: otherId, job: 'lead.qualify' }, new Error('z'), 3);
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it('adds up tokens, estimates cost and keeps empty months', async () => {
    const report = await usageReport(workspaceId, { months: 3, prices: { claude: { input: 1, output: 10 } } });
    expect(report.usage).toHaveLength(3);
    expect(report.usage[0]).toMatchObject({ invoices: 2, aiCalls: 4, inputTokens: 2_000_000, outputTokens: 1_000_000, estimatedCostUsd: 12 });
    expect(report.usage[1]).toMatchObject({ aiCalls: 0, inputTokens: 0, estimatedCostUsd: 0 });
    expect(report.pricesConfigured).toBe(true);
  });

  it('uses the highest price when several models are priced (tokens are not split by model)', async () => {
    const report = await usageReport(workspaceId, { months: 1, prices: { 'claude-big': { input: 5, output: 25 }, 'claude-small': { input: 1, output: 30 } } });
    // 2M input x $5 + 1M output x $30
    expect(report.usage[0].estimatedCostUsd).toBe(40);
    expect(report.costIsUpperBound).toBe(true);
  });

  it('shows no cost without prices, and only this workspace\'s job failures', async () => {
    const report = await usageReport(workspaceId, { months: 1, prices: {} });
    expect(report.usage[0].estimatedCostUsd).toBeNull();
    expect(report.pricesConfigured).toBe(false);
    expect(report.jobs).toEqual([{ job: 'invoice.extract', failures: 2, unresolved: 2 }]);
  });
});
