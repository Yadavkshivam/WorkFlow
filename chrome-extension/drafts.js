// Tools that are being made or improved, so closing the panel loses nothing.
//
// The tool itself is a workflow in NextFlow. chrome.storage.local keeps where
// the person is with it ("drafts", newest first). A request to the AI is written
// down with its Idempotency-Key before it is sent: whoever finds it unanswered
// asks again with the same key, and gets the answer to the first one.
import { ApiError, describeProblem, wait } from './api.js';
import { SAFE_TO_REPEAT_MS } from './runs.js';
import { getSettings, refreshApps } from './store.js';

const LOCK = 'nextflow-drafts';
const MAX_DRAFTS = 10;
// Every try that NextFlow answers with an error may have cost an AI request.
const MAX_SERVER_ERRORS = 2;

const readDrafts = async () => (await chrome.storage.local.get('drafts')).drafts ?? [];

// Those of the current connection.
export async function loadDrafts() {
  const [drafts, { connectionId }] = await Promise.all([readDrafts(), getSettings()]);
  return drafts.filter((draft) => draft.connectionId === connectionId);
}

const change = (work) =>
  navigator.locks.request(LOCK, async () => {
    const drafts = work(await readDrafts());
    if (drafts) await chrome.storage.local.set({ drafts });
  });

/**
 * A draft: { id, workflowId, view, request, summary, history, name, pending, error, runId, touched, turn }
 *   request  what is typed in the box, not sent yet
 *   pending  the request the AI is working on: { key, body, at }
 *   touched  false until the person does something with it
 *   turn     goes up when the AI answered or a change was taken back
 */
export async function addDraft(start) {
  const { connectionId } = await getSettings();
  const draft = { id: crypto.randomUUID(), connectionId, workflowId: null, view: null, request: '', summary: '', history: [], name: '', pending: null, error: '', runId: null, touched: false, turn: 0, ...start };
  await change((drafts) => [draft, ...drafts.filter((item) => item.touched)].slice(0, MAX_DRAFTS));
  return draft;
}

// `changes` is an object, or a function of the draft that returns one (or nothing).
export const updateDraft = (id, changes) =>
  change((drafts) => {
    const draft = drafts.find((item) => item.id === id);
    const next = draft && (typeof changes === 'function' ? changes(draft) : changes);
    return next && drafts.map((item) => (item === draft ? { ...draft, ...next } : item));
  });

export const deleteDraft = (id) => change((drafts) => drafts.filter((draft) => draft.id !== id));

/** Hands what the person wrote to the AI. A second press while it is working does nothing. */
export async function ask(id, request, lastRunId) {
  await updateDraft(id, (draft) => {
    if (draft.pending) return null;
    const body = JSON.stringify({ workflowId: draft.workflowId ?? undefined, request, history: draft.history.slice(-5), lastRunId: lastRunId ?? undefined });
    return { request, touched: true, error: '', note: '', pending: { key: crypto.randomUUID(), body, at: Date.now() } };
  });
  await followDrafts();
}

const followed = new Set();

// Picks up every request without an answer. Safe to call as often as you like.
export async function followDrafts() {
  for (const { id, pending } of await loadDrafts()) {
    if (!pending || followed.has(id)) continue;
    followed.add(id);
    // One panel asks; others wait to take over.
    navigator.locks
      .request(`nextflow-draft-${id}`, () => follow(id))
      .catch((error) => console.error('Could not follow the draft', error))
      .finally(() => followed.delete(id));
  }
}

async function follow(id) {
  let failures = 0;
  let serverErrors = 0;
  const fail = (error) => updateDraft(id, { pending: null, note: '', error });
  for (;;) {
    const draft = (await loadDrafts()).find((item) => item.id === id);
    if (!draft?.pending) return;
    if (Date.now() - draft.pending.at > SAFE_TO_REPEAT_MS) return fail('This was never answered. Press the button again.');
    try {
      const { summary, view } = await describeProblem(await getSettings(), draft.pending);
      if (typeof view?.workflowId !== 'string') throw new ApiError('NextFlow gave an answer the extension does not understand. Try again.', { kind: 'invalid' });
      return await updateDraft(id, (now) => ({
        view,
        workflowId: view.workflowId,
        name: now.name || view.name,
        summary,
        summaryBefore: now.summary,
        history: [...now.history, now.request].slice(-10),
        request: '',
        pending: null,
        note: '',
        error: '',
        runId: null,
        turn: now.turn + 1,
      }));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      serverErrors += error.kind === 'server' ? 1 : 0;
      if (!error.retry || serverErrors >= MAX_SERVER_ERRORS) {
        await fail(error.kind === 'gone' ? 'This tool no longer exists in NextFlow.' : error.message);
        if (error.kind === 'auth') await refreshApps().catch(() => {}); // the panel asks to connect again
        return;
      }
      failures += 1;
      // "Still working on it" is not a problem worth showing.
      const note = error.kind === 'busy' ? '' : `${error.message} Still trying…`;
      if (note !== draft.note) await updateDraft(id, { note });
      await wait(error.retryAfterMs ?? (error.kind === 'busy' ? 3000 : Math.min(1000 * 2 ** (failures - 1), 30_000)));
    }
  }
}
