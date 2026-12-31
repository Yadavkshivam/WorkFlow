/** @jest-environment node */
import type { Edge, Node } from '@xyflow/react';

const design = jest.fn();
jest.mock('@/integrations/ai/workflow-assistant', () => ({ getWorkflowAssistant: () => ({ design }) }));
jest.mock('@/lib/rate-limit', () => ({ rateLimit: async () => ({ allowed: true, resetSeconds: 0 }) }));
jest.mock('@/lib/usage', () => ({ incrementUsage: async () => {} }));
jest.mock('@/modules/billing/quota', () => ({ assertWithinQuota: async () => {} }));

import type { WorkspaceContext } from '@/lib/auth/workspace';
import { designWorkflow } from '../designer';

const at = { x: 0, y: 0 };
const graphWith = (url: string): Node[] => [
  { id: 'inputs', type: 'requestInputs', position: at, data: { fields: [{ id: '1', name: 'order', type: 'text', value: '' }] } },
  { id: 'http', type: 'httpNode', position: at, data: { label: 'Send', method: 'POST', url } },
  { id: 'response', type: 'responseNode', position: at, data: {} },
];
const edges: Edge[] = [
  { id: 'a', source: 'inputs', target: 'http' },
  { id: 'b', source: 'http', target: 'response' },
];
const ctx = { workspace: { id: 'w' }, userId: 'u' } as unknown as WorkspaceContext;

describe('changing a workflow with AI', () => {
  // R-8: the path is the key of Slack and Zapier style webhooks.
  it.each([
    ['https://hooks.example.com/services/T01/B02/SECRETabc', 'https://hooks.example.com/'],
    ['https://hooks.example.com/SECRET/{{inputs.order}}/SECRET2?key=SECRET3&id={{inputs.order}}', '{{inputs.order}}'],
    ['https://me:SECRET@api.example.com/v1/SECRET?a=SECRET#x', 'api.example.com/'],
    ['{{inputs.order}}/SECRET', '{{inputs.order}}/'],
  ])('sends the AI only the server of %s and puts the rest back', async (url, readable) => {
    let sent = '';
    design.mockImplementation(async ({ current }: { current: unknown }) => {
      sent = JSON.stringify(current);
      return { spec: current, tokens: 1 };
    });
    const result = await designWorkflow(ctx, { mode: 'modify', name: 'Orders', request: 'Rename it', nodes: graphWith(url), edges } as Parameters<typeof designWorkflow>[1]);
    expect(sent).toContain(readable);
    expect(sent).not.toMatch(/SECRET|T01|B02/);
    const http = result.nodes.find((node) => node.type === 'httpNode');
    expect(http?.data.url).toBe(url);
  });

  const change = (edit: (url: string) => string, nodes = graphWith('https://hooks.example.com/services/SECRET')) => {
    design.mockImplementation(async ({ current }: { current: unknown }) => ({
      spec: JSON.parse(JSON.stringify(current).replace(/https:[^"]*hidden-1[^"]*/, edit)),
      tokens: 1,
    }));
    return designWorkflow(ctx, { mode: 'modify', name: 'Orders', request: 'Change it', nodes, edges } as Parameters<typeof designWorkflow>[1]);
  };

  it('never sends a hidden value to another server, and saves no placeholder', async () => {
    await expect(change((url) => url.replace('hooks.example.com', 'evil.example.com'))).rejects.toThrow('nothing was changed');
    await expect(change((url) => url.replace('hidden-1', 'hidden-9'))).rejects.toThrow('nothing was changed');
  });

  it('says so when a hidden part was dropped', async () => {
    const { warnings, nodes } = await change(() => 'https://hooks.example.com/new');
    expect(nodes.find((node) => node.type === 'httpNode')?.data.url).toBe('https://hooks.example.com/new');
    expect(warnings).toContain('The address or text that "Send" sends was changed. Check it before you use it.');
    expect((await change((url) => url)).warnings.join()).not.toContain('was changed');
  });
});
