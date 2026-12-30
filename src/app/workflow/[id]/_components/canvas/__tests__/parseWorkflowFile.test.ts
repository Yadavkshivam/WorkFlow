import { parseWorkflowFile } from '../useWorkflowTransfer';

// The module also exports a hook that saves through a server action; keep the
// database out of this pure-function test.
jest.mock('@/actions/workflow', () => ({ updateWorkflow: jest.fn() }));

const nodes = [{ id: 'n1', type: 'groqNode', position: { x: 0, y: 0 }, data: {} }];
const edges = [{ id: 'e1', source: 'n1', target: 'n2' }];

describe('parseWorkflowFile', () => {
  it('reads our export format', () => {
    expect(parseWorkflowFile({ version: 1, name: 'Flow', nodes, edges })).toEqual({ nodes, edges });
  });

  it('reads a bare { nodes, edges } object', () => {
    expect(parseWorkflowFile({ nodes, edges })).toEqual({ nodes, edges });
  });

  it('treats missing or invalid edges as none', () => {
    expect(parseWorkflowFile({ nodes })).toEqual({ nodes, edges: [] });
    expect(parseWorkflowFile({ nodes, edges: 'nope' })).toEqual({ nodes, edges: [] });
  });

  it('accepts an export whose version is invalid as long as nodes is an array', () => {
    expect(parseWorkflowFile({ version: -1, nodes, edges })).toEqual({ nodes, edges });
  });

  it('reads a [nodes, edges] tuple, defaulting missing parts to empty', () => {
    expect(parseWorkflowFile([nodes, edges])).toEqual({ nodes, edges });
    expect(parseWorkflowFile([])).toEqual({ nodes: [], edges: [] });
  });

  it.each([null, 'text', 42, {}, { nodes: 'x' }, { edges }])('rejects %p', (input) => {
    expect(() => parseWorkflowFile(input)).toThrow('Unrecognized workflow format');
  });
});
