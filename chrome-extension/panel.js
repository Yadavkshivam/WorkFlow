import { $, el } from './dom.js';
import { buildForm, collectValues, fillText, moveValues, showFieldErrors } from './form.js';
import { renderResult, textOf } from './result.js';
import { clearFinishedRuns, createRun, deleteRun, followRuns, isUnfinished, loadResult, loadRuns } from './runs.js';
import { getApps, getSettings, isConnected, refreshApps } from './store.js';

const VIEWS = ['toolsView', 'resultsView', 'formView', 'runView'];
const REFRESH_AFTER_MS = 30_000;

let settings = await getSettings();
let apps = null; // null: not loaded yet
let runs = [];
let view = '';
let list = 'toolsView'; // the list Back goes to
let app = null; // the tool whose form is open
let runId = null; // the run that is open
let refreshedAt = 0;
let refused = false; // NextFlow no longer accepts the key

// One form per tool, kept while the panel is open: going to another tool and
// back loses nothing that was typed.
const forms = new Map(); // slug -> { app, element }

function showView(name) {
  view = name;
  for (const id of VIEWS) $(id).hidden = id !== name;
  const isList = name === 'toolsView' || name === 'resultsView';
  if (isList) list = name;
  $('back').hidden = isList;
  $('nav').hidden = !isList;
  $('showTools').setAttribute('aria-current', name === 'toolsView' ? 'page' : 'false');
  $('showResults').setAttribute('aria-current', name === 'resultsView' ? 'page' : 'false');
  if (isList) $('title').textContent = 'NextFlow';
  showMessage('');
  showNotice('');
  scrollTo(0, 0);
}

function showMessage(text) {
  $('message').textContent = text || '';
  $('message').hidden = !text;
}

// `actions`: [label, what to do] pairs, shown as buttons.
function showNotice(text, actions = []) {
  $('notice').replaceChildren(
    text || '',
    ...actions.map(([label, act]) => el('button', { type: 'button', class: 'link', text: label, onclick: () => (showNotice(''), act()) }))
  );
  $('notice').hidden = !text;
}

// ── Tools ──────────────────────────────────────────────────────────────────
function renderTools() {
  const connected = isConnected(settings) && !refused;
  $('setup').hidden = connected;
  $('tools').hidden = !connected;
  $('setupText').textContent = refused
    ? 'NextFlow did not accept the API key. It may have been revoked. Connect again with a new one.'
    : 'Connect NextFlow to use your tools on any page.';
  if (!connected) return;
  const query = $('search').value.trim().toLowerCase();
  const shown = (apps ?? []).filter((item) => `${item.name} ${item.description ?? ''}`.toLowerCase().includes(query));
  $('appList').replaceChildren(
    ...shown.map((item) =>
      el('li', {}, [
        el('button', { class: 'card', type: 'button', onclick: () => openApp(item) }, [
          el('strong', { text: item.name }),
          item.description ? el('span', { class: 'muted', text: item.description }) : null,
        ]),
      ])
    )
  );
  $('emptyList').hidden = shown.length > 0;
  $('emptyList').textContent = !apps
    ? 'Loading your tools…'
    : apps.length > 0
      ? 'No tool matches your search.'
      : "Nothing here yet. Describe a problem to create your first tool, or turn on API access in a tool's Connect tab.";
}

// Reads the list again. The tools seen last time stay on screen meanwhile.
async function refresh({ force = false } = {}) {
  if (!isConnected(settings) || (!force && Date.now() - refreshedAt < REFRESH_AFTER_MS)) return;
  refreshedAt = Date.now();
  try {
    await refreshApps();
    // Every other open panel hears about it from chrome.storage.
    onAppsChanged(await getApps());
  } catch (error) {
    refreshedAt = 0;
    if (error.kind === 'auth') return onAppsChanged(null);
    if (!apps) $('emptyList').textContent = 'Your tools could not be loaded.';
    if (view === 'toolsView') showMessage(error.message);
  }
}

function onAppsChanged(latest) {
  // Emptied when NextFlow refuses the key (store.js), here or in another panel.
  refused = !latest;
  const same = JSON.stringify(latest) === JSON.stringify(apps);
  apps = latest;
  renderTools();
  if (same) return;
  if (view !== 'formView' || !apps) return;
  const current = apps.find((item) => item.slug === app.slug);
  if (current) openApp(current, { keepFocus: true });
  else showMessage('This tool is no longer published, or its Chrome access was turned off.');
}

function showTools() {
  showView('toolsView');
  renderTools();
  void refresh();
}

// ── Form ───────────────────────────────────────────────────────────────────
function formFor(item) {
  const known = forms.get(item.slug);
  if (known && JSON.stringify(known.app.fields) === JSON.stringify(item.fields)) return Object.assign(known, { app: item });
  const element = buildForm(item, (field) => useSelection(field));
  // Published again with other fields: keep what still fits.
  if (known) moveValues(known.app, known.element, item, element);
  const form = { app: item, element };
  forms.set(item.slug, form);
  return form;
}

function openApp(item, { keepFocus = false } = {}) {
  app = item;
  const { element } = formFor(item);
  if (!keepFocus || !element.isConnected) showView('formView');
  $('title').textContent = item.name;
  $('appDescription').textContent = item.description || '';
  $('appDescription').hidden = !item.description;
  if (keepFocus && element.isConnected) return;
  $('formSlot').replaceChildren(element);
  (element.querySelector('textarea, input, select') ?? $('title')).focus();
}

async function selectedText() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No page is open.');
  const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(window.getSelection() ?? '') });
  return frame?.result ?? '';
}

async function useSelection(field) {
  showMessage('');
  try {
    const text = await selectedText();
    if (!text.trim()) return showMessage('Select some text on the page first.');
    if (!fillText(forms.get(app.slug).element, field, text)) showNotice('The selected text was longer than this box allows, so the end was left out.');
  } catch {
    showMessage("Chrome doesn't let NextFlow read this page yet. Click the NextFlow icon in Chrome's toolbar and try again. Chrome's own pages can't be read at all.");
  }
}

let starting = false;
async function submit(event) {
  event.preventDefault();
  // Set before anything is awaited, so a double click is one run.
  if (starting) return;
  starting = true;
  showMessage('');
  try {
    const { element } = forms.get(app.slug);
    const values = await collectValues(app, element);
    if (!values) return showMessage('Some fields need attention.');
    const run = await createRun(app, values);
    runs = await loadRuns();
    openRun(run.id);
    await followRuns();
  } catch (error) {
    showMessage(error.message);
  } finally {
    starting = false;
  }
}

// ── Results ────────────────────────────────────────────────────────────────
const STATUS = {
  starting: 'Starting…',
  running: 'Running…',
  waiting: 'Waiting for approval',
  success: 'Done',
  failed: 'Failed',
  unknown: 'Not known',
};

const timeOf = (run) => new Date(run.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function renderRuns() {
  const active = runs.filter(isUnfinished).length;
  $('showResults').textContent = active > 0 ? `Results (${active} in progress)` : 'Results';
  $('runList').replaceChildren(
    ...runs.map((run) =>
      el('li', {}, [
        el('button', { class: 'card', type: 'button', onclick: () => openRun(run.id) }, [
          el('strong', { text: run.name }),
          el('span', { class: 'muted' }, [timeOf(run), ' · ', el('span', { class: `status ${run.status}`, text: STATUS[run.status] })]),
        ]),
      ])
    )
  );
  $('noRuns').hidden = runs.length > 0;
  $('clearRuns').hidden = runs.every(isUnfinished);
}

function statusText(run) {
  const problem = run.note ? ` ${run.note} Still trying…` : '';
  switch (run.status) {
    case 'waiting':
      return `Waiting for a person to approve it in NextFlow${run.waitingFor?.length ? `: ${run.waitingFor.join(', ')}` : ''}. The result appears here after that.${problem}`;
    case 'failed':
      return [`${run.runId ? 'Failed' : 'Not started'}. ${run.error ?? 'It did not finish. Try again.'}`, ...Object.entries(run.fieldErrors ?? {}).map(([name, why]) => `${name}: ${why}`)].join('\n');
    case 'unknown':
      return run.error;
    default:
      return `${STATUS[run.status]}${problem}`;
  }
}

let resultText = '';
async function renderRun() {
  const run = runs.find((item) => item.id === runId);
  if (!run) return showResults(); // cleared here or in another window
  // The server refused some values: back to the form, with the reason at each field.
  if (run.fieldErrors && forms.has(run.slug)) {
    await deleteRun(run.id);
    openApp(forms.get(run.slug).app);
    showFieldErrors(forms.get(run.slug).element, run.fieldErrors);
    showMessage('Some fields need attention.');
    return;
  }
  $('title').textContent = run.name;
  $('runTime').textContent = timeOf(run);
  $('runStatus').className = `status ${run.status}`;
  // Only when it changed: a screen reader reads every update out loud.
  if ($('runStatus').textContent !== statusText(run)) $('runStatus').textContent = statusText(run);
  $('deleteRun').textContent = isUnfinished(run) ? 'Remove from the list' : 'Delete';

  if (run.status !== 'success') return;
  let result;
  try {
    result = await loadResult(run);
  } catch (error) {
    if (runId === run.id) showMessage(`The result could not be loaded. ${error.message}`);
    return;
  }
  if (view !== 'runView' || runId !== run.id) return; // something else was opened meanwhile
  resultText = textOf(result);
  $('result').replaceChildren(renderResult(result, (name, text) => copyButton(text, `Copy ${name}`)));
  $('copyResult').hidden = !resultText;
  $('aiNote').hidden = false;
}

function openRun(id) {
  runId = id;
  showView('runView');
  $('result').replaceChildren();
  $('runStatus').textContent = '';
  $('copyResult').hidden = true;
  $('aiNote').hidden = true;
  void renderRun();
  $('title').focus();
}

function showResults() {
  showView('resultsView');
  renderRuns();
}

async function onRunsChanged() {
  const before = JSON.stringify(runs.find((run) => run.id === runId));
  runs = await loadRuns();
  renderRuns();
  if (view === 'runView' && JSON.stringify(runs.find((run) => run.id === runId)) !== before) await renderRun();
  // One may have been started in another window that is closed by now.
  await followRuns();
}

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
    setTimeout(() => (button.textContent = 'Copy'), 1500);
  } catch {
    showMessage('Chrome did not allow copying. Select the text and copy it yourself.');
  }
}

function copyButton(text, label) {
  return el('button', { type: 'button', class: 'link', text: 'Copy', 'aria-label': label, onclick: (event) => copy(text, event.currentTarget) });
}

// ── Wiring ─────────────────────────────────────────────────────────────────
$('appForm').addEventListener('submit', submit);
$('clearForm').addEventListener('click', () => {
  forms.delete(app.slug);
  openApp(app);
});
$('search').addEventListener('input', renderTools);
$('back').addEventListener('click', () => {
  if (list === 'resultsView') showResults();
  else showTools();
  $('title').focus();
});
$('showTools').addEventListener('click', showTools);
$('showResults').addEventListener('click', showResults);
$('copyResult').addEventListener('click', (event) => copy(resultText, event.currentTarget));
$('runAgain').addEventListener('click', () => {
  const { slug } = runs.find((run) => run.id === runId);
  const item = apps?.find((candidate) => candidate.slug === slug);
  if (item) openApp(item);
  else showMessage('This tool is no longer published, or its Chrome access was turned off.');
});
$('deleteRun').addEventListener('click', async () => {
  await deleteRun(runId);
  runs = await loadRuns();
  showResults();
});
$('clearRuns').addEventListener('click', clearFinishedRuns);
const openSettings = () => chrome.runtime.openOptionsPage();
$('openSettings').addEventListener('click', openSettings);
$('setupButton').addEventListener('click', openSettings);
// The key can only run tools, so creating one happens in NextFlow, signed in.
$('createApp').addEventListener('click', () => chrome.tabs.create({ url: `${settings.baseUrl}/create` }));

// The panel can stay open for days, so it looks again when it is used again.
addEventListener('focus', () => {
  if (view !== 'runView') void refresh();
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  if (changes.connectionId || changes.apiKey || changes.baseUrl) return start(); // another workspace: nothing of the old one stays
  if (changes.apps) onAppsChanged(changes.apps.newValue ?? null);
  if (changes.runs) await onRunsChanged();
});

async function start() {
  settings = await getSettings();
  apps = await getApps();
  runs = await loadRuns();
  forms.clear();
  refused = false;
  refreshedAt = 0;
  renderRuns();
  showTools();
  await followRuns();
  // Someone who closed the panel during a run wants to see how it went.
  const going = runs.find((run) => run.status === 'starting' || run.status === 'running');
  if (going) openRun(going.id);
}

await start();
