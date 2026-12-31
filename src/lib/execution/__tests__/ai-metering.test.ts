/**
 * @jest-environment node
 */
// Jest globals (not @jest/globals): only then are the mocks below hoisted above
// the static imports, which the Groq mock needs.

const mockCalls: string[] = [];
const calls = mockCalls;
jest.mock('@/modules/billing/quota', () => ({
  assertWithinQuota: jest.fn(async (workspaceId: string) => {
    mockCalls.push(`check:${workspaceId}`);
    if (workspaceId === 'full') throw new Error('Your Free plan includes 200 AI actions a month');
  }),
}));
jest.mock('@/lib/usage', () => ({
  incrementUsage: jest.fn(async (workspaceId: string, counts: unknown) => {
    mockCalls.push(`count:${workspaceId}:${JSON.stringify(counts)}`);
  }),
}));
// Relative path: the LLM node imports '../../groq', so this mock must match it.
jest.mock('../groq', () => ({ executeGroq: jest.fn(async () => 'groq answer') }));

import { meteredAiCall } from '@/lib/execution/engine/ai-metering';
import { runGraph } from '@/lib/execution/engine';
import { executeGroq } from '../groq';

describe('meteredAiCall', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('checks the quota, calls, then counts the call and tokens', async () => {
    const tokens = { inputTokens: 3, outputTokens: 4 };
    expect(await meteredAiCall({ workspaceId: 'w' }, async () => ({ value: 'x', tokens }))).toBe('x');
    expect(calls).toEqual(['check:w', `count:w:${JSON.stringify({ aiCalls: 1, tokens })}`]);
  });

  it('does not call the model or count anything over the quota', async () => {
    const call = jest.fn(async () => ({ value: 'x' }));
    await expect(meteredAiCall({ workspaceId: 'full' }, call)).rejects.toThrow(/200 AI actions/);
    expect(call).not.toHaveBeenCalled();
    expect(calls).toEqual(['check:full']);
  });

  it('is not metered without a workspace', async () => {
    expect(await meteredAiCall(undefined, async () => ({ value: 1 }))).toBe(1);
    expect(calls).toEqual([]);
  });

  it('meters the Groq LLM step', async () => {
    const nodes = [{ id: 'llm', type: 'groqNode', position: { x: 0, y: 0 }, data: { prompt: 'Hi' } }];
    expect((await runGraph(nodes, [], { runtime: { workspaceId: 'w' } })).status).toBe('success');
    expect(calls).toEqual(['check:w', `count:w:${JSON.stringify({ aiCalls: 1 })}`]);

    calls.length = 0;
    (executeGroq as jest.Mock).mockClear();
    const blocked = await runGraph(nodes, [], { runtime: { workspaceId: 'full' } });
    expect(blocked.status).toBe('failed');
    expect(blocked.error).toMatch(/200 AI actions/);
    expect(executeGroq).not.toHaveBeenCalled();
  });
});
