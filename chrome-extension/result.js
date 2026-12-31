// Shows a result, and turns it into plain text for copying.
// Always as text, never as HTML: a result cannot run code in the extension.
import { el } from './dom.js';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isEmpty = (value) => value === null || value === undefined || value === '';
const isPlainList = (value) => Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object');

// "numbers_read" -> "Numbers read", as on the website.
function humanize(name) {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

export function textOf(value) {
  if (isEmpty(value)) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return value.map(textOf).join(isPlainList(value) ? '\n' : '\n\n');
  const entries = Object.entries(value);
  // One field: its value is the answer.
  if (entries.length === 1) return textOf(entries[0][1]);
  return entries
    .map(([key, item]) => {
      const text = textOf(item);
      return `${humanize(key)}:${text.includes('\n') ? '\n' : ' '}${text}`;
    })
    .join('\n');
}

// `actionsFor(name, text)` returns the buttons for one field of a result that has several.
export function renderResult(value, actionsFor = () => null) {
  if (isEmpty(value) || (Array.isArray(value) && value.length === 0)) return el('p', { class: 'muted', text: '(empty)' });
  if (typeof value !== 'object') return el('p', { class: 'text', text: textOf(value) });
  if (isPlainList(value)) return el('ul', { class: 'list' }, value.map((item) => el('li', { text: textOf(item) })));
  if (Array.isArray(value)) return el('ol', { class: 'list' }, value.map((item) => el('li', {}, [renderResult(item)])));
  const entries = Object.entries(value);
  return el(
    'dl',
    {},
    entries.flatMap(([key, item]) => {
      const single = entries.length === 1 || isObject(item) || !textOf(item);
      return [
        el('dt', { text: humanize(key) }),
        el('dd', {}, [renderResult(item, actionsFor), single ? null : actionsFor(humanize(key), textOf(item))]),
      ];
    })
  );
}
