import { normalizeBaseUrl } from './api.js';
import { DEFAULT_BASE_URL } from './config.js';
import { connect } from './connection.js';
import { setUpCreate } from './create.js';
import { $, cut, el } from './dom.js';
import { buildForm, collectValues, contentsOf, fieldForFile, fillText, hasTyped, isPicture, markUsed, moveValues, pictureField, putFile, showFieldErrors, textField } from './form.js';
import { NeedsAccess, insertIntoPage, readAgainWithAccess, readPicture, readPictureWithAccess, readSelectedText } from './page.js';
import { renderResult, textOf } from './result.js';
import { clearFinishedRuns, createRun, deleteRun, followRuns, isUnfinished, loadResult, loadRuns } from './runs.js';
import { getApps, getSettings, isConnected, refreshApps } from './store.js';

const LISTS = ['toolsView', 'createView', 'resultsView'];
const VIEWS = [...LISTS, 'formView', 'runView', 'draftView'];
const REFRESH_AFTER_MS = 30_000;
// Text left for a panel that never opened is not used later on.
const PICK_EXPIRES_MS = 60_000;

const windowId = (await chrome.windows.getCurrent()).id;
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
// `target` is the box on a page that the text came from, `sent` the last run and what was in the form then.
const forms = new Map(); // slug -> { app, element, target, sent }
// Text or a picture that has no tool yet: { text, target, problem }, { picture } (on a page) or { file }.
let picked = null;
const fieldForPick = (item, pick) => (pick.picture || pick.file ? pictureField(item) : textField(item));

function showView(name) {
  view = name;
  for (const id of VIEWS) $(id).hidden = id !== name;
  const isList = LISTS.includes(name);
  if (isList) list = name;
  $('back').hidden = isList;
  $('nav').hidden = !isList;
  $('showTools').setAttribute('aria-current', name === 'toolsView' ? 'page' : 'false');
  $('showCreate').setAttribute('aria-current', name === 'createView' ? 'page' : 'false');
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
    ? settings.person
      ? `This Chrome is not connected to ${settings.person.workspace} any more. It was disconnected in NextFlow, or your role changed. Connect again to go on.`
      : 'NextFlow did not accept the API key. It may have been revoked. Connect again.'
    : 'Connect NextFlow to use your tools on any page. The website opens, and you press Connect there.';
  if (!connected) return;
  const query = $('search').value.trim().toLowerCase();
  $('picked').hidden = !picked;
  $('pickedWhat').textContent = picked?.text ? 'Choose a tool for the selected text:' : 'Choose a tool for the picture.';
  $('pickedText').textContent = cut(picked?.text ?? '', 300);
  $('pickedText').hidden = !picked?.text;
  const usable = (apps ?? []).filter((item) => !picked || fieldForPick(item, picked));
  const shown = usable.filter((item) => `${item.name} ${item.description ?? ''}`.toLowerCase().includes(query));
  $('appList').replaceChildren(
    ...shown.map((item) =>
      el('li', {}, [
        el('button', { class: 'card', type: 'button', onclick: () => (picked ? applyPick(item) : openApp(item)) }, [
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
      ? usable.length > 0
        ? 'No tool matches your search.'
        : `None of your tools takes ${picked.text ? 'text' : 'a picture'}.`
      : settings.person
        ? 'Nothing here yet. Describe a problem to create your first tool.'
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
  const element = buildForm(item, (field) => pickSelection(field));
  // Published again with other fields: keep what still fits.
  if (known) moveValues(known.app, known.element, item, element);
  const form = { app: item, element, target: known?.target ?? null };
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
  $('improve').hidden = !item.workflowId;
  if (keepFocus && element.isConnected) return;
  $('formSlot').replaceChildren(element);
  (element.querySelector('textarea, input, select') ?? $('title')).focus();
}

// The form on screen, of a tool or of a draft that is being tried.
const shownForm = () => (view === 'draftView' ? create.form() : forms.get(app.slug));

// The button at a text field.
async function pickSelection(field) {
  showMessage('');
  try {
    placeText(field, await readSelectedText());
  } catch (error) {
    showMessage(error.message);
  }
}

// Puts text from a page in a field of the open form. Asks first when that
// would replace something the person typed.
function placeText(field, { text, target, problem }, note = '') {
  const form = shownForm();
  if (hasTyped(form.element, field)) {
    showNotice(`${note} “${field.label || field.name}” already has text you typed.`.trim(), [
      ['Replace it with the selected text', () => (fill(), $('title').focus())],
      ['Keep what I typed', () => {}],
    ]);
    return;
  }
  fill();

  function fill() {
    const notes = note ? [note] : [];
    const actions = [];
    if (!fillText(form.element, field, text)) notes.push('The selected text was longer than this box allows, so the end was left out.');
    form.target = target;
    if (problem === 'protected') notes.push("Chrome doesn't let extensions read this page, so line breaks may be missing.");
    if (problem === 'frame') {
      notes.push(`This text is part of ${new URL(target.origin).host}, shown inside the page, so line breaks may be missing.`);
      actions.push(['Allow reading it', () => readAgain(field, { text, target })]);
    }
    showNotice(notes.join(' '), actions);
  }
}

async function readAgain(field, before) {
  const again = await readAgainWithAccess(before);
  if (again) placeText(field, again);
  else showNotice('The text could not be read again. You can correct it here.');
}

// ── Pictures ───────────────────────────────────────────────────────────────

// Puts a picture in a field of the open form. `pick.file` is a File, `pick.picture` says where it is on a page.
function placePicture(field, pick, note = '') {
  const form = shownForm();
  const put = (file, known) => void putFile(form.element, field, file, { known });
  if (hasTyped(form.element, field)) {
    showNotice(`${note} “${field.label || field.name}” already has a file you added.`.trim(), [
      ['Replace it with this picture', () => (fill(), $('title').focus())],
      ['Keep the one I added', () => {}],
    ]);
    return;
  }
  fill();

  function fill() {
    showNotice(note);
    form.target = null;
    if (pick.file) return put(pick.file, false);
    const coming = readPicture(pick.picture);
    put(coming, true);
    coming.catch((error) => {
      if (!(error instanceof NeedsAccess)) return;
      showNotice(`You can let NextFlow get the picture from ${new URL(error.origin).host}.`, [
        ['Allow and add the picture', () => put(readPictureWithAccess(pick.picture), true)],
      ]);
    });
  }
}

// A picture (or a file) that was pasted or dropped.
function takeFile(files, near) {
  const [file] = files;
  if (view === 'toolsView') {
    if (!isPicture(file) || !isConnected(settings) || refused) return;
    picked = { text: '', target: null, file };
    return renderTools();
  }
  const form = view === 'formView' || view === 'draftView' ? shownForm() : null;
  if (!form) return;
  const field = fieldForFile(form.app, form.element, file, near);
  if (!field) return showMessage(isPicture(file) ? 'This tool takes no picture.' : 'This tool does not take this kind of file.');
  showMessage('');
  showNotice(files.length > 1 ? 'Only the first one was added.' : '');
  void putFile(form.element, field, file);
}

const isTextBox = (element) => element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && element.type !== 'file');

document.addEventListener('paste', (event) => {
  const { files, types } = event.clipboardData;
  // Copied from a document, text comes with a picture of itself.
  if (files.length === 0 || (isTextBox(event.target) && types.includes('text/plain'))) return;
  event.preventDefault();
  takeFile([...files], event.target);
});

const carriesFile = ({ dataTransfer, target }) => dataTransfer.types.includes('Files') || (dataTransfer.types.includes('text/uri-list') && !isTextBox(target));
document.addEventListener('dragover', (event) => {
  if (!carriesFile(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('dragging'); // left the panel
});
document.addEventListener('drop', (event) => {
  document.body.classList.remove('dragging');
  if (!carriesFile(event)) return;
  event.preventDefault(); // Chrome would leave the panel and show the file
  const files = [...event.dataTransfer.files];
  if (files.length > 0) return takeFile(files, event.target);
  // Dragged from a page: only its address may come along.
  const url = new DOMParser().parseFromString(event.dataTransfer.getData('text/html'), 'text/html').querySelector('img')?.src;
  if (!url) return;
  picked = { text: '', target: null, picture: { url } };
  if (view === 'formView' && pictureField(app)) applyPick(app);
  else showTools();
});

// ── Picked in the right-click menu ────────────────────────────────────

// Takes what background.js left for this window. Only one page gets
// it, once, also when the panel is open in a tab as well.
async function takePick() {
  await ready;
  const key = `pick:${windowId}`;
  const pick = await navigator.locks.request('nextflow-pick', async () => {
    const found = (await chrome.storage.session.get(key))[key];
    if (found) await chrome.storage.session.remove(key);
    return found;
  });
  if (!pick || Date.now() - pick.at > PICK_EXPIRES_MS) return;
  // Just "Open NextFlow": what the panel shows is fine.
  if (!pick.text.trim() && !pick.picture && !pick.slug) return;
  picked = pick;
  const find = () => apps?.find((item) => item.slug === pick.slug);
  if (!find()) {
    showTools();
    if (!pick.slug) return;
    await refresh({ force: true }); // the menu may be newer than the list here
    if (picked !== pick) return; // the person chose one meanwhile
  }
  if (find()) applyPick(find());
  else if (apps) {
    if (!pick.text.trim() && !pick.picture) picked = null;
    showTools();
    showMessage('That tool is no longer published. Choose another one.');
  }
  void refresh();
}

function applyPick(item) {
  const pick = picked;
  picked = null;
  // Forms stay as they are while the panel is open, so nothing is lost here.
  const left = view === 'formView' && app.slug !== item.slug && hasTyped(forms.get(app.slug).element) ? app.name : '';
  const note = left ? `What you typed in ${left} is kept.` : '';
  openApp(item);
  const field = fieldForPick(item, pick);
  if (pick.picture || pick.file) return field ? placePicture(field, pick, note) : showMessage('This tool takes no picture.');
  if (pick.text.trim() && field) return placeText(field, pick, note);
  forms.get(item.slug).target = pick.target;
  showNotice(note);
}

let starting = false;
async function submit(event) {
  event.preventDefault();
  // Set before anything is awaited, so a double click is one run.
  if (starting) return;
  starting = true;
  showMessage('');
  try {
    const form = forms.get(app.slug);
    const contents = contentsOf(form.element);
    const values = await collectValues(app, form.element);
    if (!values) return showMessage('Some fields need attention.');
    const run = await createRun(app, values, form.target);
    form.sent = { id: run.id, contents };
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
  $('improveRun').hidden = !apps?.find((item) => item.slug === run.slug)?.workflowId;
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
  $('result').replaceChildren(renderResult(result, (name, text) => fieldActions(name, text)));
  const several = $('result').querySelector('button') !== null; // each field has its own buttons
  $('copyResult').textContent = several ? 'Copy all' : 'Copy';
  $('insertResult').textContent = several ? 'Insert all' : 'Insert';
  $('copyResult').hidden = $('insertResult').hidden = !resultText;
  $('aiNote').hidden = false;
}

function openRun(id) {
  runId = id;
  showView('runView');
  $('result').replaceChildren();
  $('runStatus').textContent = '';
  $('copyResult').hidden = $('insertResult').hidden = $('aiNote').hidden = true;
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
  for (const { element, sent } of forms.values()) {
    if (runs.some((run) => run.id === sent?.id && run.status === 'success')) markUsed(element, sent.contents);
  }
  if (view === 'runView' && JSON.stringify(runs.find((run) => run.id === runId)) !== before) await renderRun();
  // One may have been started in another window that is closed by now.
  await followRuns();
}

// Says on the button itself that it worked. For a moment it can't be pressed
// again, so a double click inserts once.
async function doOnce(button, done, work) {
  if (button.dataset.busy) return;
  button.dataset.busy = 'yes';
  const label = button.textContent;
  showMessage('');
  showNotice('');
  try {
    showNotice(await work());
    button.textContent = done;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    if (button.textContent === done) button.textContent = label;
  } catch (error) {
    showMessage(error.message);
  }
  delete button.dataset.busy;
}

const copy = (text, button) =>
  doOnce(button, 'Copied', () =>
    navigator.clipboard.writeText(text).then(
      () => 'Copied.',
      () => {
        throw new Error('Chrome did not allow copying. Select the text and copy it yourself.');
      }
    )
  );

const insert = (text, button) => doOnce(button, 'Inserted', () => insertIntoPage(text, runs.find((run) => run.id === runId)?.target));

function fieldActions(name, text) {
  const button = (label, act) => el('button', { type: 'button', class: 'link', text: label, 'aria-label': `${label} ${name}`, onclick: (event) => act(text, event.currentTarget) });
  return el('div', {}, [button('Copy', copy), button('Insert', insert)]);
}

// ── Creating and improving ─────────────────────────────────────────────────
const create = setUpCreate({
  view: () => view,
  showView,
  showMessage,
  pickSelection: (field) => pickSelection(field),
  async openPublished(slug) {
    list = 'toolsView'; // where Back goes
    await refresh({ force: true }); // the right-click menu follows by itself
    const item = apps?.find((candidate) => candidate.slug === slug);
    if (item) openApp(item);
    else showTools();
    showNotice('Published. It is ready to use, here and in the right-click menu.');
  },
});

// ── Wiring ─────────────────────────────────────────────────────────────────
$('appForm').addEventListener('submit', submit);
$('clearForm').addEventListener('click', () => {
  forms.delete(app.slug);
  openApp(app);
});
$('dropPicked').addEventListener('click', () => {
  picked = null;
  renderTools();
  $('search').focus();
});
$('search').addEventListener('input', renderTools);
$('back').addEventListener('click', () => {
  if (list === 'resultsView') showResults();
  else if (list === 'createView') void create.showCreate();
  else showTools();
  $('title').focus();
});
$('showTools').addEventListener('click', showTools);
$('showResults').addEventListener('click', showResults);
$('copyResult').addEventListener('click', (event) => copy(resultText, event.currentTarget));
$('insertResult').addEventListener('click', (event) => insert(resultText, event.currentTarget));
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
$('otherWays').addEventListener('click', openSettings);
$('setup').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('setupButton');
  if (button.disabled) return;
  showMessage('');
  try {
    const baseUrl = DEFAULT_BASE_URL || normalizeBaseUrl($('address').value);
    button.disabled = true;
    button.textContent = 'Connecting… go on in the new window';
    await connect(baseUrl); // the panel starts over when it worked
  } catch (error) {
    showMessage(error.message);
  }
  button.disabled = false;
  button.textContent = 'Connect';
});
$('improve').addEventListener('click', () => create.improve(app));
$('improveRun').addEventListener('click', () => {
  const { slug } = runs.find((run) => run.id === runId);
  void create.improve(apps.find((item) => item.slug === slug));
});
// An API key can only run tools, so creating one happens in NextFlow, signed in.
$('createApp').addEventListener('click', () => (settings.person ? create.showCreate() : chrome.tabs.create({ url: `${settings.baseUrl}/create` })));

// The panel can stay open for days, so it looks again when it is used again.
addEventListener('focus', () => {
  if (view !== 'runView' && view !== 'draftView') void refresh();
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'session' && changes[`pick:${windowId}`]?.newValue) return takePick();
  if (area !== 'local') return;
  if (changes.connectionId || changes.apiKey || changes.baseUrl) return void (ready = start()); // another workspace: nothing of the old one stays
  if (changes.apps) onAppsChanged(changes.apps.newValue ?? null);
  if (changes.runs) await onRunsChanged();
  if (changes.drafts) await create.onChanged();
});

async function start() {
  settings = await getSettings();
  $('addressField').hidden = Boolean(DEFAULT_BASE_URL);
  $('address').value = settings.baseUrl;
  apps = await getApps();
  runs = await loadRuns();
  forms.clear();
  refused = false;
  refreshedAt = 0;
  $('showCreate').hidden = !settings.person;
  renderRuns();
  showTools();
  await followRuns();
  // Someone who closed the panel during a run wants to see how it went.
  const going = runs.find((run) => run.status === 'starting' || run.status === 'running');
  if (going) openRun(going.id);
  await create.start({ mayOpen: !going });
}

let ready = start();
await takePick();
