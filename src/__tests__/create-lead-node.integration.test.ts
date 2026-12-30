/**
 * @jest-environment node
 *
 * The Create Lead workflow step: files a lead in the run's workspace,
 * merges duplicates by email, and has no side effects in test runs.
 */
jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), unstable_noStore: jest.fn() }));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));

import type { Edge, Node } from '@xyflow/react';
import { db } from '@/lib/db';
import { executeLocalNode } from '@/lib/execution/engine';
import type { RuntimeOutput } from '@/lib/execution/engine';
import { settleBackgroundJobs } from '@/test-utils/settle';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const node: Node = { id: 'lead', type: 'createLeadNode', position: { x: 0, y: 0 }, data: {} };
const edges: Edge[] = [{ id: 'e', source: 'ai', sourceHandle: 'output', target: 'lead', targetHandle: 'Input' }];
const run = (value: unknown, runtime: Parameters<typeof executeLocalNode>[4]) =>
  executeLocalNode(node, edges, new Map<string, RuntimeOutput>([['ai', { output: value }]]), undefined, runtime);

describe('createLeadNode without a database', () => {
  it('needs a name', async () => {
    await expect(run({ email: 'a@example.com' }, { mode: 'test' })).rejects.toThrow(/needs a name/);
  });
  it('returns the lead without saving it in test runs', async () => {
    await expect(run({ name: ' Ada ', email: 'ada@example.com' }, { mode: 'test', workspaceId: 'w' })).resolves.toMatchObject({ leadId: null, Lead: { name: 'Ada', email: 'ada@example.com' } });
  });
});

describeDb('createLeadNode', () => {
  let workspaceId: string;

  beforeAll(async () => {
    process.env.AI_PROVIDER = 'mock';
    delete process.env.TRIGGER_PROJECT_REF;
    await db.$executeRawUnsafe('TRUNCATE "Workspace" CASCADE');
    workspaceId = (await db.workspace.create({ data: { name: 'Leads', slug: 'node-leads' } })).id;
  });

  afterAll(async () => {
    await settleBackgroundJobs();
    await db.$disconnect();
  });

  it('creates a lead, then merges a second one with the same email', async () => {
    const first = await run({ name: 'Grace', email: 'Grace@Example.com', company: 'Navy', message: 'Pricing please' }, { workspaceId, mode: 'normal' });
    expect(first).toMatchObject({ created: true, Lead: { name: 'Grace', company: 'Navy' } });
    const second = await run({ name: 'Grace H', email: 'grace@example.com' }, { workspaceId, mode: 'normal' });
    expect(second).toMatchObject({ created: false, leadId: first.leadId });
    const leads = await db.lead.findMany({ where: { workspaceId } });
    expect(leads).toHaveLength(1);
    expect(leads[0].source).toBe('workflow');
  });

  it('rejects an invalid email', async () => {
    await expect(run({ name: 'X', email: 'not-an-email' }, { workspaceId, mode: 'normal' })).rejects.toThrow(/Email is not valid/);
  });
});
