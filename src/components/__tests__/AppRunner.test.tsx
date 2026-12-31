import { act, render, screen, within } from '@testing-library/react';
import { AppRunner } from '@/components/apps/AppRunner';
import type { AppRunDetail, AppRunSummary } from '@/modules/apps/service';

jest.mock('@/actions/apps', () => ({}));

// A stand-in for the server and the connection to it.
const server = { online: true, runs: [] as AppRunDetail[] };
const run = (id: string, extra: Partial<AppRunDetail> = {}): AppRunDetail => ({
  id, status: 'running', startedAt: '2026-12-31T10:00:00.000Z', completedAt: null, duration: null, version: 1, inputs: {}, result: null, error: null, source: 'app', reviews: [], steps: [], ...extra,
});
const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const requests: string[] = [];

const app = { id: 'app1', name: 'Rewriter', description: null, icon: 'sparkles', layout: 'form_result', version: 1, workflowId: 'w' };
const show = () => render(<AppRunner app={app} fields={[]} initialRuns={server.runs as unknown as AppRunSummary[]} canRun canEdit />);
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
const press = async (name: string | RegExp) => {
  await act(async () => screen.getByRole('button', { name }).click());
  await wait(0);
};
const history = () => within(screen.getByText('Run history').parentElement!);

beforeEach(() => {
  jest.useFakeTimers();
  Object.assign(server, { online: true, runs: [] });
  requests.length = 0;
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? 'GET'} ${url}`);
    if (!server.online) throw new TypeError('Failed to fetch');
    if (init?.method === 'POST' && url === '/api/apps/app1/runs') {
      server.runs = [run('r1'), ...server.runs];
      return json({ runId: 'r1' });
    }
    if (url === '/api/apps/app1/runs') return json({ runs: server.runs });
    if (url.endsWith('/retry')) {
      server.runs[0] = run('r1');
      return json({ runId: 'r1' });
    }
    if (url.startsWith('/api/apps/reviews/')) {
      server.runs[0] = run('r1');
      return json({});
    }
    return json({ run: server.runs.find((item) => url.endsWith(item.id)) });
  }) as never;
});
afterEach(() => jest.useRealTimers());

describe('AppRunner', () => {
  it('shows the result although the connection was lost for a while (BUG-2)', async () => {
    show();
    await press('Run');
    await wait(1_500);
    server.online = false;
    await wait(30_000);
    expect(screen.getByText(/There is no connection.*The run goes on/)).toBeInTheDocument();
    server.runs[0] = run('r1', { status: 'success', result: 'Well done' });
    server.online = true;
    await act(async () => window.dispatchEvent(new Event('online')));
    await wait(0);
    expect(screen.getByText('Well done')).toBeInTheDocument();
    expect(screen.queryByText(/There is no connection/)).not.toBeInTheDocument();
    expect(history().getByText('Done')).toBeInTheDocument();
    const before = requests.length;
    await wait(60_000);
    expect(requests).toHaveLength(before); // nothing left to ask about
  });

  it('notices that runs ended which were going when the page opened (BUG-3)', async () => {
    server.runs = [run('old'), run('older', { status: 'success' })];
    show();
    expect(history().getByText('Running')).toBeInTheDocument();
    server.online = false;
    await wait(10_000);
    server.online = true;
    server.runs = [run('old', { status: 'success' }), run('older', { status: 'success' })];
    await wait(15_000);
    expect(history().queryByText('Running')).not.toBeInTheDocument();
    expect(history().getAllByText('Done')).toHaveLength(2);
  });

  it('says that Retry got no answer, and can be pressed again (BUG-4)', async () => {
    server.runs = [run('r1', { status: 'failed', error: 'The AI is busy.' })];
    show();
    await act(async () => history().getByRole('button').click());
    server.online = false;
    await press('Retry from the failed step');
    expect(screen.getByRole('alert')).toHaveTextContent('There is no connection');
    expect(screen.getByRole('button', { name: 'Retry from the failed step' })).toBeEnabled();
    server.online = true;
    await press('Retry from the failed step');
    server.runs[0] = run('r1', { status: 'success', result: 'Second time lucky' });
    await wait(1_300);
    expect(screen.getByText('Second time lucky')).toBeInTheDocument();
  });

  it('says that a decision was not saved, and takes it when online again (BUG-15)', async () => {
    server.runs = [run('r1', { status: 'waiting', reviews: [{ id: 'v1', title: 'Check it', instructions: null, value: 'text' }] })];
    show();
    await act(async () => history().getByRole('button').click());
    server.online = false;
    await press('Approve');
    expect(screen.getByRole('alert')).toHaveTextContent('Your decision was not saved. There is no connection.');
    server.online = true;
    await press('Approve');
    server.runs[0] = run('r1', { status: 'success', result: 'Approved text' });
    await wait(1_300);
    expect(screen.getByText('Approved text')).toBeInTheDocument();
  });
});
