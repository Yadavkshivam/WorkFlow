import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { type Extension, expect, test } from './fixtures';
import type { FakeNextFlow } from './fake-nextflow';

const ANSWER = 'Better <b>text</b>\nline two';

const BOXES = `<!doctype html><title>Boxes</title>
<form onsubmit="window.sent = true; return false">
  <input id="line" value="one old three"><textarea id="area" rows="4">one old three</textarea>
  <div id="rich" contenteditable>one <i>old</i> three</div>
  <input id="readonly" value="old" readonly><textarea id="disabled" disabled>old</textarea>
  <input id="short" value="old" maxlength="10"><input id="secret" type="password" value="old">
  <input id="day" type="date"><input id="count" type="number" value="5"><input id="mail" type="email" value="old@x.test">
  <textarea id="refusing">old</textarea>
  <button>Send</button>
</form>
<p id="plain">just old text</p>
<script>
  window.keys = 0; addEventListener('keydown', () => window.keys++, true);
  refusing.addEventListener('input', () => { refusing.value = 'old'; });
</script>`;

/** The published React files, loaded without a build step. */
function reactPage() {
  const modules = path.resolve(__dirname, '../node_modules');
  const source = (file: string) => JSON.stringify(readFileSync(path.join(modules, file), 'utf8')).replaceAll('</script', '<\\/script');
  return `<!doctype html><div id="root"></div><script>
    const sources = {
      react: ${source('react/cjs/react.production.js')},
      scheduler: ${source('scheduler/cjs/scheduler.production.js')},
      'react-dom': ${source('react-dom/cjs/react-dom.production.js')},
      client: ${source('react-dom/cjs/react-dom-client.production.js')},
    };
    const loaded = {};
    const require = (name) => {
      if (!loaded[name]) { const module = { exports: {} }; loaded[name] = module; new Function('require', 'module', 'exports', 'process', sources[name])(require, module, module.exports, { env: {} }); }
      return loaded[name].exports;
    };
    const { createElement: h, useState } = require('react');
    function App() {
      const [line, setLine] = useState('one old three');
      const [area, setArea] = useState('one old three');
      return h('div', null,
        h('input', { id: 'line', value: line, onChange: (e) => setLine(e.target.value) }),
        h('textarea', { id: 'area', value: area, onChange: (e) => setArea(e.target.value) }),
        h('output', null, JSON.stringify([line, area])));
    }
    require('client').createRoot(root).render(h(App));
  </script>`;
}

const select = (page: Page, id: string, start = 4, end = 7) =>
  page.locator(id).evaluate((box: HTMLInputElement, [from, to]) => (box.focus(), box.setSelectionRange(from, to)), [start, end]);
const selectRich = (page: Page) => page.locator('#rich').evaluate((rich: HTMLElement) => (rich.focus(), getSelection()!.selectAllChildren(rich.querySelector('i')!)));

/** Right-click, choose the tool, press Run and wait for the answer. */
async function answerFor(extension: Extension, page: Page, options = {}) {
  const panel = await extension.openPanel();
  await extension.chooseMenuItem(page, 'tool:rewriter', { editable: true, ...options });
  const box = panel.getByRole('textbox', { name: 'Paragraph', exact: true });
  await expect(box).toBeVisible();
  if (!(await box.inputValue())) await box.fill('something');
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(panel.locator('#runStatus')).toHaveText('Done');
  return panel;
}
const insert = async (panel: Page) => {
  // A second press right after the first is ignored on purpose.
  await expect(panel.locator('#insertResult[data-busy]')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Insert', exact: true }).click();
};
const notice = (panel: Page) => panel.locator('#notice');
const problem = (panel: Page) => panel.getByRole('alert');

async function start(extension: Extension, nextflow: FakeNextFlow, page = BOXES) {
  nextflow.nextRun = { status: 'success', result: { rewritten: ANSWER } };
  nextflow.pages['/boxes'] = page;
  return extension.openPage(`${nextflow.url}/boxes`);
}

test('replaces the selected text in an input, a textarea and an editable area, and undo works', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow);
  await select(page, '#area');
  const panel = await answerFor(extension, page);
  await insert(panel);
  await expect(page.locator('#area')).toHaveValue(`one ${ANSWER} three`);
  await expect(notice(panel)).toHaveText('Inserted. To take it back, undo on the page.');
  await page.bringToFront();
  await page.keyboard.press('Control+z');
  await expect(page.locator('#area')).toHaveValue('one old three');

  await select(page, '#line');
  await insert(panel);
  await expect(page.locator('#line')).toHaveValue('one Better <b>text</b> line two three');
  await expect(notice(panel)).toContainText('line breaks became spaces');

  await selectRich(page);
  await insert(panel);
  await expect(notice(panel)).toContainText('Inserted');
  expect(await page.locator('#rich').evaluate((rich: HTMLElement) => rich.innerText)).toBe('one Better <b>text</b>\nline two three');
  await expect(page.locator('#rich b')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('#rich')).toHaveText('one old three');

  // Nothing was sent and no key was pressed (the two undos are the test's own).
  expect(await page.evaluate(() => [(window as any).sent, (window as any).keys])).toEqual([undefined, 4]);
});

test('puts it at the cursor when nothing is selected, and once on a double click', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow);
  await select(page, '#area', 3, 3);
  const panel = await answerFor(extension, page);
  await panel.getByRole('button', { name: 'Insert', exact: true }).dblclick();
  await expect(page.locator('#area')).toHaveValue(`one${ANSWER} old three`);
  await page.waitForTimeout(500);
  await expect(page.locator('#area')).toHaveValue(`one${ANSWER} old three`);
});

test('goes back to the box when the page let go of it', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow);
  await select(page, '#area');
  const panel = await answerFor(extension, page);
  await page.locator('#area').evaluate((box) => (box as HTMLElement).blur());
  await insert(panel);
  await expect(page.locator('#area')).toHaveValue(`one ${ANSWER} three`);

  await panel.close();
  await selectRich(page);
  const second = await answerFor(extension, page);
  await page.locator('#rich').evaluate((box: HTMLElement) => (box.blur(), getSelection()!.removeAllRanges()));
  await insert(second);
  await expect(notice(second)).toContainText('Inserted');
  await expect(page.locator('#rich')).toContainText('Better <b>text</b>');
  await expect(page.locator('#rich')).not.toContainText('old');
});

test('React notices it', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow, reactPage());
  await select(page, '#area');
  const panel = await answerFor(extension, page);
  await insert(panel);
  await expect(page.locator('output')).toHaveText(JSON.stringify(['one old three', `one ${ANSWER} three`]));
  await select(page, '#line');
  await insert(panel);
  await expect(page.locator('output')).toHaveText(JSON.stringify(['one Better <b>text</b> line two three', `one ${ANSWER} three`]));

  // Where typing by command is switched off, the value is set directly, and React still notices.
  await extension.worker.evaluate(async () => {
    const { chrome } = globalThis as any;
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => void (document.execCommand = () => false) });
  });
  await select(page, '#line', 0, 100);
  await insert(panel);
  await expect(notice(panel)).not.toContainText('undo');
  await expect(page.locator('output')).toHaveText(JSON.stringify(['Better <b>text</b> line two', `one ${ANSWER} three`]));
});

// Slate, Lexical, Draft.js, ProseMirror and Quill keep the text in a model of
// their own and draw the page from it. This is the smallest editor like that.
// (Tried by hand with those five; see DECISIONS.md.)
test('an editor with its own copy of the text gets it too, and a page that refuses pasting is not forced', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow, `<!doctype html>
    <div id="editor" contenteditable>one old three</div>
    <div id="strict" contenteditable onpaste="return false">old</div>
    <script>
      window.model = 'one old three';
      editor.addEventListener('paste', (event) => {
        event.preventDefault();
        const { startOffset: from, endOffset: to } = getSelection().getRangeAt(0);
        model = model.slice(0, from) + event.clipboardData.getData('text/plain') + model.slice(to);
        setTimeout(() => (editor.textContent = model), 20);
      });
    </script>`);
  await page.locator('#editor').evaluate((editor: HTMLElement) => {
    editor.focus();
    const range = document.createRange();
    range.setStart(editor.firstChild!, 4);
    range.setEnd(editor.firstChild!, 7);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  const panel = await answerFor(extension, page);
  await insert(panel);
  await expect(notice(panel)).toContainText('Inserted');
  expect(await page.evaluate(() => (window as any).model)).toBe(`one ${ANSWER} three`);

  await page.locator('#strict').focus();
  await insert(panel);
  await expect(problem(panel)).toContainText('did not take the text');
  await expect(page.locator('#strict')).toHaveText('old');
});

test('says why when it cannot be inserted, and changes nothing', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow);
  await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('#plain')!));
  const panel = await answerFor(extension, page, { editable: false });
  const attempt = async (id: string, message: string, value = 'old') => {
    await page.locator(id).focus();
    await insert(panel);
    await expect(problem(panel)).toContainText(message);
    await expect(page.locator(id)).toHaveValue(value);
    await expect(panel.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
  };
  await insert(panel);
  await expect(problem(panel)).toContainText('Click in the box on the page where the text should go');
  await attempt('#readonly', "doesn't let anyone change this box");
  await attempt('#short', 'takes at most 10 characters, so nothing was inserted');
  await attempt('#secret', "doesn't take text");
  await attempt('#day', "doesn't take text", '');
  await attempt('#count', 'takes only a number', '5');
  await attempt('#refusing', 'did not take the text');
});

test('a number goes in a number box and an address in an email box', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow);
  nextflow.nextRun = { status: 'success', result: { total: -20, address: 'ann@x.test' } };
  await page.locator('#count').focus();
  const panel = await answerFor(extension, page);
  await panel.getByRole('button', { name: 'Insert Total' }).click();
  await expect(page.locator('#count')).toHaveValue('-20');
  await page.locator('#mail').focus();
  await panel.getByRole('button', { name: 'Insert Address' }).click();
  await expect(page.locator('#mail')).toHaveValue('ann@x.test');
});

test('does not overwrite text that changed meanwhile', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow);
  await select(page, '#area');
  const panel = await answerFor(extension, page);
  await page.locator('#area').evaluate((box: HTMLTextAreaElement) => (box.blur(), (box.value = 'something else entirely')));
  await insert(panel);
  await expect(problem(panel)).toContainText('The page has changed');
  await expect(page.locator('#area')).toHaveValue('something else entirely');

  await page.locator('#area').evaluate((box) => box.remove());
  await insert(panel);
  await expect(problem(panel)).toContainText('The page has changed');

  await page.reload();
  await insert(panel);
  await expect(problem(panel)).toContainText('The page has changed');
  await expect(page.locator('#area')).toHaveValue('one old three');
});

test('on another tab it goes to the box in front, or says so', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow);
  await select(page, '#area');
  const panel = await answerFor(extension, page);
  const other = await extension.openPage(`${nextflow.url}/boxes`);
  await other.bringToFront();
  await insert(panel);
  await expect(problem(panel)).toContainText('You are on another page now. Go back to “Boxes”');
  await expect(page.locator('#area')).toHaveValue('one old three');
  await select(other, '#area');
  await insert(panel);
  await expect(other.locator('#area')).toHaveValue(`one ${ANSWER} three`);
  await expect(page.locator('#area')).toHaveValue('one old three');
});

for (const [name, siteOf] of [['the same', (server: FakeNextFlow) => server.url], ['another', (server: FakeNextFlow) => server.otherSite]] as const) {
  test(`in a frame of ${name} website, also after the page let go of the box`, async ({ extension, nextflow }) => {
    await start(extension, nextflow);
    const frameUrl = `${siteOf(nextflow)}/boxes`;
    nextflow.pages['/frame'] = `<title>Outer</title><textarea>outer</textarea><iframe src="${frameUrl}" width="700" height="500"></iframe>`;
    const page = await extension.openPage(`${nextflow.url}/frame`);
    const area = page.frameLocator('iframe').locator('#area');
    await area.click();
    await area.evaluate((box: HTMLTextAreaElement) => box.setSelectionRange(4, 7));
    const panel = await answerFor(extension, page, { frameUrl });
    await insert(panel);
    await expect(area).toHaveValue(`one ${ANSWER} three`);

    await area.evaluate((box: HTMLTextAreaElement) => box.setSelectionRange(0, 3));
    await extension.chooseMenuItem(page, 'tool:rewriter', { frameUrl, editable: true });
    await panel.getByRole('button', { name: 'Run', exact: true }).click();
    await area.evaluate((box: HTMLTextAreaElement) => box.blur());
    await insert(panel);
    await expect(area).toHaveValue(`${ANSWER} ${ANSWER} three`);
    await expect(page.locator('textarea')).toHaveValue('outer');
  });
}

test('an answer with several fields: copy or insert each one', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow);
  nextflow.nextRun = { status: 'success', result: { subject: 'Hello', points: ['a', 'b'], checked: true } };
  await extension.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await select(page, '#area');
  const panel = await answerFor(extension, page);
  await panel.getByRole('button', { name: 'Insert Points' }).click();
  await expect(page.locator('#area')).toHaveValue('one a\nb three');
  await panel.bringToFront();
  await panel.getByRole('button', { name: 'Copy Subject' }).click();
  expect(await panel.evaluate(() => navigator.clipboard.readText())).toBe('Hello');
  await panel.getByRole('button', { name: 'Copy all' }).click();
  await expect(panel.getByRole('button', { name: 'Copied' })).toBeVisible();
  await expect(notice(panel)).toHaveText('Copied.');
  expect(await panel.evaluate(() => navigator.clipboard.readText())).toBe('Subject: Hello\nPoints:\na\nb\nChecked: Yes');
});

test('an answer from Results still goes to the cursor after a browser restart', async ({ extension, nextflow }) => {
  const page = await start(extension, nextflow);
  await select(page, '#area');
  await (await answerFor(extension, page)).close();
  await extension.restartBrowser();
  const again = await extension.openPage(`${nextflow.url}/boxes`);
  const panel = await extension.openPanel();
  await panel.getByRole('button', { name: 'Results' }).click();
  await panel.locator('#runList button').click();
  await again.bringToFront();
  await insert(panel);
  await expect(problem(panel)).toBeVisible();
  await select(again, '#area');
  await insert(panel);
  await expect(again.locator('#area')).toHaveValue(`one ${ANSWER} three`);
});

test.describe('the extension as it ships', () => {
  test.use({ strict: true });

  test('inserts with the access of a click, and explains when Chrome took it away', async ({ extension, nextflow }) => {
    const page = await start(extension, nextflow);
    await extension.clickIcon(page);
    const panel = await extension.sidePanel();
    await select(page, '#area');
    await extension.chooseMenuItem(page, 'tool:rewriter', { editable: true });
    await panel.click('Run');
    await panel.click('Insert');
    await expect(page.locator('#area')).toHaveValue(`one ${ANSWER} three`);

    await page.goto(`${nextflow.otherSite}/boxes`);
    await select(page, '#area');
    await panel.click('Insert');
    await expect.poll(() => panel.text()).toContain("Click the NextFlow icon in Chrome's toolbar, click in the box, then press Insert again.");
    await extension.clickIcon(page);
    await panel.click('Insert');
    await expect(page.locator('#area')).toHaveValue(`one ${ANSWER} three`);

    await page.goto('chrome://version');
    await panel.click('Insert');
    await expect.poll(() => panel.text()).toContain("Chrome doesn't let extensions change this page.");
  });
});
