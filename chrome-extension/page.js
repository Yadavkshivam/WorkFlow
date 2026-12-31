// Reads the selected text or a picture from a web page, and puts an answer back. Only ever
// after a click: on the icon, in the right-click menu or in the panel. Nothing
// runs on pages by itself.
import { cut } from './dom.js';

// More than any field takes; keeps a selected whole book out of the browser's storage.
const MAX_TEXT = 250_000;

// Runs inside the page, so it can use nothing from this file. What it leaves in
// globalThis is seen only by this extension, and is gone when the page is.
//   read    the selected text; remembers the box it is in under input.id
//   focus   what the cursor is in: box, other, frame or none
//   insert  puts input.text in the box, in place of what is selected there
async function inPage(action, input) {
  const squish = (text) => text.replace(/\s+/g, '');

  // The box the cursor is in, also when it is inside a web component.
  function activeElement() {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    return element;
  }
  const isBox = (element) =>
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email', 'number'].includes(element.type)) ||
    Boolean(element?.isContentEditable);
  const isField = (element) => 'value' in element;

  if (action === 'read') {
    const active = activeElement();
    const box = isBox(active) ? active : null;
    const selection = document.getSelection();
    const inBox = box && isField(box) && box.selectionStart !== null ? box.value.slice(box.selectionStart, box.selectionEnd) : '';
    const inPageText = String(selection ?? '');
    // A box can keep its own selection while other text is selected. Chrome's
    // version of the text (without line breaks) tells which one was clicked.
    const found = [inBox, inPageText].filter((text) => text.trim());
    const text = found.find((item) => squish(item) === squish(input.selectionText ?? '')) ?? found[0] ?? '';
    // Text selected elsewhere on the page leaves no box to go back to.
    const boxHasIt = box && (!text || text === inBox || (!isField(box) && box.contains(selection.anchorNode)));
    if (boxHasIt) {
      const range = !isField(box) && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
      const place = isField(box) ? { value: box.value, start: box.selectionStart, end: box.selectionEnd, text: inBox } : { range, text: String(range ?? '') };
      (globalThis.nextflowBoxes ??= new Map()).set(input.id, { element: box, ...place });
    }
    return { text, box: Boolean(boxHasIt) };
  }

  if (action === 'focus') {
    const active = activeElement();
    if (isBox(active)) return 'box';
    if (active instanceof HTMLIFrameElement || active instanceof HTMLFrameElement) return 'frame';
    const noText = ['button', 'submit', 'reset', 'checkbox', 'radio', 'image'];
    return active instanceof HTMLInputElement && !noText.includes(active.type) ? 'other' : 'none';
  }

  // ── insert ──
  // The box the cursor is in now. Many pages keep it there while the panel is
  // used; on the others, the box the text came from.
  const active = activeElement();
  const saved = globalThis.nextflowBoxes?.get(input.id);
  if (active instanceof HTMLInputElement && !isBox(active)) return { problem: 'wrong-type' };
  const box = isBox(active) ? active : saved?.element;
  if (!box) return { problem: 'no-box' };
  if (!box.isConnected || !isBox(box)) return { problem: 'changed' };
  if (box.disabled || box.readOnly || box.ariaReadOnly === 'true' || box.ariaDisabled === 'true') return { problem: 'read-only' };

  const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const back = box !== active; // the selection has to be put back as well
  const text = input.text.replace(/\r\n?/g, '\n');
  // What typing the text would do. It keeps the page's undo, and tells the page
  // the same things as real typing, so frameworks such as React notice it. It
  // never presses a key, so nothing can be sent, and HTML stays text.
  const type = (value) => {
    try {
      return document.execCommand('insertText', false, value);
    } catch {
      return false; // not an HTML document
    }
  };

  if (isField(box)) {
    const oneLine = box instanceof HTMLInputElement;
    const value = oneLine ? text.trim().replace(/\s*\n\s*/g, ' ') : text;
    if (box.type === 'number' && !(value && Number.isFinite(Number(value)))) return { problem: 'not-a-number' };
    if (back && saved.start !== null) {
      const same = saved.text ? box.value.slice(saved.start, saved.end) === saved.text : box.value === saved.value;
      if (!same) return { problem: 'changed' };
    }
    const before = box.value;
    // Email and number boxes don't tell where the cursor is: they hold one value, which is replaced.
    const whole = box.selectionStart === null;
    const start = whole ? 0 : back ? saved.start : box.selectionStart;
    const end = whole ? before.length : back ? saved.end : box.selectionEnd;
    const expected = before.slice(0, start) + value + before.slice(end);
    if (box.maxLength >= 0 && expected.length > box.maxLength) return { problem: 'too-long', max: box.maxLength };

    box.focus();
    if (whole) box.select();
    else box.setSelectionRange(start, end);
    type(value);
    await settle(50);
    let undo = true;
    if (box.isConnected && box.value === before && before !== expected) {
      // Past any setter the page's framework put on the box, then the event it listens for.
      const kind = oneLine ? HTMLInputElement : HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(kind.prototype, 'value').set.call(box, expected);
      box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
      undo = false;
      await settle(50);
    }
    // The page may have formatted it, or put the old value back.
    const arrived = box.isConnected && (box.value === expected || (box.value !== before && squish(box.value).includes(squish(value))));
    return arrived ? { done: true, undo, joined: value !== text.trim() && oneLine } : { problem: 'refused' };
  }

  const selection = box.getRootNode().getSelection?.() ?? document.getSelection();
  if (back) {
    if (!saved.range || !box.contains(saved.range.startContainer) || String(saved.range) !== saved.text) return { problem: 'changed' };
    box.focus();
    selection.removeAllRanges();
    selection.addRange(saved.range);
    await settle(150); // editors notice a new selection a moment later
  } else if (!selection.rangeCount || !box.contains(selection.anchorNode)) {
    selection.selectAllChildren(box);
    selection.collapseToEnd();
  }
  const count = (whole) => squish(whole).split(squish(text)).length - 1;
  const expected = count(box.innerText) - count(String(selection)) + 1;
  // Editors such as Slate, Lexical and Draft.js keep their own copy of the
  // text, which typing by command gets past. They all take a paste (as plain
  // text). When nothing on the page takes it, it is an ordinary editable area.
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  const taken = !box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true, composed: true }));
  if (!taken) type(text);
  await settle(150); // some editors draw the change a moment later
  return box.isConnected && count(box.innerText) >= expected ? { done: true, undo: true } : { problem: 'refused' };
}

const originOf = (url) => {
  try {
    const { origin, protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' ? origin : null;
  } catch {
    return null;
  }
};

// Chrome's question for one website. False when the person says no, and for
// websites without a secure connection, which the extension never asks for.
const allowSite = (origin) => chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);

// The text the right-click menu was opened on, exactly as it is on the page.
// `info` and `tab` come from Chrome. Without access to the page there is only
// Chrome's own version of the text, which has no line breaks. `problem` says why:
//   frame      the text is in a part of the page that comes from another website
//   protected  Chrome does not let extensions read this page
export async function readClickedText(info, tab) {
  const fallback = info.selectionText ?? '';
  const frameId = info.frameId ?? 0;
  const target = { id: crypto.randomUUID(), tabId: tab?.id, frameId, title: tab?.title, origin: originOf(info.frameUrl ?? info.pageUrl ?? tab?.url), box: Boolean(info.editable) };
  if (!(tab?.id >= 0)) return { text: fallback, target: null, problem: fallback ? 'protected' : null };
  return read(target, fallback);
}

// Asks for access to the website the text comes from, then reads it again.
// Call it from a click: Chrome shows a question.
export async function readAgainWithAccess({ text, target }) {
  if (!(await allowSite(target.origin))) return null;
  const again = await read(target, text);
  return again.problem ? null : again;
}

async function read(target, fallback) {
  try {
    const [{ result, documentId }] = await chrome.scripting.executeScript({
      target: { tabId: target.tabId, frameIds: [target.frameId] },
      func: inPage,
      args: ['read', { id: target.id, selectionText: fallback }],
      injectImmediately: true,
    });
    // Some pages, such as the PDF viewer, show text a script can't see.
    const exact = Boolean(result.text) || !fallback;
    return { text: cut(exact ? result.text : fallback, MAX_TEXT), target: { ...target, documentId, box: result.box }, problem: exact ? null : 'protected' };
  } catch {
    return { text: cut(fallback, MAX_TEXT), target, problem: target.frameId !== 0 && target.origin ? 'frame' : 'protected' };
  }
}

// The text selected on the page in front, for the button in the form.
export async function readSelectedText() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const id = crypto.randomUUID();
  let frames;
  try {
    frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: inPage, args: ['read', { id }], injectImmediately: true });
  } catch (error) {
    throw new Error(
      needsAccess(error)
        ? "Chrome doesn't let NextFlow read this page yet. Click the NextFlow icon in Chrome's toolbar, then try again."
        : "Chrome doesn't let extensions read this page. Copy the text and paste it here."
    );
  }
  const frame = frames.find(({ result }) => result?.text);
  if (!frame) throw new Error('Select some text on the page first. If you did, right-click it and choose NextFlow.');
  const target = { id, tabId: tab.id, frameId: frame.frameId, documentId: frame.documentId, title: tab.title, origin: null, box: frame.result.box };
  return { text: cut(frame.result.text, MAX_TEXT), target, problem: null };
}

// Access comes with a click on the icon, except on pages Chrome protects.
const needsAccess = (error) => /must request permission|Cannot access contents/.test(error.message);

// ── Pictures ───────────────────────────────────────────────────────────────

// Runs inside the page, where a picture can be read that needs the person's
// sign-in or was made by the page itself. Returns a data: URL, or null when the
// website the picture comes from does not let the page read it.
async function pictureInPage(src) {
  const toData = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  // The copy the page shows, or else a fresh one: a kept copy may lack the permission to read it.
  for (const cache of ['force-cache', 'no-store']) {
    try {
      const response = await fetch(src, { cache, signal: AbortSignal.timeout(10_000) });
      const blob = await response.blob();
      if (response.ok && blob.size > 0 && !blob.type.startsWith('text/html')) return await toData(blob);
    } catch {
      // Tried another way below.
    }
  }
  // Pages can throw an address away once the picture is shown. The picture on the page is still there.
  const image = [...document.images].find((item) => item.currentSrc === src || item.src === src);
  if (!image?.naturalWidth) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return null; // from another website
  }
}

function pictureName(url) {
  const name = url.startsWith('http') ? new URL(url).pathname.split('/').pop() : '';
  return /^[\w.%-]{1,100}$/.test(name) ? name : 'picture';
}

/** The picture can only be read when the person allows access to the website at `origin`. */
export class NeedsAccess extends Error {
  constructor(origin) {
    super(`${new URL(origin).host} does not share this picture with other pages.`);
    this.origin = origin;
  }
}
const OTHER_WAY = 'Take a screenshot of it and paste that here.';

// `picture`: { url, tabId, frameId }, where tabId and frameId say which page shows it.
export async function readPicture({ url, tabId, frameId = 0 }) {
  if (tabId >= 0 && !url.startsWith('data:')) {
    // Fails for a page or a frame the extension has no access to.
    const [found] = await chrome.scripting
      .executeScript({ target: { tabId, frameIds: [frameId] }, func: pictureInPage, args: [url], injectImmediately: true })
      .catch(() => []);
    if (found?.result) return dataToFile(found.result, url);
  }
  if (url.startsWith('data:')) return dataToFile(url, url);
  const origin = originOf(url);
  if (!origin) throw new Error(`This picture can't be read. ${OTHER_WAY}`);
  if (!(await chrome.permissions.contains({ origins: [`${origin}/*`] }))) throw new NeedsAccess(origin);
  return fetchPicture(url);
}

async function dataToFile(data, url) {
  const blob = await (await fetch(data)).blob();
  return new File([blob], pictureName(url), { type: blob.type });
}

// Asks for access to the website of the picture, then gets it. Call it from a click.
export async function readPictureWithAccess({ url }) {
  const origin = originOf(url);
  if (!(await allowSite(origin))) throw new Error(`Without access to ${new URL(origin).host} the picture can't be read. ${OTHER_WAY}`);
  return fetchPicture(url);
}

async function fetchPicture(url) {
  try {
    const response = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(30_000) });
    const blob = await response.blob();
    if (response.ok && blob.size > 0 && !blob.type.startsWith('text/html')) return new File([blob], pictureName(url), { type: blob.type });
  } catch {
    // Told below.
  }
  throw new Error(`${new URL(url).host} did not hand over this picture. ${OTHER_WAY}`);
}

// ── Putting an answer back ─────────────────────────────────────────────────

const PROBLEMS = {
  'no-box': 'Click in the box on the page where the text should go, then press Insert again.',
  'wrong-type': "This box doesn't take text. Click in another one, or use Copy.",
  'read-only': "The page doesn't let anyone change this box. Use Copy instead.",
  'not-a-number': 'This box takes only a number. Click in another one, or use Copy.',
  changed: 'The page has changed since you picked the text. Click where the answer should go, then press Insert again.',
  refused: 'The page did not take the text. Use Copy and paste it yourself.',
};

// Puts text in the page in front, at the cursor: in the box the person is in
// now, or else the box the text came from (`target`). Returns what to tell
// them. Throws an Error that says what to do when it did not work.
// Call it from a click: Chrome may have to ask for access.
export async function insertIntoPage(text, target) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const moved = target && target.tabId !== tab.id;
  const input = { id: target?.id, text };
  let frames;
  try {
    frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: inPage, args: ['focus', {}], injectImmediately: true });
  } catch (error) {
    if (!needsAccess(error)) throw new Error("Chrome doesn't let extensions change this page. Use Copy instead.");
    throw new Error(
      `${moved ? `You are on another page now. Go back to “${target.title}”, or to insert it here, click` : 'Click'} the NextFlow icon in Chrome's toolbar, click in the box, then press Insert again.`
    );
  }
  const holding = (what) => frames.find((frame) => frame.result === what);
  const focused = holding('box') ?? holding('other');
  if (focused) return outcome(await insertAt(tab.id, { documentIds: [focused.documentId] }, input));
  if (moved || !target?.box) {
    if (holding('frame')) throw new Error('This box is in a part of the page that comes from another website. Right-click in it and choose NextFlow, or use Copy.');
    throw new Error(moved ? `You are on another page now. Go back to “${target.title}”, or click in a box here, then press Insert again.` : PROBLEMS['no-box']);
  }
  const place = target.documentId ? { documentIds: [target.documentId] } : { frameIds: [target.frameId] };
  try {
    return outcome(await insertAt(tab.id, place, input));
  } catch (error) {
    if (/^No (document|frame)/.test(error.message)) throw new Error(PROBLEMS.changed);
    if (!needsAccess(error) || !target.origin) throw error;
    // The box is in a frame of another website.
    if (!(await allowSite(target.origin))) {
      throw new Error(`Without access to ${new URL(target.origin).host} the text can't be inserted. Use Copy instead.`);
    }
    return outcome(await insertAt(tab.id, place, input));
  }
}

async function insertAt(tabId, place, input) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId, ...place }, func: inPage, args: ['insert', input], injectImmediately: true });
  return result ?? { problem: 'refused' };
}

function outcome({ problem, max, undo, joined }) {
  if (problem === 'too-long') throw new Error(`This box takes at most ${max.toLocaleString()} characters, so nothing was inserted. Use Copy instead.`);
  if (problem) throw new Error(PROBLEMS[problem]);
  return `Inserted.${joined ? ' The box has one line, so line breaks became spaces.' : ''}${undo ? ' To take it back, undo on the page.' : ''}`;
}
