import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProblemBuilder } from '@/components/builder/ProblemBuilder';
import { describeProblem, publishFromBuilder, undoChange } from '@/actions/builder';

jest.mock('@/actions/builder', () => ({ describeProblem: jest.fn(), publishFromBuilder: jest.fn(), undoChange: jest.fn() }));
// Like the real hook: the address bar drives useSearchParams, also after replaceState.
jest.mock('next/navigation', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  const listeners = new Set<() => void>();
  for (const name of ['replaceState', 'pushState'] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (data: unknown, unused: string, url?: string | URL | null) => {
      original(data, unused, url);
      listeners.forEach((listener) => listener());
    };
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    useRouter: () => ({ refresh: jest.fn() }),
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
});

const view = (extra: object = {}) => ({
  workflowId: 'wf1', name: 'Profit checker', problems: [], published: null, summary: 'Adds up your note.', canUndo: false, revision: 'r1',
  steps: [{ id: 'read', label: 'Read the numbers', does: 'AI reads the file or photo' }],
  fields: [{ id: 'note', name: 'note', label: 'Your note', type: 'text', required: true }],
  ...extra,
});
const reply = (body: unknown, ok = true) => ({ ok, json: async () => body });

describe('ProblemBuilder', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('goes from a description to a try, a change and an undo', async () => {
    const user = userEvent.setup();
    jest.mocked(describeProblem).mockResolvedValueOnce({ ok: true, data: { summary: 'Adds up your note.', view: view() } } as never);
    render(<ProblemBuilder slug="me" canAdmin />);
    expect(screen.getByRole('button', { name: 'Build it for me' })).toBeDisabled();
    await user.type(screen.getByLabelText('Describe your problem'), 'Plus means earned, minus means spent');
    await user.click(screen.getByRole('button', { name: 'Build it for me' }));
    expect(await screen.findByText('Adds up your note.')).toBeInTheDocument();
    expect(window.location.search).toBe('?workflow=wf1');

    // The first status check is lost; the run is still shown.
    global.fetch = jest.fn()
      .mockResolvedValueOnce(reply({ runId: 'run1' }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(reply({ run: { id: 'run1', status: 'success', result: { total: -20 }, error: null } })) as never;
    await user.type(screen.getByLabelText(/Your note/), '+40 -60');
    await user.click(screen.getByRole('button', { name: 'Try it' }));
    expect(await screen.findByText('-20', undefined, { timeout: 5000 })).toBeInTheDocument();

    jest.mocked(describeProblem).mockResolvedValueOnce({ ok: true, data: { summary: 'Now in Hindi too.', view: view({ summary: 'Now in Hindi too.', canUndo: true, revision: 'r2' }) } } as never);
    await user.type(screen.getByLabelText('What should change?'), 'Also in Hindi');
    await user.click(screen.getByRole('button', { name: 'Change it' }));
    expect(await screen.findByText('Now in Hindi too.')).toBeInTheDocument();
    expect(describeProblem).toHaveBeenLastCalledWith(expect.objectContaining({ workflowId: 'wf1', lastRunId: 'run1', history: ['Plus means earned, minus means spent'] }));
    expect(screen.getByLabelText(/Your note/)).toHaveValue('+40 -60');

    jest.mocked(undoChange).mockResolvedValueOnce({ ok: true, data: view() } as never);
    await user.click(screen.getByRole('button', { name: /Undo/ }));
    expect(await screen.findByText('Adds up your note.')).toBeInTheDocument();
    expect(undoChange).toHaveBeenLastCalledWith('wf1', 'r2');

    // Pressing Create in the sidebar starts a new one.
    act(() => window.history.pushState(null, '', '/w/me/create'));
    expect(await screen.findByText('What problem do you want to solve?')).toBeInTheDocument();
  }, 15000);

  it('opens a draft again with its explanation, and says when it was changed elsewhere (BUG-5, BUG-6)', async () => {
    const user = userEvent.setup();
    render(<ProblemBuilder slug="me" canAdmin initial={view({ canUndo: true }) as never} />);
    expect(screen.getByText('Adds up your note.')).toBeInTheDocument();
    jest.mocked(undoChange).mockResolvedValueOnce({ ok: false, error: 'This workflow was changed somewhere else in the meantime.' });
    await user.click(screen.getByRole('button', { name: /Undo/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('changed somewhere else');
  });

  it('keeps the words when building fails', async () => {
    const user = userEvent.setup();
    jest.mocked(describeProblem).mockResolvedValueOnce({ ok: false, error: 'The AI provider is busy.' } as never);
    render(<ProblemBuilder slug="me" canAdmin />);
    await user.click(screen.getByRole('button', { name: /Teacher/ }));
    const words = (screen.getByLabelText('Describe your problem') as HTMLTextAreaElement).value;
    await user.click(screen.getByRole('button', { name: 'Build it for me' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The AI provider is busy.');
    expect(screen.getByLabelText('Describe your problem')).toHaveValue(words);
  });

  it('asks again before replacing a form people already use', async () => {
    const user = userEvent.setup();
    jest.mocked(publishFromBuilder)
      .mockResolvedValueOnce({ ok: false, breaking: ['"Your note" was removed'] } as never)
      .mockResolvedValueOnce({ ok: true, data: view({ published: { slug: 'profit', name: 'Profit checker', apiEnabled: false } }) } as never);
    render(<ProblemBuilder slug="me" canAdmin initial={view() as never} />);
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    await user.click(await screen.findByRole('button', { name: 'Publish anyway' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Open Profit checker' })).toHaveAttribute('href', '/w/me/apps/profit'));
    expect(publishFromBuilder).toHaveBeenLastCalledWith('wf1', expect.objectContaining({ acknowledgeBreaking: true, apiEnabled: false }));
  });
});
