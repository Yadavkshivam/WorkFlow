import { overlayRunOnNodes } from '../run-view';

describe('overlayRunOnNodes', () => {
  const nodes = [
    { id: 'a', type: 'groqNode', data: { prompt: 'hi', output: 'old a' } },
    { id: 'b', type: 'responseNode', data: { output: 'old b' } },
  ];

  it('applies run outputs and statuses without mutating the input graph', () => {
    const result = overlayRunOnNodes(
      nodes,
      [{ id: 'a', name: 'A', type: 'groqNode', status: 'success' }],
      { a: 'new a' }
    ) as any[];

    expect(result[0].data).toEqual(expect.objectContaining({ prompt: 'hi', output: 'new a', executionStatus: 'success' }));
    // Nodes the run did not touch keep their previous output and show as idle.
    expect(result[1].data).toEqual(expect.objectContaining({ output: 'old b', executionStatus: 'idle' }));
    expect(nodes[0].data.output).toBe('old a');
  });

  it('surfaces node errors and tolerates missing run data', () => {
    const failed = overlayRunOnNodes(nodes, [{ id: 'a', name: 'A', type: 'groqNode', status: 'failed', error: 'boom' }], null) as any[];
    expect(failed[0].data).toEqual(expect.objectContaining({ executionStatus: 'failed', executionError: 'boom', output: 'old a' }));
    expect(overlayRunOnNodes(null, null, null)).toEqual([]);
  });
});
