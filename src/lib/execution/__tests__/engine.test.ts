jest.mock('../groq', () => ({
  executeGroq: jest.fn(async (prompt: string) => `mock:${prompt}`),
}));

import type { Edge, Node } from '@xyflow/react';
import { executeWorkflow } from '../engine';
import { executeGroq } from '../groq';

describe('executeWorkflow', () => {
  it('executes the full graph in dependency order', async () => {
    const nodes: Node[] = [
      {
        id: 'request-inputs',
        type: 'requestInputs',
        position: { x: 0, y: 0 },
        data: {
          fields: [{ id: 'field-1', name: 'text_field', type: 'text_field', value: 'Hello world' }],
        },
      },
      {
        id: 'groq-1',
        type: 'groqNode',
        position: { x: 150, y: 0 },
        data: {
          prompt: '{{text_field}}',
          systemPrompt: 'Be concise.',
        },
      },
      {
        id: 'response',
        type: 'responseNode',
        position: { x: 300, y: 0 },
        data: {},
      },
    ];

    const edges: Edge[] = [
      {
        id: 'e1',
        source: 'request-inputs',
        target: 'groq-1',
        sourceHandle: 'text_field',
        targetHandle: 'Prompt',
      },
      {
        id: 'e2',
        source: 'groq-1',
        target: 'response',
        sourceHandle: 'Response',
        targetHandle: 'result',
      },
    ];

    const result = await executeWorkflow(nodes, edges);

    expect(result.executedNodeIds).toEqual(expect.arrayContaining(['request-inputs', 'groq-1', 'response']));
    expect(result.outputs['response']).toContain('mock:System: Be concise.');
    expect(result.nodeDetails).toHaveLength(3);
  });

  it('executes only the targeted selected nodes for selected-node scope', async () => {
    const nodes: Node[] = [
      {
        id: 'request-inputs',
        type: 'requestInputs',
        position: { x: 0, y: 0 },
        data: {
          fields: [{ id: 'field-1', name: 'text_field', type: 'text_field', value: 'Hello world' }],
        },
      },
      {
        id: 'groq-1',
        type: 'groqNode',
        position: { x: 150, y: 0 },
        data: {
          prompt: '{{text_field}}',
        },
      },
      {
        id: 'response',
        type: 'responseNode',
        position: { x: 300, y: 0 },
        data: {},
      },
    ];

    const edges: Edge[] = [
      {
        id: 'e1',
        source: 'request-inputs',
        target: 'groq-1',
        sourceHandle: 'text_field',
        targetHandle: 'Prompt',
      },
      {
        id: 'e2',
        source: 'groq-1',
        target: 'response',
        sourceHandle: 'Response',
        targetHandle: 'result',
      },
    ];

    const result = await executeWorkflow(nodes, edges, {
      targetNodeIds: ['groq-1'],
    });

    expect(result.executedNodeIds).toEqual(['groq-1']);
    expect(result.executedNodeIds).not.toContain('response');
    expect(result.executedNodeIds).not.toContain('request-inputs');
    expect(result.outputs['groq-1']).toContain('mock:Instruction: ');
  });

  it('passes every connected vision image to Groq', async () => {
    const imageOne = 'data:image/png;base64,one';
    const imageTwo = 'data:image/png;base64,two';
    const nodes: Node[] = [
      {
        id: 'request-inputs',
        type: 'requestInputs',
        position: { x: 0, y: 0 },
        data: {
          fields: [
            { id: 'image-1', name: 'image_field_1', type: 'image_field', value: imageOne },
            { id: 'image-2', name: 'image_field_2', type: 'image_field', value: imageTwo },
          ],
        },
      },
      {
        id: 'groq-1',
        type: 'groqNode',
        position: { x: 150, y: 0 },
        data: {
          prompt: 'Describe both images.',
        },
      },
    ];

    const edges: Edge[] = [
      {
        id: 'e1',
        source: 'request-inputs',
        target: 'groq-1',
        sourceHandle: 'image_field_1',
        targetHandle: 'Image (Vision)',
      },
      {
        id: 'e2',
        source: 'request-inputs',
        target: 'groq-1',
        sourceHandle: 'image_field_2',
        targetHandle: 'Image (Vision)',
      },
    ];

    await executeWorkflow(nodes, edges);

    expect(executeGroq).toHaveBeenLastCalledWith(
      expect.stringContaining('Describe both images.'),
      [imageOne, imageTwo]
    );
  });
});
