// The form of a tool, built from its fields.
import { $, cut, el } from './dom.js';
import { FILE_TOO_BIG, MAX_FILE_BYTES } from './limits.js';
import { preparePicture } from './picture.js';

// Same limits the NextFlow form uses, checked here so people get a quick answer.
const MAX_TEXT_FILE_CHARS = 200_000;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const TEXT_LIMITS = { text: 2_000, long_text: 50_000 };

const takesText = (field) => ['text', 'long_text', 'list'].includes(field.type);

// The field that gets text picked on a page: the roomiest one the tool has.
export const textField = (app) => ['long_text', 'text', 'list'].map((type) => app.fields.find((field) => field.type === type)).find(Boolean);

// The field that gets a picture. File fields take pictures too.
export const pictureField = (app) => ['image', 'file'].map((type) => app.fields.find((field) => field.type === type)).find(Boolean);
const takesFile = (field) => field.type === 'image' || field.type === 'file';
// Windows gives iPhone photos no type.
export const isPicture = (file) => file.type.startsWith('image/') || /\.hei[cf]$/i.test(file.name);

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

// Image fields take pictures; file fields also take a PDF or a text file.
async function prepareUpload(field, file) {
  if (field.type === 'image' || isPicture(file)) return preparePicture(file);
  if (file.size > MAX_FILE_BYTES) throw new Error(FILE_TOO_BIG);
  return file;
}

// Pictures and PDFs are sent as they are, text files as their text.
async function readUpload(file) {
  if (isPicture(file) || file.type === 'application/pdf') return fileToDataUrl(file);
  const text = await file.text();
  if (text.length > MAX_TEXT_FILE_CHARS) throw new Error(`The file is too long (max ${MAX_TEXT_FILE_CHARS.toLocaleString()} characters of text).`);
  return text;
}

// A one-line text field is a textarea too, so text with line breaks keeps them.
// Enter still sends the form, as in any one-line box.
function sendOnEnter(event) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  if (!event.repeat) event.target.form.requestSubmit();
}

function fieldControl(field, id) {
  const common = { id, name: field.name, placeholder: field.placeholder, 'aria-required': field.required ? 'true' : undefined };
  switch (field.type) {
    case 'long_text':
      return el('textarea', { ...common, rows: 5, maxLength: TEXT_LIMITS.long_text });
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
      return el('textarea', { ...common, class: 'one-line', rows: 1, maxLength: TEXT_LIMITS.text, onkeydown: sendOnEnter });
  }
}

const wrapperOf = (form, name) => form.querySelector(`[data-name="${CSS.escape(name)}"]`);
const controlOf = (form, name) => wrapperOf(form, name)?.querySelector('input, textarea, select');

// ── What the person typed ──────────────────────────────────────────────────
// Text from a page may replace text from a page, but never something typed
// that was not used yet. Each control remembers what it held last time that
// nothing would have been lost: empty, filled from a page, or used in a run
// that worked.
const contentOf = (control) => {
  if (control.type === 'checkbox') return control.checked ? 'checked' : '';
  return control.type === 'file' ? [...control.files].map((file) => `${file.name} ${file.size} ${file.lastModified}`).join() : control.value;
};
const isTyped = (control) => contentOf(control) !== '' && contentOf(control) !== (control.dataset.known ?? '');
const markKnown = (control) => (control.dataset.known = contentOf(control));
const controlsOf = (form) => [...form.querySelectorAll('input, textarea, select')];

export const hasTyped = (form, field) => (field ? [controlOf(form, field.name)] : controlsOf(form)).some(isTyped);
export const contentsOf = (form) => controlsOf(form).map(contentOf);
// `contents` is what was sent. Something typed after that stays "typed".
export const markUsed = (form, contents) => controlsOf(form).forEach((control, index) => contentOf(control) === contents[index] && markKnown(control));

// ── Files and pictures ─────────────────────────────────────────────────────

const setFiles = (control, files) => {
  const data = new DataTransfer();
  for (const file of files) data.items.add(file);
  control.files = data.files;
};

const removeButton = (form, field, what) =>
  el('button', {
    type: 'button',
    class: 'link',
    text: 'Remove',
    'aria-label': `Remove ${what}`,
    onclick: () => (void putFile(form, field, null), controlOf(form, field.name).focus()),
  });

const showChosen = (form, field, ...parts) => wrapperOf(form, field.name).querySelector('.chosen').replaceChildren(...parts);

function showFile(form, field, file) {
  if (!file) return showChosen(form, field);
  const parts = [removeButton(form, field, file.name)];
  if (isPicture(file)) {
    const url = URL.createObjectURL(file);
    parts.unshift(el('img', { src: url, alt: `Your picture: ${file.name}`, onload: () => URL.revokeObjectURL(url) }));
  }
  showChosen(form, field, ...parts);
}

/**
 * Puts a file (or the promise of one, or null for none) in a field and shows
 * it. What can't be used is refused at the field. `known`: it comes from a page,
 * so another one from a page may replace it.
 */
export async function putFile(form, field, coming, { known = false } = {}) {
  const control = controlOf(form, field.name);
  setFieldError(form, field.name, '');
  // Run waits for this. Only the latest file counts.
  const work = (async () => (coming ? prepareUpload(field, await coming) : null))();
  control.pending = work;
  control.refused = '';
  if (coming) showChosen(form, field, el('p', { class: 'muted', role: 'status', text: 'Getting it ready…' }));
  try {
    const file = await work;
    if (control.pending !== work) return;
    setFiles(control, file ? [file] : []);
    if (known) markKnown(control);
    showFile(form, field, file);
  } catch (error) {
    if (control.pending !== work) return;
    setFiles(control, []);
    control.refused = error.message;
    showChosen(form, field, removeButton(form, field, 'the file that can\u2019t be used'));
    setFieldError(form, field.name, error.message);
  }
  control.pending = null;
}

/** The field for a file that was pasted or dropped at `near`, or null when no field takes it. */
export function fieldForFile(app, form, file, near) {
  const fields = app.fields.filter((field) => takesFile(field) && (isPicture(file) || field.type === 'file'));
  const isEmpty = (field) => !controlOf(form, field.name).files.length && !controlOf(form, field.name).pending;
  return fields.find((field) => wrapperOf(form, field.name).contains(near)) ?? fields.find(isEmpty) ?? fields[0] ?? null;
}

// `onPickSelection(field)` runs when the person asks for the text selected on
// the page. `prefix` keeps the ids of two forms apart.
export function buildForm(app, onPickSelection, prefix = 'field') {
  const form = el('div', { class: 'fields' });
  app.fields.forEach((field, index) => {
    const id = `${prefix}-${index}`;
    const control = fieldControl(field, id);
    const name = field.label || field.name;
    const wrapper = el('div', { class: 'field', 'data-name': field.name });
    if (field.type === 'checkbox') wrapper.append(el('label', { class: 'check' }, [control, ` ${name}`]));
    else wrapper.append(el('label', { for: id }, [name, field.required ? el('span', { class: 'req', 'aria-hidden': 'true', text: ' *' }) : null]), control);
    if (takesText(field)) {
      wrapper.append(
        el('button', { type: 'button', class: 'link', text: 'Use text selected on the page', 'aria-label': `Use text selected on the page for ${name}`, onclick: () => onPickSelection(field) })
      );
    }
    if (takesFile(field)) {
      control.addEventListener('change', () => void putFile(form, field, control.files[0] ?? null));
      wrapper.classList.add('takes-file');
      const what = field.type === 'image' ? 'You can also paste a screenshot, or drop a picture here.' : 'Up to 3 MB. You can also paste a screenshot, or drop a file here.';
      wrapper.append(el('small', { class: 'muted', text: what }), el('div', { class: 'chosen' }));
    }
    if (field.helpText) wrapper.append(el('small', { id: `${id}-help`, class: 'muted', text: field.helpText }));
    wrapper.append(el('small', { id: `${id}-error`, class: 'error', hidden: true }));
    control.setAttribute('aria-describedby', `${field.helpText ? `${id}-help ` : ''}${id}-error`);
    form.append(wrapper);
  });
  if (app.fields.length === 0) form.append(el('p', { class: 'muted', text: 'This tool needs no input. Press Run.' }));
  return form;
}

export function setFieldError(form, name, message) {
  const wrapper = wrapperOf(form, name);
  if (!wrapper) return;
  const slot = wrapper.querySelector('small.error');
  slot.textContent = message || '';
  slot.hidden = !message;
  if (message) controlOf(form, name).setAttribute('aria-invalid', 'true');
  else controlOf(form, name).removeAttribute('aria-invalid');
}

export function showFieldErrors(form, errors) {
  for (const [name, message] of Object.entries(errors)) setFieldError(form, name, message);
  form.querySelector('[aria-invalid]')?.focus();
}

async function readValue(field, control) {
  if (field.type === 'checkbox') return control.checked;
  if (takesFile(field)) {
    if (control.pending) await control.pending;
    // Never sent silently without the file: it has to be replaced or removed.
    if (control.refused) throw new Error(control.refused);
    return control.files[0] ? readUpload(control.files[0]) : '';
  }
  if (field.type === 'list') return control.value.split('\n').map((item) => item.trim()).filter(Boolean);
  // A number box with something else in it reports an empty value.
  if (control.validity.badInput) throw new Error(field.type === 'number' ? 'Enter a number.' : 'Enter a real date.');
  return control.value;
}

// The values to send, or null when something needs attention (shown at the field).
export async function collectValues(app, form) {
  const values = {};
  const errors = {};
  for (const field of app.fields) {
    setFieldError(form, field.name, '');
    try {
      const value = await readValue(field, controlOf(form, field.name));
      const empty = typeof value === 'string' ? !value.trim() : Array.isArray(value) && value.length === 0;
      if (field.required && empty) errors[field.name] = 'This field is required.';
      else values[field.name] = value;
    } catch (error) {
      errors[field.name] = error.message;
    }
  }
  showFieldErrors(form, errors);
  return Object.keys(errors).length > 0 ? null : values;
}

// Puts text in a field. Returns false when it was longer than the field allows and had to be cut.
export function fillText(form, field, text) {
  const limit = TEXT_LIMITS[field.type] ?? Infinity;
  const control = controlOf(form, field.name);
  control.value = cut(text, limit);
  markKnown(control);
  setFieldError(form, field.name, '');
  return text.length <= limit;
}

// After a tool was published again: what was filled in moves to the new form.
export function moveValues(oldApp, oldForm, newApp, newForm) {
  for (const field of newApp.fields) {
    if (oldApp.fields.find((old) => old.name === field.name)?.type !== field.type) continue;
    const from = controlOf(oldForm, field.name);
    const to = controlOf(newForm, field.name);
    if (field.type === 'checkbox') to.checked = from.checked;
    else if (from.type === 'file') {
      if (from.pending) void putFile(newForm, field, from.pending);
      else if (from.files[0]) {
        setFiles(to, from.files);
        showFile(newForm, field, from.files[0]);
      }
    }
    else to.value = from.value;
    if (from.dataset.known) to.dataset.known = from.dataset.known;
    // A dropdown choice that no longer exists leaves nothing chosen.
    if (field.type === 'dropdown' && to.selectedIndex < 0) to.value = '';
  }
}
