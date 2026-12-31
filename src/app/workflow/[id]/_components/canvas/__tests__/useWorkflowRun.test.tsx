import { act, render, renderHook, screen } from '@testing-library/react';
import type { Node } from '@xyflow/react';
import { useWorkflowStore } from '@/store/workflowStore';
import { HistoryPanel } from '../../HistoryPanel';
import { useWorkflowRun } from '../useWorkflowRun';

const refresh = jest.fn();
const mockRouter = { refresh };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));

const node = (text: string, data: object = {}): Node => ({ id: 'a', type: 'templateNode', position: { x: 0, y: 0 }, data: { template: text, ...data } });
const server = { online: true, status: 'running', nodes: [] as Node[], polls: 0 };
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
const shown = () => useWorkflowStore.getState().nodes[0].data;

beforeEach(() => {
  jest.useFakeTimers();
  refresh.mockClear();
  Object.assign(server, { online: true, status: 'running', nodes: [node('as it ran', { executionStatus: 'running' })], polls: 0 });
  useWorkflowStore.getState().initializeWorkflow([node('as it ran')], []);
  global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') server.polls += 1;
    if (!server.online) throw new TypeError('Failed to fetch');
    const body = init?.method === 'POST' ? { success: true, runId: 'r' } : { success: true, run: { status: server.status }, workflow: { nodes: server.nodes } };
    return { ok: true, status: 200, json: async () => body };
  }) as never;
});
afterEach(() => jest.useRealTimers());

const finish = () => Object.assign(server, { status: 'success', nodes: [node('as it ran', { executionStatus: 'success', output: 'result' })] });

describe('a run on the canvas (BUG-20)', () => {
  it('is waited for although requests are lost, and keeps what was changed meanwhile', async () => {
    const { result } = renderHook(() => useWorkflowRun({ workflowId: 'w', ready: true }));
    await act(async () => result.current.runWorkflow('full', []));
    await wait(1_200);
    expect(result.current.isExecuting).toBe(true);
    expect(shown().executionStatus).toBe('running');

    server.online = false;
    await wait(8_000);
    expect(result.current.isExecuting).toBe(true);
    expect(result.current.notice).toContain('The run goes on');
    act(() => useWorkflowStore.getState().updateNodeData('a', { template: 'changed while it ran' }));

    server.online = true;
    finish();
    await wait(15_000);
    expect(result.current).toEqual(expect.objectContaining({ isExecuting: false, notice: null }));
    expect(shown()).toEqual({ template: 'changed while it ran', executionStatus: 'success', executionError: undefined, output: 'result', result: undefined });
    expect(refresh).toHaveBeenCalledTimes(2); // started, ended
  });

  it('sends the workflow without results, and leaves those of steps it does not touch', async () => {
    useWorkflowStore.getState().initializeWorkflow([node('as it ran', { output: 'old', result: 'old', executionStatus: 'success' }), { ...node('other', { output: 'stays' }), id: 'b' }], []);
    server.nodes = [node('', { executionStatus: 'running' }), { ...node('', { executionStatus: 'idle' }), id: 'b' }];
    const { result } = renderHook(() => useWorkflowRun({ workflowId: 'w', ready: true }));
    await act(async () => result.current.runWorkflow('single', ['a']));
    const sent = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]!.body));
    expect(sent.nodes.map((item: Node) => item.data)).toEqual([{ template: 'as it ran' }, { template: 'other' }]);
    await wait(1_200);
    expect(useWorkflowStore.getState().nodes[1].data.output).toBe('stays');
  });

  it('is picked up again after the page was reloaded', async () => {
    const { result } = renderHook(() => useWorkflowRun({ workflowId: 'w', ready: true, activeRun: 'r' }));
    expect(result.current.isExecuting).toBe(true);
    finish();
    await wait(1_200);
    expect(result.current.isExecuting).toBe(false);
    expect(shown().output).toBe('result');
  });

  it('says when it could not be started', async () => {
    const { result } = renderHook(() => useWorkflowRun({ workflowId: 'w', ready: true }));
    server.online = false;
    await act(async () => result.current.runWorkflow('full', []));
    expect(result.current).toEqual(expect.objectContaining({ isExecuting: false, notice: expect.stringMatching(/could not be started.*no connection/) }));
    expect(shown().executionStatus).toBe('idle');
  });

  it('started elsewhere ends in the history too', async () => {
    const runs = [{ id: 'other', startedAt: new Date(), status: 'running', duration: null, scope: 'full', nodeDetails: [] }];
    const { unmount } = render(<HistoryPanel runs={runs} />);
    expect(screen.getByText('running')).toBeInTheDocument();
    server.online = false;
    await wait(20_000);
    server.online = true;
    finish();
    await wait(20_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    const polls = server.polls;
    unmount();
    await wait(20_000);
    expect(server.polls).toBe(polls);
  });
});
