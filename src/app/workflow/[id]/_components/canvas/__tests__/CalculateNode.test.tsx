import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlowProvider, type Node } from '@xyflow/react';
import { useWorkflowStore } from '@/store/workflowStore';
import { CalculateNode } from '../../nodes/CalculateNode';
import { ADD_NODE_ITEMS } from '../AddNodeMenu';

const form: Node = { id: 'form', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [{ id: 'a', name: 'amount', type: 'number' }] } };

// The node as the canvas shows it: always with the data in the store.
function Shown() {
  const data = useWorkflowStore((state) => state.nodes.find((node) => node.id === 'calc')!.data);
  return <CalculateNode id="calc" data={data} />;
}

function setup(data: Record<string, unknown>) {
  useWorkflowStore.getState().initializeWorkflow([form, { id: 'calc', type: 'calculateNode', position: { x: 0, y: 0 }, data }], [{ id: 'e', source: 'form', sourceHandle: 'amount', target: 'calc', targetHandle: 'Input' }]);
  render(<ReactFlowProvider><Shown /></ReactFlowProvider>);
}
const saved = () => (useWorkflowStore.getState().nodes[1].data as { calculations: Record<string, unknown>[] }).calculations;
const handles = () => [...document.querySelectorAll('.react-flow__handle.source')].map((item) => item.getAttribute('data-handleid'));

describe('CalculateNode', () => {
  it('starts from the menu without complaints and is filled in on the canvas', async () => {
    const user = userEvent.setup();
    setup(ADD_NODE_ITEMS.find((item) => item.type === 'calculateNode')!.data());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(handles()).toEqual(['Result', 'total']);

    await user.type(screen.getByLabelText('Formula'), 'amont * 2');
    expect(screen.getByRole('status')).toHaveTextContent('there is nothing called “amont” here. You can use: amount, inputs.amount.');
    await user.clear(screen.getByLabelText('Formula'));
    await user.type(screen.getByLabelText('Formula'), 'amount * 2');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add calculation' }));
    const [, second] = screen.getAllByLabelText('Name');
    await user.clear(second);
    await user.type(second, 'half it');
    await user.type(screen.getAllByLabelText('Formula')[1], 'total / 4');
    expect(handles()).toEqual(['Result', 'total', 'half_it']);
    expect(saved()).toEqual([expect.objectContaining({ name: 'total', formula: 'amount * 2' }), expect.objectContaining({ name: 'half_it', formula: 'total / 4' })]);

    await user.click(screen.getAllByRole('button', { name: 'Remove calculation' })[0]);
    expect(handles()).toEqual(['Result', 'half_it']);
    expect(screen.getByRole('status')).toHaveTextContent('nothing called “total”');
  });

  it('shows the result, also when it is zero, and data from an import without ids', () => {
    setup({ calculations: [{ name: 'a', formula: '1' }, { name: 'b', formula: '2' }], output: 0, executionStatus: 'success' });
    expect(screen.getAllByLabelText('Name')).toHaveLength(2);
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  it('can be connected by hand to and from every other step', () => {
    const others = ADD_NODE_ITEMS.filter((item) => item.type !== 'cropImageNode' && item.type !== 'groqNode');
    for (const { type, data } of others) {
      useWorkflowStore.getState().initializeWorkflow([form, { id: 'other', type, position: { x: 0, y: 0 }, data: data() }, { id: 'calc', type: 'calculateNode', position: { x: 0, y: 0 }, data: {} }], []);
      const { onConnect } = useWorkflowStore.getState();
      onConnect({ source: 'form', sourceHandle: 'amount', target: 'other', targetHandle: 'Input' });
      onConnect({ source: 'other', sourceHandle: 'Result', target: 'calc', targetHandle: 'Input' });
      onConnect({ source: 'calc', sourceHandle: 'Result', target: 'other', targetHandle: 'Input' }); // a circle
      expect(useWorkflowStore.getState().edges.map((edge) => `${edge.source}-${edge.target}`)).toEqual(['form-other', 'other-calc']);
    }
  });
});
