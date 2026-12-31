import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import type { Node } from '@xyflow/react';
import { useWorkflowStore } from '@/store/workflowStore';
import CanvasWrapper from '../Canvas';

const mockRouter = { refresh: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('@/actions/assistant', () => ({}));
jest.mock('@/actions/workflow', () => ({}));
jest.mock('@/actions/apps', () => ({}));

// The drawing area measures things, which jsdom can't: this shows the steps only.
const mockFlow = jest.fn();
jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    ReactFlow: (props: { nodes: Node[]; nodeTypes: Record<string, ComponentType<object>>; children: React.ReactNode }) => {
      mockFlow(props);
      return (
        <div>
          {props.nodes.map((node) => {
            const Step = props.nodeTypes[node.type!];
            return <actual.ReactFlowProvider key={node.id}><Step {...node} /></actual.ReactFlowProvider>;
          })}
          {props.children}
        </div>
      );
    },
    Handle: () => null, MiniMap: () => null, Controls: () => null, Background: () => null,
    Panel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});

const nodes: Node[] = [
  { id: 'calc', type: 'calculateNode', position: { x: 0, y: 0 }, data: { calculations: [{ id: 'c', name: 'total', formula: '1 + 1' }] } },
  { id: 'http', type: 'httpNode', position: { x: 900, y: 0 }, data: { url: 'https://api.example.com' } },
];
const show = (canEdit: boolean) => render(<CanvasWrapper workflowId="w" initialNodes={nodes} initialEdges={[]} revision="r" canEdit={canEdit} />);

beforeEach(() => {
  mockFlow.mockClear();
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })) as never;
});

it('is drawn once the steps are there, so that all of them are in view (BUG-13)', () => {
  useWorkflowStore.getState().resetToInitial(); // what the canvas before it left
  show(true);
  expect(mockFlow.mock.calls[0][0].nodes).toEqual(nodes);
  expect(mockFlow.mock.calls[0][0]).toEqual(expect.objectContaining({ fitView: true, minZoom: 0.1, fitViewOptions: expect.objectContaining({ maxZoom: 1 }) }));
});

describe('for a Viewer (BUG-17)', () => {
  it('shows the workflow and says that their role can’t change it', async () => {
    jest.useFakeTimers();
    show(false);
    expect(screen.getByRole('note')).toHaveTextContent('Your role can’t change or run it'.replace('’', "'"));
    expect(screen.getByLabelText('Formula')).toBeDisabled();
    expect(screen.getByPlaceholderText(/api.example.com/)).toBeDisabled();
    for (const button of screen.queryAllByRole('button')) expect(button).toBeDisabled(); // inside steps
    for (const name of ['Run', 'Publish', 'AI Assistant', 'Save layout', 'Import JSON', 'Add node']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(mockFlow.mock.lastCall![0]).toEqual(expect.objectContaining({ nodesDraggable: false, nodesConnectable: false }));

    act(() => useWorkflowStore.setState({ nodes: nodes.map((node) => ({ ...node, selected: true })) }));
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(useWorkflowStore.getState().nodes).toHaveLength(2);
    await act(() => jest.advanceTimersByTimeAsync(5_000));
    expect(fetch).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  it('is the full editor for everyone else', () => {
    show(true);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Formula')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled();
  });
});
