/**
 * @jest-environment node
 */
jest.mock('server-only', () => ({}));
jest.mock('@/lib/db', () => ({ db: {} }));
const mockGenerate = jest.fn();
jest.mock('@/integrations/ai/structured-ai', () => ({ getStructuredAI: () => ({ name: 'test', generate: mockGenerate }) }));

import type { Edge, Node } from '@xyflow/react';
import { runGraph } from '@/lib/execution/engine';
import { checkWorkflowForPublish } from '@/modules/apps/graph';
import { buildWorkflowTransferPayload, normalizeWorkflowGraph } from '@/lib/workflow-normalize';
import { parseWorkflowFile } from '@/app/workflow/[id]/_components/canvas/useWorkflowTransfer';

jest.mock('@/actions/workflow', () => ({ updateWorkflow: jest.fn() }));

const PHOTO = 'data:image/png;base64,iVBORw0KGgo=';
const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string, targetHandle = 'Input'): Edge => ({ id: `${source}.${sourceHandle}-${target}`, source, sourceHandle, target, targetHandle });
const list = (name: string) => ({ fields: [{ id: 'f1', name, type: 'list' }] });

/** photo → numbers → total → result, with a condition on the total. */
function profit(formula = 'sum(numbers_read)', field = 'photo') {
  const nodes = [
    node('form', 'requestInputs', { fields: [{ id: 'p', name: field, type: 'image', value: PHOTO }, { id: 'r', name: 'rent', type: 'number', value: 5 }] }),
    node('read', 'extractNode', list('numbers_read')),
    node('calc', 'calculateNode', { calculations: [{ id: 'c1', name: 'total', formula, description: '' }] }),
    node('check', 'conditionNode', { left: '{{Input.total}}', operator: 'less_than', right: '0' }),
    node('loss', 'templateNode', { template: 'Loss of {{Input.total}}' }),
    node('gain', 'templateNode', { template: 'Profit of {{Input.total}}' }),
    node('out', 'responseNode'),
  ];
  const edges = [
    edge('form', field, 'read', 'File'), edge('read', 'Result', 'calc'), edge('calc', 'Result', 'check'),
    edge('check', 'True', 'loss'), edge('check', 'False', 'gain'), edge('loss', 'Text', 'out', 'result'), edge('gain', 'Text', 'out', 'result'),
  ];
  return { nodes, edges };
}
const outputs = (result: Awaited<ReturnType<typeof runGraph>>) => result.state.outputs;

beforeEach(() => mockGenerate.mockReset().mockResolvedValue({ values: { numbers_read: ['+40', '-60'] }, tokens: { inputTokens: 0, outputTokens: 0 } }));

describe('Calculate step', () => {
  it('turns the numbers of a photo into -20, shows both, and a condition can use the total', async () => {
    const { nodes, edges } = profit();
    expect(checkWorkflowForPublish(nodes, edges).errors).toEqual([]);
    const result = await runGraph(nodes, edges);
    expect(result.status).toBe('success');
    expect(outputs(result).calc.Result).toEqual({ numbers_read: ['+40', '-60'], total: -20 });
    expect(outputs(result).calc.total).toBe(-20);
    expect(outputs(result).out.result).toBe('Loss of -20');
    expect(mockGenerate.mock.calls[0][0].attachments).toHaveLength(1);
  });

  it('hands a single result on by its own name, also 0 and no', async () => {
    const nodes = [
      node('form', 'requestInputs', { fields: [{ name: 'a', value: '+5' }] }),
      node('calc', 'calculateNode', { calculations: [{ name: 'nothing', formula: 'a - 5' }, { name: 'more', formula: 'nothing > 1' }] }),
      node('again', 'calculateNode', { calculations: [{ name: 'next', formula: 'nothing + 1' }] }),
      node('out', 'responseNode'),
    ];
    const edges = [edge('form', 'a', 'calc'), edge('calc', 'nothing', 'again'), edge('calc', 'more', 'out', 'result')];
    expect(checkWorkflowForPublish(nodes, edges).errors).toEqual([]);
    const result = await runGraph(nodes, edges);
    expect(outputs(result).calc.Result).toEqual({ a: '+5', nothing: 0, more: false });
    expect(outputs(result).again.Result).toEqual({ nothing: 0, next: 1 });
    expect(outputs(result).out.result).toBe(false);
  });

  it('works on form fields alone, without any connection', async () => {
    const nodes = [node('form', 'requestInputs', { fields: [{ name: 'price', value: '₹1,000' }, { name: 'gst', value: '18%' }] }), node('calc', 'calculateNode', { calculations: [{ name: 'to_pay', formula: 'inputs.price * (1 + inputs.gst)' }] }), node('out', 'responseNode')];
    const result = await runGraph(nodes, [edge('calc', 'Result', 'out', 'result')]);
    expect(outputs(result).out.result).toEqual({ to_pay: 1180 });
  });

  it('fails with a message that names the value, and goes on from there after a retry', async () => {
    mockGenerate.mockResolvedValueOnce({ values: { numbers_read: ['+40', 'sixty'] }, tokens: {} });
    const { nodes, edges } = profit();
    const failed = await runGraph(nodes, edges);
    expect(failed).toEqual(expect.objectContaining({ status: 'failed', failedNodeId: 'calc', error: '“total”: “sixty” in “numbers_read” is not clearly one number.' }));

    // The saved state goes through JSON, as it does in the database.
    const state = JSON.parse(JSON.stringify(failed.state));
    state.outputs.read = { ...state.outputs.read, Result: { numbers_read: ['+40', '-60'] } };
    const retried = await runGraph(nodes, edges, { initial: state });
    expect(outputs(retried).out.result).toBe('Loss of -20');
    expect(mockGenerate).toHaveBeenCalledTimes(1);
  });

  it('uses the values a person corrected in a review', async () => {
    const { nodes, edges } = profit();
    nodes.push(node('review', 'humanReviewNode', { title: 'Check' }));
    const reviewed = [...edges.filter((item) => item.target !== 'calc'), edge('read', 'Result', 'review'), edge('review', 'Approved', 'calc')];
    expect(checkWorkflowForPublish(nodes, reviewed).errors).toEqual([]);
    const waiting = await runGraph(nodes, reviewed);
    expect(waiting.status).toBe('waiting');
    const done = await runGraph(nodes, reviewed, { initial: JSON.parse(JSON.stringify(waiting.state)), runtime: { decisions: { review: { approved: true, value: { numbers_read: ['+40', '-65'] } } } } });
    expect(outputs(done).out.result).toBe('Loss of -25');
  });

  it('cannot be made to take a branch by a field called __branch', async () => {
    const answer = { price: '5', __branch: 'False' }; // for example from another service
    const nodes = [node('call', 'httpNode'), node('calc', 'calculateNode', { calculations: [{ name: 'total', formula: 'price * 2' }] }), node('out', 'responseNode')];
    const result = await runGraph(nodes, [edge('call', 'Response', 'calc'), edge('calc', 'Result', 'out', 'result')], { initial: { outputs: { call: { output: answer, Response: answer } }, skipped: [] } });
    expect(outputs(result).calc).not.toHaveProperty('__branch');
    expect(outputs(result).out.result).toEqual({ ...answer, total: 10 });
  });

  it('survives export and import', () => {
    const { nodes, edges } = profit();
    const file = JSON.parse(JSON.stringify(buildWorkflowTransferPayload('Profit', nodes, edges)));
    const back = parseWorkflowFile(file);
    expect(back.nodes.find((item) => item.id === 'calc')?.data).toEqual(nodes[2].data);
    expect(checkWorkflowForPublish(back.nodes, back.edges).errors).toEqual([]);
  });
});

describe('publishing', () => {
  it.each([
    ['sum(numbers)', 'Add it up: “total”: there is nothing called “numbers” here. You can use: numbers_read, inputs.photo, inputs.rent.'],
    ['sum(numbers_read) - inputs.wage', 'Add it up: “total”: the form has no field “wage”.'],
    ['sum(numbers_read', 'Add it up: “total”: A closing bracket “)” is missing.'],
    ['', 'Add it up: “total”: The formula is empty.'],
  ])('stops on %p', (formula, message) => {
    const { nodes, edges } = profit(formula);
    nodes[2].data.label = 'Add it up';
    expect(checkWorkflowForPublish(nodes, edges).errors).toEqual([message]);
  });

  it('only checks names it can be sure of', () => {
    const nodes = [node('form', 'requestInputs', { fields: [] }), node('call', 'httpNode', { url: 'https://example.com' }), node('calc', 'calculateNode', { calculations: [{ name: 'total', formula: 'price * 2' }] }), node('out', 'responseNode')];
    expect(checkWorkflowForPublish(nodes, [edge('call', 'Response', 'calc'), edge('calc', 'Result', 'out', 'result')]).errors).toEqual([]);
    expect(checkWorkflowForPublish(nodes, [edge('calc', 'Result', 'out', 'result')]).errors[0]).toContain('nothing called “price” here. Connect a step or a form field first.');
  });
});

describe('fields called like an old handle', () => {
  it.each(['image', 'prompt', 'output', 'result'])('a form field called %p keeps its value', async (name) => {
    const { nodes, edges } = profit('sum(numbers_read)', name);
    const normal = normalizeWorkflowGraph(nodes, edges);
    const result = await runGraph(normal.nodes, normal.edges);
    expect(result.error).toBeUndefined();
    expect(mockGenerate.mock.calls[0][0].attachments).toHaveLength(1);
  });

  it('an output field called "image" goes out on its own handle', async () => {
    mockGenerate.mockResolvedValue({ values: { image: 'a cat', other: 'x' }, tokens: {} });
    const nodes = [node('in', 'templateNode', { template: 'x' }), node('read', 'aiStructuredNode', { fields: [{ name: 'image', type: 'text' }, { name: 'other', type: 'text' }] }), node('out', 'responseNode')];
    const normal = normalizeWorkflowGraph(nodes, [edge('in', 'Text', 'read'), edge('read', 'image', 'out', 'result')]);
    expect(outputs(await runGraph(normal.nodes, normal.edges)).out.result).toBe('a cat');
  });
});
