// Reads the selected text from a web page. Only ever after a click: on the
// icon, in the right-click menu or in the panel. Nothing runs on pages by itself.

// More than any field takes; keeps a selected whole book out of the browser's storage.
const MAX_TEXT = 250_000;

// Runs inside the page, so it can use nothing from this file.
function inPage(action, input) {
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
    return { text, box: Boolean(boxHasIt) };
  }
}

const originOf = (url) => {
  try {
    const { origin, protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' ? origin : null;
  } catch {
    return null;
  }
};

// The text the right-click menu was opened on, exactly as it is on the page.
// `info` and `tab` come from Chrome. Without access to the page there is only
// Chrome's own version of the text, which has no line breaks. `problem` says why:
//   frame      the text is in a part of the page that comes from another website
//   protected  Chrome does not let extensions read this page
export async function readClickedText(info, tab) {
  const fallback = info.selectionText ?? '';
  const frameId = info.frameId ?? 0;
  const target = { tabId: tab?.id, frameId, title: tab?.title, origin: originOf(info.frameUrl ?? info.pageUrl ?? tab?.url), box: Boolean(info.editable) };
  if (!(tab?.id >= 0)) return { text: fallback, target: null, problem: fallback ? 'protected' : null };
  return read(target, fallback);
}

// Asks for access to the website the text comes from, then reads it again.
// Call it from a click: Chrome shows a question.
export async function readAgainWithAccess({ text, target }) {
  if (!(await chrome.permissions.request({ origins: [`${target.origin}/*`] }))) return null;
  const again = await read(target, text);
  return again.problem ? null : again;
}

async function read(target, fallback) {
  try {
    const [{ result, documentId }] = await chrome.scripting.executeScript({
      target: { tabId: target.tabId, frameIds: [target.frameId] },
      func: inPage,
      args: ['read', { selectionText: fallback }],
      injectImmediately: true,
    });
    // Some pages, such as the PDF viewer, show text a script can't see.
    const exact = Boolean(result.text) || !fallback;
    return { text: (exact ? result.text : fallback).slice(0, MAX_TEXT), target: { ...target, documentId, box: result.box }, problem: exact ? null : 'protected' };
  } catch {
    return { text: fallback.slice(0, MAX_TEXT), target, problem: target.frameId !== 0 && target.origin ? 'frame' : 'protected' };
  }
}

// The text selected on the page in front, for the button in the form.
export async function readSelectedText() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let frames;
  try {
    frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: inPage, args: ['read', {}], injectImmediately: true });
  } catch (error) {
    throw new Error(
      needsAccess(error)
        ? "Chrome doesn't let NextFlow read this page yet. Click the NextFlow icon in Chrome's toolbar, then try again."
        : "Chrome doesn't let extensions read this page. Copy the text and paste it here."
    );
  }
  const frame = frames.find(({ result }) => result?.text);
  if (!frame) throw new Error('Select some text on the page first. If you did, right-click it and choose NextFlow.');
  const target = { tabId: tab.id, frameId: frame.frameId, documentId: frame.documentId, title: tab.title, origin: null, box: frame.result.box };
  return { text: frame.result.text.slice(0, MAX_TEXT), target, problem: null };
}

// Access comes with a click on the icon, except on pages Chrome protects.
const needsAccess = (error) => /must request permission|Cannot access contents/.test(error.message);
