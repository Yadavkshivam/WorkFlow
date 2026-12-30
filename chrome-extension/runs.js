// Runs that survive closing the panel, a lost connection and a browser restart.
//
// chrome.storage.local holds a short record per run ("runs", newest first) and
// each result under its own key. A run is written down, with its
// Idempotency-Key, BEFORE it is sent. Whoever finds an unfinished record picks
// it up: without a runId the same request is sent again with the same key, so
// the server answers with the first run instead of starting a second one.
//
// Several panels can be open at once (one per window). Web Locks are shared by
// all of them: RUNS_LOCK guards every change to the records, and one lock per
// run means one panel follows it while the others wait to take over.
import { ApiError, MAX_REQUEST_BYTES, getRun, startRun } from './api.js';
import { getSettings, refreshApps } from './store.js';

export const RUNS_LOCK = 'nextflow-runs';
const MAX_RUNS = 20;
// chrome.storage.local holds 10 MB in total. A bigger result is not kept here
// but read from NextFlow again when it is opened.
const MAX_RESULT_BYTES = 300_000;
// The server remembers a key for 24 hours. Later than that, the same request
// would start a second run.
const SAFE_TO_REPEAT_MS = 23 * 60 * 60 * 1000;
// Starts that NextFlow itself answers with an error are given up after this many tries.
const MAX_SERVER_ERRORS = 5;
const MAX_WAIT_MS = 30_000;
const APPROVAL_WAIT_MS = 15_000;

const resultKey = (id) => `result:${id}`;
export const isUnfinished = (run) => ['starting', 'running', 'waiting'].includes(run.status);

// Requests can hold photos of several megabytes, too big for chrome.storage.
// They are kept in the Cache API only until NextFlow confirms the start.
const REQUESTS_CACHE = 'unconfirmed-starts';
const requestUrl = (id) => `https://unconfirmed-start.invalid/${id}`;
const saveRequest = async (id, body) => (await caches.open(REQUESTS_CACHE)).put(requestUrl(id), new Response(body));
const readRequest = async (id) => (await (await caches.open(REQUESTS_CACHE)).match(requestUrl(id)))?.text();
const deleteRequest = async (id) => (await caches.open(REQUESTS_CACHE)).delete(requestUrl(id));

async function readRuns() {
  return (await chrome.storage.local.get('runs')).runs ?? [];
}

// The runs of the current connection, newest first.
export async function loadRuns() {
  const [runs, { connectionId }] = await Promise.all([readRuns(), getSettings()]);
  return runs.filter((run) => run.connectionId === connectionId);
}

// Everything that belongs to runs except the list itself. Called with RUNS_LOCK held.
export async function clearRunData() {
  const stored = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(stored).filter((key) => key.startsWith('result:')));
  await caches.delete(REQUESTS_CACHE);
}

async function drop(runs, ids) {
  await chrome.storage.local.set({ runs: runs.filter((run) => !ids.includes(run.id)) });
  await chrome.storage.local.remove(ids.map(resultKey));
  await Promise.all(ids.map(deleteRequest));
}

// Writes the run down, ready to be sent by followRuns(). `target` is the box
// on a page the answer may go back to.
export async function createRun(app, inputs, target = null) {
  const body = JSON.stringify({ inputs });
  if (new Blob([body]).size > MAX_REQUEST_BYTES) throw new Error('The files are too big together. Use smaller ones.');
  const id = crypto.randomUUID();
  return navigator.locks.request(RUNS_LOCK, async () => {
    const { connectionId } = await getSettings();
    const run = { id, connectionId, slug: app.slug, name: app.name, status: 'starting', createdAt: Date.now(), target };
    const runs = [run, ...(await readRuns())];
    try {
      await saveRequest(id, body);
      await chrome.storage.local.set({ runs });
    } catch {
      await deleteRequest(id).catch(() => {});
      throw new Error('This computer has no space left to keep track of the run, so it was not started. Clear some results and try again.');
    }
    // The oldest finished ones make room. A run that is still going is never dropped.
    const extra = runs.filter((item) => !isUnfinished(item)).slice(Math.max(0, MAX_RUNS - runs.filter(isUnfinished).length));
    if (extra.length > 0) await drop(runs, extra.map((item) => item.id));
    return run;
  });
}

// Changes one record. Does nothing when it was cleared in the meantime.
async function updateRun(id, changes, result) {
  await navigator.locks.request(RUNS_LOCK, async () => {
    const runs = await readRuns();
    const run = runs.find((item) => item.id === id);
    if (!run) return;
    Object.assign(run, changes);
    for (const key of Object.keys(changes)) if (changes[key] === undefined) delete run[key];
    // Kept as text: chrome.storage would sort the fields of an object by name.
    const json = result === undefined ? '' : JSON.stringify(result);
    // One call, so a finished run always comes with its result.
    if (json && new Blob([json]).size <= MAX_RESULT_BYTES) await chrome.storage.local.set({ runs, [resultKey(id)]: json }).catch(() => chrome.storage.local.set({ runs }));
    else await chrome.storage.local.set({ runs });
    if (run.status !== 'starting') await deleteRequest(id);
  });
}

export async function loadResult(run) {
  const kept = (await chrome.storage.local.get(resultKey(run.id)))[resultKey(run.id)];
  return kept !== undefined ? JSON.parse(kept) : (await getRun(await getSettings(), run.runId)).result;
}

export async function deleteRun(id) {
  await navigator.locks.request(RUNS_LOCK, async () => drop(await readRuns(), [id]));
}

// Runs that are still going stay in the list.
export async function clearFinishedRuns() {
  await navigator.locks.request(RUNS_LOCK, async () => {
    const runs = await readRuns();
    await drop(runs, runs.filter((run) => !isUnfinished(run)).map((run) => run.id));
  });
}

// ── Following a run until it has an answer ─────────────────────────────────

const followed = new Set();

// Picks up every unfinished run. Safe to call at any time and as often as you like.
export async function followRuns() {
  for (const { id } of (await loadRuns()).filter(isUnfinished)) {
    if (followed.has(id)) continue;
    followed.add(id);
    navigator.locks
      .request(`nextflow-run-${id}`, () => follow(id))
      .catch((error) => console.error('Could not follow the run', error))
      .finally(() => followed.delete(id));
  }
}

function wait(ms) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    addEventListener('online', done); // back online: no need to sit out the wait
  });
}

async function follow(id) {
  let checks = 0;
  let failures = 0;
  let serverErrors = 0;
  for (;;) {
    const run = (await loadRuns()).find((item) => item.id === id);
    if (!run || !isUnfinished(run)) return;
    const settings = await getSettings();
    if (settings.connectionId !== run.connectionId) return;

    let pause;
    try {
      const status = run.runId ? await check(settings, run) : await start(settings, run);
      failures = 0;
      checks += 1;
      if (status === 'waiting') pause = APPROVAL_WAIT_MS;
      else pause = run.runId ? Math.min(1000 * 1.5 ** (checks - 1), 5000) : 500;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      serverErrors = error.kind === 'server' ? serverErrors + 1 : 0;
      const giveUp = !run.runId && serverErrors >= MAX_SERVER_ERRORS;
      if (!error.retry || giveUp) {
        await updateRun(id, lastWord(run, error));
        // Makes the list of tools and the right-click menu show it too.
        if (error.kind === 'auth' || error.kind === 'gone') await refreshApps().catch(() => {});
        return;
      }
      failures += 1;
      pause = error.retryAfterMs ?? Math.min(1000 * 2 ** (failures - 1), MAX_WAIT_MS);
      // "Still starting" is not a problem worth showing.
      const note = error.kind === 'busy' && !error.retryAfterMs ? undefined : error.message;
      if (note !== run.note) await updateRun(id, { note });
    }
    await wait(pause);
  }
}

// NextFlow gave a definite no: what that means for this run.
function lastWord(run, error) {
  if (run.runId) {
    const why = error.kind === 'auth' ? error.message : 'NextFlow no longer shows this run. The tool may have been unpublished, or its Chrome access turned off.';
    return { status: 'unknown', error: why, note: undefined };
  }
  const why =
    error.kind === 'gone'
      ? 'This tool is no longer published, or its Chrome access was turned off.'
      : error.kind === 'server'
        ? 'NextFlow is having a problem and could not start it. Try again later.'
        : error.message;
  return { status: 'failed', error: why, fieldErrors: error.fieldErrors, note: undefined };
}

async function start(settings, run) {
  const body = await readRequest(run.id);
  if (body === undefined || Date.now() - run.createdAt > SAFE_TO_REPEAT_MS) {
    const why = 'It is not known whether this run started: the connection was lost for too long. Look in NextFlow before you run it again.';
    await updateRun(run.id, { status: 'unknown', error: why, note: undefined });
    return 'unknown';
  }
  const runId = await startRun(settings, run.slug, { key: run.id, body });
  await updateRun(run.id, { status: 'running', runId, note: undefined });
  return 'running';
}

async function check(settings, run) {
  const latest = await getRun(settings, run.runId);
  if (latest.status === 'running' || latest.status === 'waiting') {
    const waitingFor = latest.status === 'waiting' ? (latest.waitingFor ?? []) : undefined;
    if (latest.status !== run.status || run.note || String(waitingFor) !== String(run.waitingFor)) {
      await updateRun(run.id, { status: latest.status, waitingFor, note: undefined });
    }
    return latest.status;
  }
  const ended = { finishedAt: Date.now(), waitingFor: undefined, note: undefined };
  if (latest.status === 'success') await updateRun(run.id, { ...ended, status: 'success' }, latest.result ?? null);
  else await updateRun(run.id, { ...ended, status: 'failed', error: latest.error || undefined });
  return 'finished';
}
