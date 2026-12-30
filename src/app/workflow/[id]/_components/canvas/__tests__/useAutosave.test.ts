import { renderHook } from '@testing-library/react';
import type { Node } from '@xyflow/react';
import { updateWorkflow } from '@/actions/workflow';
import { useAutosave } from '../useAutosave';

jest.mock('@/actions/workflow', () => ({ updateWorkflow: jest.fn(async () => {}) }));

const graph = (id: string): Node[] => [{ id, position: { x: 0, y: 0 }, data: {} }];
const saved = () => jest.mocked(updateWorkflow).mock.calls.map(([, nodes]) => (nodes as Node[])[0].id);

function setup() {
  const refs = { hydratedRef: { current: true }, skipNextRef: { current: true } };
  const edges: never[] = [];
  return renderHook(({ nodes, paused }) => useAutosave({ workflowId: 'w', nodes, edges, paused, onSaved: jest.fn(), ...refs }), { initialProps: { nodes: graph('loaded'), paused: false } });
}

describe('useAutosave', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(updateWorkflow).mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('saves once, shortly after the last change', () => {
    const { rerender } = setup();
    jest.advanceTimersByTime(5_000);
    expect(saved()).toEqual([]);
    rerender({ nodes: graph('a'), paused: false });
    jest.advanceTimersByTime(1_000);
    rerender({ nodes: graph('b'), paused: false });
    jest.advanceTimersByTime(1_199);
    expect(saved()).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(saved()).toEqual(['b']);
  });

  it('keeps a change made right before Run, and saves nothing of the run itself', () => {
    const { rerender } = setup();
    rerender({ nodes: graph('edited'), paused: false });
    jest.advanceTimersByTime(300);
    rerender({ nodes: graph('running'), paused: true });
    expect(saved()).toEqual(['edited']);
    rerender({ nodes: graph('running 2'), paused: true });
    jest.advanceTimersByTime(5_000);
    expect(saved()).toEqual(['edited']);
  });

  it('keeps a change made right before leaving the canvas', () => {
    const { rerender, unmount } = setup();
    rerender({ nodes: graph('edited'), paused: false });
    unmount();
    expect(saved()).toEqual(['edited']);
    jest.advanceTimersByTime(5_000);
    expect(saved()).toEqual(['edited']);
  });
});
