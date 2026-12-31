/**
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { Edge, Node } from '@xyflow/react';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/db', () => ({ db: {} }));
jest.mock('@/integrations/ai/structured-ai', () => ({
  getStructuredAI: () => ({
    name: 'test',
    generate: async ({ fields }: { fields: { name: string; type: string }[] }) => ({
      values: Object.fromEntries(fields.map((field) => [field.name, field.type === 'number' ? 90 : `${field.name} value`])),
      tokens: { inputTokens: 0, outputTokens: 0 },
    }),
  }),
}));

import { graphToSpec, isEmptyCanvas, specToGraph, workflowSpecSchema, type WorkflowSpec } from '../assistant-spec';
import { checkWorkflowForPublish, injectInputs } from '../graph';
import { runGraph } from '@/lib/execution/engine';
import { getWorkflowAssistant } from '@/integrations/ai/workflow-assistant';

const blank = {
  instruction: '', outputFields: [], template: '', prompt: '', systemPrompt: '', calculations: [], conditionLeft: '', conditionOperator: 'equals' as const,
  conditionRight: '', httpMethod: 'GET' as const, httpUrl: '', httpHeaders: '', httpBody: '', reviewTitle: '', reviewInstructions: '', collection: '',
};

const triage: WorkflowSpec = {
  name: 'Ticket Triage',
  summary: 'Classifies tickets; urgent ones wait for review.',
  inputs: [
    { name: 'ticket', label: 'Ticket', type: 'long_text', required: true, options: [], helpText: '' },
    { name: 'plan', label: 'Plan', type: 'dropdown', required: false, options: ['Free', 'Pro', 'Pro'], helpText: 'Customer plan' },
  ],
  steps: [
    {
      ...blank,
      id: 'classify',
      type: 'aiStructuredNode',
      label: 'Classify',
      instruction: 'Classify {{inputs.ticket}}',
      outputFields: [
        { name: 'category', type: 'text', description: '' },
        { name: 'urgency', type: 'number', description: '1-5' },
      ],
    },
    { ...blank, id: 'urgent?', type: 'conditionNode', label: 'Urgent?', conditionLeft: '{{Input.urgency}}', conditionOperator: 'greater_than', conditionRight: '3' },
    { ...blank, id: 'review', type: 'humanReviewNode', label: 'Review', reviewTitle: 'Check it' },
  ],
  connections: [
    { from: 'inputs', fromHandle: 'ticket', to: 'classify' },
    { from: 'classify', fromHandle: 'result', to: 'urgent?' },
    { from: 'urgent?', fromHandle: 'yes', to: 'review' },
    { from: 'review', fromHandle: 'approve', to: 'result' },
    { from: 'urgent?', fromHandle: 'false', to: 'response' },
  ],
};

describe('spec → canvas', () => {
  it('builds valid nodes, fixes handles and lays them out', () => {
    expect(workflowSpecSchema.parse(triage)).toBeTruthy();
    const graph = specToGraph(triage);
    expect(graph.warnings).toEqual([]);
    expect(graph.nodes.map((node) => `${node.id}:${node.type}`)).toEqual([
      'request-inputs:requestInputs',
      'classify:aiStructuredNode',
      'urgent-:conditionNode',
      'review:humanReviewNode',
      'response:responseNode',
    ]);
    expect(graph.edges.map((edge) => `${edge.source}.${edge.sourceHandle}->${edge.target}.${edge.targetHandle}`)).toEqual([
      'request-inputs.ticket->classify.Input',
      'classify.Result->urgent-.Input',
      'urgent-.True->review.Input',
      'review.Approved->response.result',
      'urgent-.False->response.result',
    ]);
    const fields = (graph.nodes[0].data as any).fields;
    expect(fields[1]).toEqual(expect.objectContaining({ name: 'plan', type: 'dropdown', options: ['Free', 'Pro'], helpText: 'Customer plan' }));
    const x = (id: string) => graph.nodes.find((node) => node.id === id)!.position.x;
    expect(x('request-inputs')).toBeLessThan(x('classify'));
    expect(x('classify')).toBeLessThan(x('urgent-'));
    expect(x('review')).toBeLessThan(x('response'));
    expect(checkWorkflowForPublish(graph.nodes, graph.edges).errors).toEqual([]);
  });

  it('produces a workflow that runs', async () => {
    const graph = specToGraph(triage);
    const result = await runGraph(injectInputs(graph.nodes, { ticket: 'Site is down', plan: 'Pro' }), graph.edges);
    expect(result.status).toBe('waiting');
    expect(result.waiting[0]).toEqual(expect.objectContaining({ nodeId: 'review', value: { category: 'category value', urgency: 90 } }));
  });

  it('builds a Calculate step, repairs its names and goes back to the same spec', () => {
    const calculate = { ...blank, id: 'calc', type: 'calculateNode' as const, label: 'Add it up', calculations: [
      { name: 'result', formula: 'sum(category)', description: '' },
      { name: 'with rent', formula: 'result + 5', description: 'More' },
    ] };
    const graph = specToGraph({
      ...triage,
      steps: [triage.steps[0], calculate],
      connections: [{ from: 'inputs', fromHandle: 'ticket', to: 'classify' }, { from: 'classify', fromHandle: 'Result', to: 'calc' }, { from: 'calc', fromHandle: 'with rent', to: 'result' }],
    });
    expect((graph.nodes[2].data as any).calculations).toEqual([
      { id: 'c1', name: 'result_value', formula: 'sum(category)', description: '' },
      { id: 'c2', name: 'with_rent', formula: 'result_value + 5', description: 'More' },
    ]);
    expect(graph.edges.map((edge) => `${edge.source}.${edge.sourceHandle}->${edge.target}.${edge.targetHandle}`)).toEqual([
      'request-inputs.ticket->classify.Input', 'classify.Result->calc.Input', 'calc.with_rent->response.result',
    ]);
    expect(checkWorkflowForPublish(graph.nodes, graph.edges).errors).toEqual([]);

    const spec = graphToSpec(graph.nodes, graph.edges);
    expect(workflowSpecSchema.parse(spec).steps[1].calculations).toHaveLength(2);
    const again = specToGraph(spec, graph.nodes, graph.edges);
    expect(again.nodes.map((node) => node.data)).toEqual(graph.nodes.map((node) => node.data));
    expect(again.edges.map((edge) => edge.id)).toEqual(graph.edges.map((edge) => edge.id));
  });

  it('keeps a formula that is too long an error instead of cutting it', () => {
    const graph = specToGraph({ ...triage, steps: [{ ...blank, id: 'calc', type: 'calculateNode', label: 'Sum', calculations: [{ name: 'a', formula: `1${' + 1'.repeat(200)}`, description: '' }] }], connections: [{ from: 'calc', fromHandle: 'a', to: 'result' }] });
    expect(checkWorkflowForPublish(graph.nodes, graph.edges).errors[0]).toContain('Sum: “a”: The formula is too long');
  });

  it('drops connections to steps or outputs that do not exist', () => {
    const graph = specToGraph({
      ...triage,
      connections: [
        { from: 'inputs', fromHandle: 'nope', to: 'classify' },
        { from: 'ghost', fromHandle: 'Result', to: 'result' },
        { from: 'urgent?', fromHandle: 'maybe', to: 'review' },
      ],
    });
    expect(graph.edges).toEqual([]);
    expect(graph.warnings).toHaveLength(4); // three bad connections + nothing reaches the result
  });

  it('keeps ids, positions, test values and the form/result node ids of an existing canvas', () => {
    const existing: Node[] = [
      { id: 'node-inputs', type: 'requestInputs', position: { x: 5, y: 6 }, data: { fields: [{ id: 'f-ticket', name: 'ticket', type: 'long_text', value: 'test ticket' }] } },
      { id: 'classify', type: 'aiStructuredNode', position: { x: 700, y: 50 }, data: { instruction: 'old', fields: [], label: 'Old' } },
      { id: 'crop', type: 'cropImageNode', position: { x: 1, y: 1 }, data: { x: 0 } },
      { id: 'node-response', type: 'responseNode', position: { x: 900, y: 9 }, data: {} },
    ];
    const existingEdges: Edge[] = [{ id: 'c', source: 'node-inputs', target: 'crop', sourceHandle: 'ticket', targetHandle: 'Input Image' }];
    const graph = specToGraph(triage, existing, existingEdges);
    const ids = graph.nodes.map((node) => node.id);
    expect(ids).toEqual(['node-inputs', 'classify', 'urgent-', 'review', 'node-response', 'crop']);
    expect(graph.nodes[0].position).toEqual({ x: 5, y: 6 });
    expect((graph.nodes[0].data as any).fields[0]).toEqual(expect.objectContaining({ id: 'f-ticket', value: 'test ticket' }));
    expect(graph.nodes[1].position).toEqual({ x: 700, y: 50 });
    expect(graph.edges.some((edge) => edge.target === 'node-response')).toBe(true);
    expect(graph.edges.some((edge) => edge.id === 'c')).toBe(true); // crop step kept with its connection
  });

  it('round-trips the canvas through a spec', () => {
    const graph = specToGraph(triage);
    const spec = graphToSpec(graph.nodes, graph.edges, 'Ticket Triage');
    expect(workflowSpecSchema.parse(spec)).toBeTruthy();
    const again = specToGraph(spec, graph.nodes, graph.edges);
    expect(again.edges.map((edge) => edge.id).sort()).toEqual(graph.edges.map((edge) => edge.id).sort());
    expect(again.nodes.map((node) => node.data)).toEqual(graph.nodes.map((node) => node.data));
  });

  it('keeps target handles and field settings it cannot describe, and never approves a rejection', () => {
    const existing: Node[] = [
      { id: 'request-inputs', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [{ id: 'f', name: 'rules', type: 'text', value: '', placeholder: 'Be brief' }] } },
      { id: 'answer', type: 'groqNode', position: { x: 400, y: 0 }, data: { prompt: 'Hi', systemPrompt: '' } },
      { id: 'response', type: 'responseNode', position: { x: 800, y: 0 }, data: {} },
    ];
    const existingEdges: Edge[] = [
      { id: 'sys', source: 'request-inputs', sourceHandle: 'rules', target: 'answer', targetHandle: 'System Prompt' },
      { id: 'out', source: 'answer', sourceHandle: 'Response', target: 'response', targetHandle: 'result' },
    ];
    const graph = specToGraph(graphToSpec(existing, existingEdges), existing, existingEdges);
    expect(graph.edges.find((edge) => edge.target === 'answer')?.targetHandle).toBe('System Prompt');
    expect((graph.nodes[0].data as any).fields[0].placeholder).toBe('Be brief');

    const denied = specToGraph({ ...triage, connections: [{ from: 'review', fromHandle: 'Denied', to: 'result' }] });
    expect(denied.edges[0].sourceHandle).toBe('Rejected');
  });

  it('knows an empty canvas', () => {
    expect(isEmptyCanvas([{ id: 'a', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [] } }, { id: 'b', type: 'responseNode', position: { x: 0, y: 0 }, data: {} }])).toBe(true);
    expect(isEmptyCanvas(specToGraph(triage).nodes)).toBe(false);
  });
});

describe('mock assistant', () => {
  it('builds and then changes a workflow', async () => {
    process.env.AI_PROVIDER = 'mock';
    try {
      const assistant = getWorkflowAssistant();
      const created = await assistant.design({ request: 'extract invoice fields from a pdf', current: null, history: [] });
      const graph = specToGraph(created.spec);
      expect(graph.nodes.map((node) => node.type)).toEqual(['requestInputs', 'extractNode', 'responseNode']);
      expect(checkWorkflowForPublish(graph.nodes, graph.edges).errors).toEqual([]);

      const changed = await assistant.design({ request: 'add a human review and save the record', current: graphToSpec(graph.nodes, graph.edges), history: [] });
      const next = specToGraph(changed.spec, graph.nodes, graph.edges);
      expect(next.nodes.map((node) => node.type)).toEqual(['requestInputs', 'extractNode', 'humanReviewNode', 'saveRecordNode', 'responseNode']);
      expect(next.edges.map((edge) => `${edge.source}.${edge.sourceHandle}->${edge.target}`)).toEqual([
        'request-inputs.document->analyse',
        'analyse.Result->review',
        'review.Approved->save',
        'save.Record->response',
      ]);
      expect(checkWorkflowForPublish(next.nodes, next.edges).errors).toEqual([]);
    } finally {
      delete process.env.AI_PROVIDER;
    }
  });

  it('reads and then calculates when numbers are to be added up', async () => {
    process.env.AI_PROVIDER = 'mock';
    try {
      const { spec } = await getWorkflowAssistant().design({ request: 'From a photo of my notes tell me my total profit or loss', current: null, history: [] });
      const graph = specToGraph(spec);
      expect(graph.nodes.map((node) => node.type)).toEqual(['requestInputs', 'extractNode', 'calculateNode', 'responseNode']);
      expect(checkWorkflowForPublish(graph.nodes, graph.edges).errors).toEqual([]);
    } finally {
      delete process.env.AI_PROVIDER;
    }
  });

  it('moves the Response past a step added at the end', () => {
    const first = specToGraph({ ...triage, steps: triage.steps.slice(0, 1), connections: [{ from: 'inputs', fromHandle: 'ticket', to: 'classify' }, { from: 'classify', fromHandle: 'Result', to: 'result' }] });
    const spec = graphToSpec(first.nodes, first.edges);
    spec.steps.push({ ...blank, id: 'save', type: 'saveRecordNode', label: 'Save', collection: 'records' });
    spec.connections = [spec.connections[0], { from: 'classify', fromHandle: 'Result', to: 'save' }, { from: 'save', fromHandle: 'Record', to: 'result' }];
    const next = specToGraph(spec, first.nodes, first.edges);
    const x = (id: string) => next.nodes.find((node) => node.id === id)!.position.x;
    expect(x('classify')).toBe(first.nodes[1].position.x);
    expect(x('response')).toBeGreaterThanOrEqual(x('save') + 380);
  });
});
