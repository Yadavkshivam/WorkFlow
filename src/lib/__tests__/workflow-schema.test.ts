import { executeWorkflowPayloadSchema } from '../workflow-schema';

describe('executeWorkflowPayloadSchema', () => {
  it('fills in a default node position for execution payloads', () => {
    const parsed = executeWorkflowPayloadSchema.parse({
      workflowId: 'wf_123',
      nodes: [
        {
          id: 'node-1',
          type: 'groqNode',
          data: { prompt: 'Hello' },
        },
      ],
      edges: [],
    });

    expect(parsed.nodes[0]?.position).toEqual({ x: 0, y: 0 });
  });
});
