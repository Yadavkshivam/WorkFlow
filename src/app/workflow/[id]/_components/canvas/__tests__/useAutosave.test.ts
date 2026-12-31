import { act, renderHook } from '@testing-library/react';
import type { Node } from '@xyflow/react';
import { useAutosave } from '../useAutosave';

const refresh = jest.fn();
const mockRouter = { refresh };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));

// A stand-in for the server: holds one workflow, like saveGraph does.
type Sent = { nodes: Node[]; revision: string; replaces?: string[] };
const server = { online: true, status: 0, revision: 'r0', saves: [] as string[], requests: [] as (Sent & { keepalive?: boolean })[], answers: true };
const flush = () => act(() => jest.advanceTimersByTimeAsync(0));
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

const graph = (text: string, data: object = {}): Node[] => [{ id: 'a', position: { x: 0, y: 0 }, data: { text, ...data } }];
const EDGES: never[] = [];

function setup(first = 'loaded', extra: { restore?: jest.Mock } = {}) {
  const restore = extra.restore ?? jest.fn();
  const view = renderHook(({ nodes }) => useAutosave({ workflowId: 'w', revision: server.revision, nodes, edges: EDGES, ready: true, restore, onSaved: jest.fn() }), { initialProps: { nodes: graph(first) } });
  return { ...view, restore, edit: (text: string, data?: object) => view.rerender({ nodes: graph(text, data) }), state: () => view.result.current.status.state, close: view.unmount };
}
const leaving = () => {
  const event = new Event('beforeunload', { cancelable: true });
  act(() => void window.dispatchEvent(event));
  return event.defaultPrevented ? 'asks' : 'goes';
};

beforeEach(() => {
  jest.useFakeTimers();
  sessionStorage.clear();
  refresh.mockClear();
  Object.assign(server, { online: true, status: 0, revision: 'r0', saves: [], requests: [], answers: true });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => server.online });
  global.fetch = jest.fn(async (_url: string, init: RequestInit) => {
    if (!server.online) throw new TypeError('Failed to fetch');
    const body = JSON.parse(String(init.body)) as Sent;
    server.requests.push({ ...body, keepalive: init.keepalive });
    // What stands before the server answers in its own words, not in JSON.
    if (server.status === 413) return { ok: false, status: 413, json: async () => JSON.parse('Request Entity Too Large') };
    if (server.status) return { ok: false, status: server.status, json: async () => ({ error: `Status ${server.status}` }) };
    if (body.replaces && !body.replaces.includes(server.revision)) return { ok: false, status: 409, json: async () => ({ error: 'changed' }) };
    server.revision = body.revision;
    server.saves.push(String(body.nodes[0].data.text));
    if (!server.answers) throw new TypeError('Failed to fetch');
    return { ok: true, status: 200, json: async () => ({ revision: body.revision }) };
  }) as never;
});
afterEach(() => jest.useRealTimers());

describe('useAutosave', () => {
  it('saves once, shortly after the last change', async () => {
    const { edit, state, close } = setup();
    await wait(5_000);
    expect(server.saves).toEqual([]);
    edit('a');
    expect(state()).toBe('unsaved');
    await wait(1_000);
    edit('b');
    await wait(1_199);
    expect(server.saves).toEqual([]);
    await wait(1);
    expect(server.saves).toEqual(['b']);
    expect(state()).toBe('saved');
    edit('c');
    await wait(1_200);
    expect(server.saves).toEqual(['b', 'c']);
    // The page, with every picture in it, is loaded again once: when leaving (R-10).
    expect(refresh).not.toHaveBeenCalled();
    close();
    await wait(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps a change made right before Run, and saves nothing of the run itself', async () => {
    const { edit } = setup();
    edit('edited');
    await wait(300);
    edit('edited', { executionStatus: 'running' });
    await wait(1_200);
    expect(server.saves).toEqual(['edited']);
    expect(server.requests[0].nodes[0].data).toEqual({ text: 'edited' }); // not that it was running
    edit('edited', { executionStatus: 'success', output: 'x', result: 'x' });
    await wait(5_000);
    expect(server.saves).toEqual(['edited']);
    edit('edited again', { executionStatus: 'success', output: 'a picture', result: 'a picture' });
    await wait(1_200);
    expect(server.requests[1].nodes[0].data).toEqual({ text: 'edited again' }); // results stay with the run
  });

  it('keeps a change made right before leaving the canvas', async () => {
    const { edit, unmount } = setup();
    edit('edited');
    unmount();
    await flush();
    expect(server.saves).toEqual(['edited']);
    await wait(5_000);
    expect(server.saves).toEqual(['edited']);
    expect(refresh).toHaveBeenCalledTimes(1); // the pages opened before it show the new version
    expect(sessionStorage).toHaveLength(0);
  });

  it('has nothing to save after selecting a step or changing something back', async () => {
    const { edit, rerender, state } = setup();
    rerender({ nodes: [{ ...graph('loaded')[0], selected: true, measured: { width: 1, height: 1 } }] });
    expect(state()).toBe('saved');
    edit('x');
    edit('loaded');
    expect([state(), leaving()]).toEqual(['saved', 'goes']);
    await wait(5_000);
    expect(server.requests).toEqual([]);
  });

  describe('without a connection (BUG-19)', () => {
    it('says so, tries again by itself, and at once when it is back', async () => {
      const { edit, state, result } = setup();
      server.online = false;
      edit('offline words');
      await wait(1_200);
      expect(result.current.status).toEqual({ state: 'failed', error: expect.stringContaining('no connection') });
      expect(leaving()).toBe('asks');
      await wait(20_000);
      expect(state()).toBe('failed');
      server.online = true;
      act(() => void window.dispatchEvent(new Event('online')));
      await flush();
      expect(server.saves).toEqual(['offline words']);
      expect(state()).toBe('saved');
    });

    it('does the same while the session has ended or the server has a problem', async () => {
      const { edit, result } = setup();
      server.status = 401;
      edit('a');
      await wait(1_200);
      expect(result.current.status).toEqual({ state: 'failed', error: expect.stringContaining('signed out') });
      server.status = 500;
      await wait(3_000);
      expect(result.current.status.state).toBe('failed');
      server.status = 0;
      await wait(30_000);
      expect(server.saves).toEqual(['a']);
    });

    it('does not take its own save for somebody else’s when only the answer was lost', async () => {
      const { edit, state } = setup();
      server.answers = false;
      edit('one');
      await wait(1_200);
      expect([server.saves, state()]).toEqual([['one'], 'failed']);
      server.answers = true;
      edit('two');
      await wait(1_200);
      expect([server.saves, state()]).toEqual([['one', 'two'], 'saved']);
    });

    it('does not repeat what was too big, for the browser or on the way, until something changed (R-2)', async () => {
      const { edit, result } = setup();
      server.status = 413;
      edit('too large');
      await wait(60_000);
      expect(server.requests).toHaveLength(1);
      expect(result.current.status).toEqual({ state: 'refused', error: expect.stringContaining('too big to send') });
      server.status = 0;
      edit('x'.repeat(4_400_000)); // not even sent
      await wait(60_000);
      expect(server.requests).toHaveLength(1);
      expect(result.current.status).toEqual({ state: 'refused', error: expect.stringContaining('too big to send') });
      edit('smaller');
      await wait(1_200);
      expect(server.saves).toEqual(['smaller']);
    });
  });

  describe('changed somewhere else (BUG-11)', () => {
    it('stops, says so, and overwrites only when told to', async () => {
      const { edit, state, result } = setup();
      server.revision = 'somebody';
      edit('mine');
      await wait(1_200);
      expect(state()).toBe('conflict');
      edit('mine, more');
      await wait(60_000);
      expect([server.saves, server.requests.length, state(), leaving()]).toEqual([[], 1, 'conflict', 'asks']);
      await act(async () => expect(await result.current.save()).toBe(false));
      await act(async () => result.current.keepMine());
      expect([server.saves, state()]).toEqual([['mine, more'], 'saved']);
      edit('goes on');
      await wait(1_200);
      expect(server.saves).toEqual(['mine, more', 'goes on']);
    });
  });

  describe('when the page goes away right after a change (BUG-12)', () => {
    it('sends it in a way that outlives the page, once', async () => {
      const { edit } = setup();
      edit('last words');
      expect(leaving()).toBe('goes');
      act(() => void window.dispatchEvent(new Event('pagehide')));
      await flush();
      expect(server.saves).toEqual(['last words']);
      expect(server.requests).toEqual([expect.objectContaining({ keepalive: true, replaces: ['r0'] })]);
      await wait(10_000);
      expect(server.requests).toHaveLength(1);
    });

    it('asks first when it is too much to send while closing', async () => {
      const { edit } = setup();
      edit('x'.repeat(70_000));
      expect(leaving()).toBe('asks');
      expect(leaving()).toBe('asks');
    });

    it('brings it back when the page was read before the save arrived', async () => {
      const first = setup();
      first.edit('last words');
      server.online = false; // the request is still on its way
      leaving();
      jest.clearAllTimers();
      server.online = true;

      const second = setup();
      expect(second.restore).toHaveBeenCalledWith(expect.objectContaining({ nodes: graph('last words') }));
      second.edit('last words');
      await wait(1_200);
      expect(server.saves).toEqual(['last words']);
      expect(second.state()).toBe('saved');
    });

    it('does not bring back what arrived, or what is older than somebody else’s change', async () => {
      const first = setup();
      first.edit('last words');
      server.answers = false; // the page is gone before the answer
      leaving();
      await flush();
      expect(server.saves).toEqual(['last words']);
      expect(sessionStorage).toHaveLength(1);
      expect(setup('last words').restore).not.toHaveBeenCalled();
      expect(sessionStorage).toHaveLength(0);

      sessionStorage.setItem('nextflow:unsaved:w', JSON.stringify({ nodes: [], edges: [], revision: 'x', replaces: ['old'] }));
      expect(setup('newer').restore).not.toHaveBeenCalled();
    });
  });
});
