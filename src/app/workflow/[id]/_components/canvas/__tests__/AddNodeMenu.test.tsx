import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useWorkflowStore } from '@/store/workflowStore';
import { ADD_NODE_ITEMS, AddNodeMenu } from '../AddNodeMenu';

describe('AddNodeMenu', () => {
  const realAddNode = useWorkflowStore.getState().addNode;
  const addNode = jest.fn();

  beforeEach(() => {
    addNode.mockReset();
    useWorkflowStore.setState({ addNode });
  });

  afterAll(() => useWorkflowStore.setState({ addNode: realAddNode }));

  it('lists every node type in menu order', () => {
    render(<AddNodeMenu />);

    expect(screen.getByRole('button', { name: 'Add node' })).toBeInTheDocument();
    for (const item of ADD_NODE_ITEMS) {
      expect(screen.getByRole('button', { name: item.label })).toBeInTheDocument();
    }
  });

  it.each(ADD_NODE_ITEMS.map((item) => [item.label, item.type, item.position] as const))(
    'clicking "%s" adds a %s node at its default position',
    async (label, type, position) => {
      render(<AddNodeMenu />);

      await userEvent.click(screen.getByRole('button', { name: label }));

      expect(addNode).toHaveBeenCalledTimes(1);
      expect(addNode).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String), type, position }));
    }
  );

  it('creates default data for structured nodes', async () => {
    render(<AddNodeMenu />);

    await userEvent.click(screen.getByRole('button', { name: 'HTTP Request' }));
    expect(addNode.mock.calls[0][0].data).toEqual({ method: 'GET', url: '', headers: '', body: '' });

    await userEvent.click(screen.getByRole('button', { name: 'AI Structured Output' }));
    expect(addNode.mock.calls[1][0].data).toEqual({
      instruction: '',
      fields: [{ id: expect.any(String), name: 'summary', type: 'text', description: '' }],
    });
  });

  it('gives each added node a fresh id and fresh data', async () => {
    render(<AddNodeMenu />);

    await userEvent.click(screen.getByRole('button', { name: 'Condition' }));
    await userEvent.click(screen.getByRole('button', { name: 'Condition' }));

    const [first, second] = addNode.mock.calls.map(([n]) => n);
    expect(first.id).not.toBe(second.id);
    expect(first.data).not.toBe(second.data);
  });

  it('adds the node to the real store', async () => {
    useWorkflowStore.setState({ addNode: realAddNode });
    const before = useWorkflowStore.getState().nodes.length;
    render(<AddNodeMenu />);

    await userEvent.click(screen.getByRole('button', { name: 'Template' }));

    const nodes = useWorkflowStore.getState().nodes;
    expect(nodes).toHaveLength(before + 1);
    expect(nodes[nodes.length - 1]).toMatchObject({ type: 'templateNode', data: { template: '' } });
  });
});
