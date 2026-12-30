import { ApiError, getSettings, listApps, startRun, waitForRun } from './api.js';

// Same limits the NextFlow form uses, checked here so people get a quick answer.
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT_FILE_CHARS = 200_000;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const $ = (id) => document.getElementById(id);
const views = ['setupView', 'listView', 'formView', 'resultView'];

let apps = [];
let currentApp = null;
let lastResultText = '';

function showView(name) {
  for (const view of views) $(view).hidden = view !== name;
  $('back').hidden = name === 'listView' || name === 'setupView';
}

function showMessage(text) {
  $('message').textContent = text || '';
  $('message').hidden = !text;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
}

// ── App list ───────────────────────────────────────────────────────────────
function renderList(filter = '') {
  const query = filter.trim().toLowerCase();
  const shown = apps.filter((app) => !query || `${app.name} ${app.description}`.toLowerCase().includes(query));
  const list = $('appList');
  list.replaceChildren(
    ...shown.map((app) =>
      el('li', {}, [
        el('button', { class: 'app', type: 'button', onclick: () => openApp(app) }, [
          el('strong', { text: app.name }),
          app.description ? el('span', { class: 'muted', text: app.description }) : null,
        ]),
      ])
    )
  );
  $('emptyList').hidden = apps.length > 0;
}

async function loadApps() {
  showMessage('');
  const settings = await getSettings();
  if (!settings.baseUrl || !settings.apiKey) {
    showView('setupView');
    return;
  }
  showView('listView');
  $('appList').replaceChildren(el('li', { class: 'muted', text: 'Loading apps…' }));
  try {
    apps = await listApps(settings);
    renderList($('search').value);
  } catch (error) {
    $('appList').replaceChildren();
    showMessage(error.message);
    if (error instanceof ApiError && error.status === 401) showView('setupView');
  }
}

// ── Form ───────────────────────────────────────────────────────────────────
async function selectedText() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No page is open.');
  const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(window.getSelection() ?? '') });
  return frame?.result ?? '';
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

// Image fields take PNG, JPEG, WebP or GIF; file fields also take a PDF or a text file (sent as text).
async function readUpload(field, file) {
  if (file.size > MAX_FILE_BYTES) throw new Error('The file must be 4 MB or smaller.');
  if (IMAGE_TYPES.includes(file.type)) return fileToDataUrl(file);
  if (field.type === 'image') throw new Error('Upload a PNG, JPEG, WebP or GIF image.');
  if (file.type === 'application/pdf') return fileToDataUrl(file);
  const text = await file.text();
  if (text.length > MAX_TEXT_FILE_CHARS) throw new Error(`The file is too long (max ${MAX_TEXT_FILE_CHARS.toLocaleString()} characters of text).`);
  return text;
}

function fieldControl(field) {
  const id = `field-${field.name}`;
  const common = { id, name: field.name, required: Boolean(field.required) };
  if (field.placeholder) common.placeholder = field.placeholder;
  switch (field.type) {
    case 'long_text':
      return el('textarea', { ...common, rows: 4, maxLength: 50_000 });
    case 'list':
      return el('textarea', { ...common, rows: 3, placeholder: field.placeholder || 'One item per line' });
    case 'number':
      return el('input', { ...common, type: 'number', step: 'any' });
    case 'date':
      return el('input', { ...common, type: 'date' });
    case 'checkbox':
      return el('input', { id, name: field.name, type: 'checkbox' });
    case 'dropdown':
      return el('select', common, [
        el('option', { value: '', text: field.required ? 'Choose…' : '(none)' }),
        ...(field.options ?? []).map((option) => el('option', { value: option, text: option })),
      ]);
    case 'image':
      return el('input', { ...common, type: 'file', accept: IMAGE_TYPES.join(',') });
    case 'file':
      return el('input', { ...common, type: 'file', accept: `application/pdf,${IMAGE_TYPES.join(',')},text/*,.txt,.md,.csv,.json` });
    default:
      return el('input', { ...common, type: 'text', maxLength: 2_000 });
  }
}

function renderForm(app) {
  const container = $('fields');
  container.replaceChildren();
  for (const field of app.fields) {
    const control = fieldControl(field);
    const label = el('label', { for: control.id }, [field.label || field.name, field.required ? el('span', { class: 'req', text: ' *' }) : null]);
    const wrapper = el('div', { class: `field field-${field.type}`, 'data-name': field.name });
    if (field.type === 'checkbox') {
      wrapper.append(el('label', { class: 'check' }, [control, ` ${field.label || field.name}`]));
    } else {
      wrapper.append(label, control);
    }
    if (['text', 'long_text', 'list'].includes(field.type)) {
      const pick = el('button', {
        type: 'button',
        class: 'link',
        text: 'Use text selected on the page',
        onclick: async () => {
          try {
            const text = (await selectedText()).trim();
            if (!text) return showMessage('Select some text on the page first.');
            control.value = field.type === 'text' ? text.slice(0, 2_000) : text;
            showMessage('');
          } catch {
            showMessage('Chrome does not allow reading this page (for example chrome:// pages).');
          }
        },
      });
      wrapper.append(pick);
    }
    if (field.helpText) wrapper.append(el('small', { class: 'muted', text: field.helpText }));
    wrapper.append(el('small', { class: 'error', hidden: true }));
    container.append(wrapper);
  }
  if (app.fields.length === 0) container.append(el('p', { class: 'muted', text: 'This app has no inputs.' }));
}

function setFieldError(name, message) {
  const wrapper = $('fields').querySelector(`[data-name="${CSS.escape(name)}"]`);
  const slot = wrapper?.querySelector('small.error');
  if (!slot) return;
  slot.textContent = message || '';
  slot.hidden = !message;
}

async function collectValues(app) {
  const values = {};
  let ok = true;
  for (const field of app.fields) {
    setFieldError(field.name, '');
    const control = $(`field-${field.name}`);
    let value;
    if (field.type === 'checkbox') value = control.checked;
    else if (field.type === 'image' || field.type === 'file') {
      const file = control.files?.[0];
      try {
        value = file ? await readUpload(field, file) : '';
      } catch (error) {
        setFieldError(field.name, error.message);
        ok = false;
        continue;
      }
    } else if (field.type === 'list') value = control.value.split('\n').map((item) => item.trim()).filter(Boolean);
    else value = control.value;

    const empty = value === '' || (Array.isArray(value) && value.length === 0);
    if (field.required && field.type !== 'checkbox' && empty) {
      setFieldError(field.name, 'This field is required.');
      ok = false;
      continue;
    }
    values[field.name] = value;
  }
  return ok ? values : null;
}

function openApp(app) {
  currentApp = app;
  $('title').textContent = app.name;
  $('appDescription').textContent = app.description || '';
  $('appDescription').hidden = !app.description;
  renderForm(app);
  showMessage('');
  showView('formView');
}

// ── Result ─────────────────────────────────────────────────────────────────
function renderValue(value) {
  if (value == null || value === '') return el('p', { class: 'muted', text: '(empty)' });
  if (typeof value === 'string') return el('p', { class: 'text', text: value });
  if (typeof value !== 'object') return el('p', { class: 'text', text: String(value) });
  if (Array.isArray(value)) {
    return value.every((item) => item == null || typeof item !== 'object')
      ? el('ul', { class: 'list' }, value.map((item) => el('li', { text: String(item ?? '') })))
      : el('pre', { text: JSON.stringify(value, null, 2) });
  }
  return el(
    'dl',
    { class: 'fields' },
    Object.entries(value).flatMap(([key, item]) => [
      el('dt', { text: key }),
      el('dd', {}, [item !== null && typeof item === 'object' && !Array.isArray(item) ? el('pre', { text: JSON.stringify(item, null, 2) }) : renderValue(item)]),
    ])
  );
}

function showRun(run) {
  const status = $('runStatus');
  status.className = `status ${run.status}`;
  if (run.status === 'running') status.textContent = 'Running…';
  else if (run.status === 'success') status.textContent = 'Done';
  else if (run.status === 'waiting') {
    const waiting = run.waitingFor?.length ? `: ${run.waitingFor.join(', ')}` : '';
    status.textContent = `Waiting for a person to review it in NextFlow${waiting}. The result will be in NextFlow once it is approved.`;
  } else status.textContent = run.error ? `Failed: ${run.error}` : 'The run failed.';

  if (run.status === 'success') {
    $('result').replaceChildren(renderValue(run.result));
    lastResultText = typeof run.result === 'string' ? run.result : JSON.stringify(run.result, null, 2);
    $('copyResult').hidden = false;
  } else {
    $('result').replaceChildren();
    $('copyResult').hidden = true;
  }
}

async function submit(event) {
  event.preventDefault();
  if (!currentApp) return;
  showMessage('');
  const values = await collectValues(currentApp);
  if (!values) return;

  const button = $('runButton');
  button.disabled = true;
  button.textContent = 'Starting…';
  try {
    const { runId } = await startRun(currentApp.slug, values);
    showView('resultView');
    showRun({ status: 'running' });
    const run = await waitForRun(runId, { onUpdate: showRun });
    if (run.status === 'running') {
      $('runStatus').textContent = 'Still running. Check the result in NextFlow later.';
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 422 && error.body?.fieldErrors) {
      for (const [name, message] of Object.entries(error.body.fieldErrors)) setFieldError(name, message);
      showMessage('Some fields need attention.');
    } else {
      showMessage(error.message);
    }
    showView('formView');
  } finally {
    button.disabled = false;
    button.textContent = 'Run';
  }
}

// ── Wiring ─────────────────────────────────────────────────────────────────
$('appForm').addEventListener('submit', submit);
$('search').addEventListener('input', (event) => renderList(event.target.value));
$('back').addEventListener('click', () => {
  currentApp = null;
  $('title').textContent = 'NextFlow Apps';
  showMessage('');
  showView('listView');
});
$('runAgain').addEventListener('click', () => {
  showMessage('');
  showView('formView');
});
$('copyResult').addEventListener('click', async () => {
  await navigator.clipboard.writeText(lastResultText);
  $('copyResult').textContent = 'Copied';
  setTimeout(() => ($('copyResult').textContent = 'Copy result'), 1500);
});
const openSettings = () => chrome.runtime.openOptionsPage();
$('openSettings').addEventListener('click', openSettings);
$('setupButton').addEventListener('click', openSettings);
// The key can only run apps, so creating one happens in NextFlow, signed in.
$('createApp').addEventListener('click', async () => {
  const { baseUrl } = await getSettings();
  chrome.tabs.create({ url: `${baseUrl}/create` });
});
$('openTab').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }));

loadApps();
