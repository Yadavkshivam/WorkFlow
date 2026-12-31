import { attempt, NO_CONNECTION, pollUntilDone, requestJson, SIGNED_OUT, type Answer } from '@/lib/requests';

const answer = (status: number, body?: unknown) => ({ ok: status < 400, status, json: async () => (body === undefined ? Promise.reject(new Error('not JSON')) : body) });
const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as never;
});

describe('requestJson', () => {
  it('never throws, and says what happened', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { a: 1 }));
    expect(await requestJson('/x')).toEqual({ ok: true, data: { a: 1 } });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await requestJson('/x')).toEqual({ ok: false, error: NO_CONNECTION, status: 0 });
    fetchMock.mockResolvedValueOnce(answer(422, { error: 'Too long.', fieldErrors: { a: 'x' } }));
    expect(await requestJson('/x')).toEqual({ ok: false, error: 'Too long.', status: 422, data: { error: 'Too long.', fieldErrors: { a: 'x' } } });
    fetchMock.mockResolvedValueOnce(answer(502));
    expect(await requestJson('/x')).toEqual({ ok: false, error: expect.stringContaining('Try again'), status: 502 });
  });

  it.each([['the sign-in page', 200], ['the sign-in check', 404], ['our own answer', 401]])('notices that the session ended: %s', async (_what, status) => {
    fetchMock.mockResolvedValueOnce(answer(status, status === 401 ? { error: 'Unauthorized' } : undefined));
    expect(await requestJson('/x')).toEqual({ ok: false, error: SIGNED_OUT, status: 401 });
  });

  it('knows that something is too big, before sending it and from any answer (R-2)', async () => {
    const tooBig = { ok: false, error: expect.stringContaining('too big to send'), status: 413 };
    expect(await requestJson('/x', { method: 'POST', body: 'x'.repeat(4_300_001) })).toEqual(tooBig);
    expect(await requestJson('/x', { method: 'POST', body: '₹'.repeat(1_500_000) })).toEqual(tooBig); // three bytes each
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(answer(413)); // Vercel's plain text
    expect(await requestJson('/x')).toEqual(tooBig);
    fetchMock.mockResolvedValueOnce(answer(413, { error: 'ours' }));
    expect(await requestJson('/x')).toEqual(tooBig);
    expect(await attempt(async () => ({ ok: true as const }), { file: 'x'.repeat(4_300_001) })).toEqual({ ok: false, error: tooBig.error });
    // It is final: nobody asks again.
    const load = jest.fn(async () => ({ ok: false as const, error: 'x', status: 413 }));
    expect(await pollUntilDone(load, { isDone: () => true, everyMs: 1 })).toEqual(expect.objectContaining({ status: 413 }));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('gives up on a connection that died without a word', async () => {
    fetchMock.mockImplementationOnce((_url, { signal }: RequestInit) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted')))));
    expect(await requestJson('/x', { timeoutMs: 20 })).toEqual({ ok: false, error: NO_CONNECTION, status: 0 });
  });
});

it('a server action that got no answer is a message, not an exception', async () => {
  expect(await attempt(async () => ({ ok: true as const }))).toEqual({ ok: true });
  expect(await attempt(async (): Promise<{ ok: true }> => { throw new TypeError('Failed to fetch'); })).toEqual({ ok: false, error: expect.stringContaining('connection') });
});

describe('pollUntilDone', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const lost: Answer<string> = { ok: false, error: NO_CONNECTION, status: 0 };
  const says = (data: string): Answer<string> => ({ ok: true, data });
  const start = (answers: Answer<string>[], signal?: AbortSignal) => {
    let next = 0;
    const load = jest.fn(async () => answers[Math.min(next++, answers.length - 1)]);
    const seen = { updates: [] as string[], trouble: [] as (string | null)[], end: undefined as unknown };
    void pollUntilDone(load, { isDone: (data) => data === 'done', onUpdate: (data) => seen.updates.push(data), onTrouble: (error) => seen.trouble.push(error), signal }).then((end) => (seen.end = end));
    return { load, seen };
  };

  it('goes on after any number of lost requests, slower, and says so', async () => {
    const { load, seen } = start([says('running'), ...Array(20).fill(lost), says('running'), says('done')]);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(seen.trouble).toEqual([NO_CONNECTION]);
    expect(load.mock.calls.length).toBeLessThan(12); // not every second
    await jest.advanceTimersByTimeAsync(180_000);
    expect(seen).toEqual({ updates: ['running', 'running', 'done'], trouble: [NO_CONNECTION, null], end: says('done') });
  });

  it('does not wait any longer once the connection is back', async () => {
    const { seen } = start([lost, lost, lost, lost, says('done')]);
    await jest.advanceTimersByTimeAsync(1_200 + 2_400 + 4_800 + 9_600);
    expect(seen.end).toBeUndefined();
    window.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(0);
    expect(seen.end).toEqual(says('done'));
  });

  it('ends on a definite no, and when nobody waits any more', async () => {
    const gone: Answer<string> = { ok: false, error: 'Run not found', status: 404 };
    const first = start([gone]);
    await jest.advanceTimersByTimeAsync(1_200);
    expect(first.seen.end).toEqual(gone);

    const stop = new AbortController();
    const second = start([says('running')], stop.signal);
    await jest.advanceTimersByTimeAsync(1_200);
    stop.abort();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(second.seen.end).toBeNull();
    expect(second.load).toHaveBeenCalledTimes(1);
  });
});
