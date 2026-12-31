import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { REWRITER, field, tool } from './fake-nextflow';
import { menuItems, toolOf } from '../chrome-extension/menu.js';

const ARTICLE = `<!doctype html><title>An article</title>
<p id="one">First line</p><p id="two">Second &lt;b&gt;line&lt;/b&gt;</p>
<textarea id="box" rows="4">Dear Ann,
see you   on Monday.
Bye</textarea>
<div id="rich" contenteditable><p>rich one</p><p>rich two</p></div>`;
const EXACT = 'First line\n\nSecond <b>line</b>';

const OTHER = tool('Other', [field('note', 'text')]);
const paragraph = (panel: Page) => panel.getByRole('textbox', { name: 'Paragraph', exact: true });
const selectArticle = (page: Page) =>
  page.evaluate(() => {
    const range = document.createRange();
    range.setStart(document.querySelector('#one')!.firstChild!, 0);
    range.setEnd(document.querySelector('#two')!.firstChild!, 18);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });

test.beforeEach(({ nextflow }) => {
  nextflow.pages['/article'] = ARTICLE;
});

test.describe('what is in the menu', () => {
  const settings = { baseUrl: 'https://x.test', apiKey: 'nfk_1', connectionId: '' };
  const titles = (apps: unknown, connection = settings, on = 'selection') =>
    menuItems(connection, apps as any).filter((item: any) => item.contexts.includes(on)).map((item: any) => item.title ?? '-');

  test('one item for each tool that takes text, and one to open the panel', () => {
    const photo = tool('Photo only', [field('photo', 'image')]);
    expect(titles([REWRITER, photo, OTHER])).toEqual(['NextFlow', 'Rewriter', 'Other', '-', 'Open NextFlow']);
    expect(titles([])).toEqual(['NextFlow', 'Open NextFlow']);
    expect(titles(null)).toEqual(['NextFlow', 'Open NextFlow']);
    expect(titles([REWRITER], { ...settings, apiKey: '' })).toEqual(['NextFlow', 'Connect NextFlow…']);
  });

  test('on a picture: the tools that take one', () => {
    const photo = tool('Photo only', [field('photo', 'image')]);
    const both = tool('Both', [field('note', 'text'), field('scan', 'file')]);
    const all = [REWRITER, photo, both];
    expect(titles(all, settings, 'image')).toEqual(['NextFlow', 'Photo only', 'Both', '-', 'Open NextFlow']);
    expect(titles(all, settings, 'editable')).toEqual(['NextFlow', 'Rewriter', 'Both', '-', 'Open NextFlow']);
    expect(titles([REWRITER], settings, 'image')).toEqual(['NextFlow', 'Open NextFlow']);
    const many = Array.from({ length: 21 }, (_, i) => tool(`Photo ${i}`, [field('photo', 'image')]));
    expect(titles([REWRITER, ...many], settings, 'image').at(-1)).toBe('All 21 tools…');
    expect(titles([REWRITER, ...many])).toEqual(['NextFlow', 'Rewriter', '-', 'Open NextFlow']);
    expect(menuItems(settings, all as any).filter((item: any) => item.title === 'Both')).toHaveLength(1);
  });

  test('many tools and unusual names', () => {
    const many = Array.from({ length: 45 }, (_, i) => tool(`Tool ${i}`, [field('note', 'text')]));
    expect(titles(many)).toHaveLength(23);
    expect(titles(many).at(-1)).toBe('All 45 tools…');
    expect(titles([tool('Profit & loss %s', [field('note', 'text')])])[1]).toBe('Profit && loss % s');
    expect(titles([tool('x'.repeat(90), [field('note', 'text')])])[1]).toHaveLength(60);
    expect(toolOf('tool:a:b')).toBe('a:b');
    expect(toolOf('open')).toBeNull();
  });

  test('Chrome really shows it, and it follows the published tools', async ({ extension, nextflow }) => {
    // Notes every change the extension makes, and what Chrome refuses.
    await extension.worker.evaluate(() => {
      const { chrome } = globalThis as any;
      const state = ((globalThis as any).menu = { titles: [] as string[], errors: [] as string[] });
      const { create, removeAll } = chrome.contextMenus;
      chrome.contextMenus.create = (item: any, done: () => void) =>
        create.call(chrome.contextMenus, item, () => {
          if (chrome.runtime.lastError) state.errors.push(chrome.runtime.lastError.message);
          else state.titles.push(item.title ?? '-');
          done();
        });
      chrome.contextMenus.removeAll = () => ((state.titles = []), removeAll.call(chrome.contextMenus));
    });
    const menu = () => extension.worker.evaluate(() => (globalThis as any).menu);
    // Right after connecting, before the panel was ever opened.
    await extension.connect('', '');
    await expect.poll(async () => (await menu()).titles).toEqual(['NextFlow', 'Connect NextFlow…']);
    await extension.connect(nextflow.url);
    await expect.poll(async () => (await menu()).titles).toEqual(['NextFlow', 'Rewriter', '-', 'Open NextFlow']);
    const panel = await extension.openPanel();

    nextflow.tools = [{ ...REWRITER, name: 'Rewrite it' }, OTHER];
    await panel.reload();
    await expect.poll(async () => (await menu()).titles).toEqual(['NextFlow', 'Rewrite it', 'Other', '-', 'Open NextFlow']);

    // Many changes at the same moment.
    await extension.worker.evaluate(async (apps) => {
      const { local } = (globalThis as any).chrome.storage;
      await Promise.all(Array.from({ length: 12 }, (_, i) => local.set({ apps: i % 2 ? apps : [] })));
    }, [OTHER]);
    await expect.poll(async () => (await menu()).titles).toEqual(['NextFlow', 'Other', '-', 'Open NextFlow']);

    nextflow.key = 'nfk_revoked';
    await panel.reload();
    await expect(panel.locator('#setup')).toContainText('did not accept');
    await expect.poll(async () => (await menu()).titles).toEqual(['NextFlow', 'Open NextFlow']);
    await extension.connect(nextflow.url, '');
    await expect.poll(async () => (await menu()).titles).toEqual(['NextFlow', 'Connect NextFlow…']);
    expect((await menu()).errors).toEqual([]);
  });
});

test.describe('choosing a tool', () => {
  test('fills in the exact text, with line breaks and without HTML', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    const page = await extension.openPage(`${nextflow.url}/article`);
    await selectArticle(page);
    await extension.chooseMenuItem(page, 'tool:rewriter');
    // The roomiest field, not the first one.
    await expect(paragraph(panel)).toHaveValue(EXACT);
    await expect(panel.getByRole('textbox', { name: 'Style', exact: true })).toHaveValue('');
    expect(await extension.worker.evaluate(() => (globalThis as any).chrome.storage.session.get(null))).toEqual({});
  });

  test('from a text box, an editable area and a one-line field', async ({ extension, nextflow }) => {
    nextflow.tools = [REWRITER, OTHER];
    const panel = await extension.openPanel();
    const page = await extension.openPage(`${nextflow.url}/article`);
    await page.locator('#box').evaluate((box: HTMLTextAreaElement) => (box.focus(), box.setSelectionRange(5, 32)));
    await extension.chooseMenuItem(page, 'tool:rewriter', { editable: true });
    await expect(paragraph(panel)).toHaveValue('Ann,\nsee you   on Monday.\nB');

    await page.locator('#rich').evaluate((rich) => ((rich as HTMLElement).focus(), getSelection()!.selectAllChildren(rich)));
    await extension.chooseMenuItem(page, 'tool:other', { editable: true });
    // Line breaks stay in a one-line field too.
    await expect(panel.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('rich one\n\nrich two');
  });

  test('from a frame of the same website', async ({ extension, nextflow }) => {
    nextflow.pages['/frame'] = `<iframe src="/article" width="600" height="400"></iframe>`;
    const panel = await extension.openPanel();
    const page = await extension.openPage(`${nextflow.url}/frame`);
    const frameUrl = `${nextflow.url}/article`;
    await page.frameLocator('iframe').locator('#box').evaluate((box: HTMLTextAreaElement) => (box.focus(), box.setSelectionRange(0, 13)));
    await extension.chooseMenuItem(page, 'tool:rewriter', { frameUrl, editable: true });
    await expect(paragraph(panel)).toHaveValue('Dear Ann,\nsee');
  });

  test('a box keeping an old selection does not get in the way', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    const page = await extension.openPage(`${nextflow.url}/article`);
    await page.locator('#box').evaluate((box: HTMLTextAreaElement) => (box.focus(), box.setSelectionRange(0, 4)));
    await extension.worker.evaluate(async () => {
      const { chrome } = globalThis as any;
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      chrome.contextMenus.onClicked.dispatch({ menuItemId: 'tool:rewriter', frameId: 0, pageUrl: tab.url, selectionText: 'Dear', editable: true }, tab);
    });
    await expect(paragraph(panel)).toHaveValue('Dear');
  });

  test('works when the panel is still opening, and only once', async ({ extension, nextflow }) => {
    const page = await extension.openPage(`${nextflow.url}/article`);
    await selectArticle(page);
    await extension.chooseMenuItem(page, 'tool:rewriter');
    const panel = await extension.openPanel();
    await expect(paragraph(panel)).toHaveValue(EXACT);
    await panel.getByRole('button', { name: 'Clear the form' }).click();
    await panel.reload();
    await expect(panel.getByRole('button', { name: /^Rewriter/ })).toBeVisible();
    await expect(paragraph(panel)).toHaveCount(0);
  });

  test('waits for the list of tools when it is not there yet', async ({ extension, nextflow }) => {
    const page = await extension.openPage(`${nextflow.url}/article`);
    await selectArticle(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    nextflow.hook = async () => (await held, null);
    await extension.connect(nextflow.url); // nothing remembered from before
    const panel = await extension.openPanel();
    await extension.chooseMenuItem(page, 'tool:rewriter');
    await expect(panel.locator('#picked')).toContainText('First line');
    release();
    await expect(paragraph(panel)).toHaveValue(EXACT);
  });

  test('"All tools": the text waits until a tool is chosen', async ({ extension, nextflow }) => {
    nextflow.tools = [REWRITER, OTHER, tool('Photo only', [field('photo', 'image')])];
    const panel = await extension.openPanel();
    const page = await extension.openPage(`${nextflow.url}/article`);
    await selectArticle(page);
    await extension.chooseMenuItem(page, 'open');
    await expect(panel.locator('#picked')).toContainText('First line');
    await expect(panel.locator('#appList button')).toHaveCount(2);
    await panel.getByRole('button', { name: /^Other/ }).click();
    await expect(panel.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue(EXACT);
    await panel.getByRole('button', { name: 'Back' }).click();
    await expect(panel.locator('#picked')).toBeHidden();
    await expect(panel.locator('#appList button')).toHaveCount(3);
  });

  test('says so when the tool is gone', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    const page = await extension.openPage(`${nextflow.url}/article`);
    await selectArticle(page);
    await extension.chooseMenuItem(page, 'tool:removed');
    await expect(panel.getByRole('alert')).toContainText('no longer published');
    await panel.getByRole('button', { name: /^Rewriter/ }).click();
    await expect(paragraph(panel)).toHaveValue(EXACT);
  });

  test('says when text was longer than the field allows', async ({ extension, nextflow }) => {
    nextflow.tools = [OTHER];
    nextflow.pages['/long'] = `<p>${'word '.repeat(600)}</p>`;
    const panel = await extension.openPanel();
    const page = await extension.openPage(`${nextflow.url}/long`);
    await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('p')!));
    await extension.chooseMenuItem(page, 'tool:other');
    await expect(panel.locator('#notice')).toContainText('longer than this box allows');
    expect((await panel.getByRole('textbox', { name: 'Note', exact: true }).inputValue()).length).toBe(2000);

    // Never half an emoji: the server can't store it, and the run would not start (BUG-23).
    nextflow.pages['/emoji'] = `<meta charset="utf-8"><p>${'x'.repeat(1999)}😀 and more</p>`;
    const other = await extension.openPage(`${nextflow.url}/emoji`);
    await other.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('p')!));
    await panel.getByRole('textbox', { name: 'Note', exact: true }).fill('');
    await extension.chooseMenuItem(other, 'tool:other');
    await expect(panel.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('x'.repeat(1999));
  });

  test('without a connection it leads to Connect, and the text is still there after that', async ({ extension, nextflow }) => {
    await extension.connect(nextflow.url, '');
    const panel = await extension.openPanel();
    const page = await extension.openPage(`${nextflow.url}/article`);
    await selectArticle(page);
    await extension.chooseMenuItem(page, 'open');
    await expect(panel.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
    await extension.connect(nextflow.url);
    await expect(panel.locator('#picked')).toContainText('First line');
  });
});

test.describe('nothing typed is lost', () => {
  test('asks before replacing typed text', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await panel.getByRole('button', { name: /^Rewriter/ }).click();
    await paragraph(panel).fill('typed by hand');
    const page = await extension.openPage(`${nextflow.url}/article`);
    await selectArticle(page);
    await extension.chooseMenuItem(page, 'tool:rewriter');
    await expect(panel.locator('#notice')).toContainText('“Paragraph” already has text you typed.');
    await expect(paragraph(panel)).toHaveValue('typed by hand');
    await panel.getByRole('button', { name: 'Keep what I typed' }).click();
    await expect(paragraph(panel)).toHaveValue('typed by hand');

    await extension.chooseMenuItem(page, 'tool:rewriter');
    await panel.getByRole('button', { name: 'Replace it with the selected text' }).click();
    await expect(paragraph(panel)).toHaveValue(EXACT);
    // Text from a page makes way for text from a page.
    await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('#one')!));
    await extension.chooseMenuItem(page, 'tool:rewriter');
    await expect(paragraph(panel)).toHaveValue('First line');
  });

  test('another half-filled form is kept, and that is said', async ({ extension, nextflow }) => {
    nextflow.tools = [REWRITER, OTHER];
    const panel = await extension.openPanel();
    await panel.getByRole('button', { name: /^Other/ }).click();
    await panel.getByRole('textbox', { name: 'Note', exact: true }).fill('half a note');
    const page = await extension.openPage(`${nextflow.url}/article`);
    await selectArticle(page);
    await extension.chooseMenuItem(page, 'tool:rewriter');
    await expect(paragraph(panel)).toHaveValue(EXACT);
    await expect(panel.locator('#notice')).toHaveText('What you typed in Other is kept.');
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: /^Other/ }).click();
    await expect(panel.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('half a note');
  });

  test('text that gave a result can be replaced, text of a failed run is asked about', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await panel.getByRole('button', { name: /^Rewriter/ }).click();
    await paragraph(panel).fill('typed and used');
    nextflow.nextRun = { status: 'failed', error: 'No luck.' };
    await panel.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(panel.locator('#runStatus')).toContainText('No luck.');
    const page = await extension.openPage(`${nextflow.url}/article`);
    await selectArticle(page);
    await extension.chooseMenuItem(page, 'tool:rewriter');
    await panel.getByRole('button', { name: 'Keep what I typed' }).click();
    await expect(paragraph(panel)).toHaveValue('typed and used');

    nextflow.nextRun = { status: 'success', result: 'fine' };
    await panel.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(panel.locator('#runStatus')).toHaveText('Done');
    await extension.chooseMenuItem(page, 'tool:rewriter');
    await expect(paragraph(panel)).toHaveValue(EXACT);
  });
});

test.describe('the extension as it ships, with only the access a click gives', () => {
  test.use({ strict: true });

  test('the button in the form needs a click on the icon first', async ({ extension, nextflow }) => {
    const page = await extension.openPage(`${nextflow.url}/article`);
    await extension.clickIcon(page);
    const panel = await extension.sidePanel();
    await panel.click('Rewriter');
    await selectArticle(page);
    await panel.click('Use text selected on the page for Paragraph');
    await expect.poll(() => panel.evaluate(`document.querySelector('[name=paragraph]').value`)).toBe(EXACT);

    // Another website in the same tab: Chrome took the access away.
    await page.goto(`${nextflow.otherSite}/article`);
    await page.locator('#box').selectText();
    await panel.click('Use text selected on the page for Paragraph');
    await expect.poll(() => panel.text()).toContain("Click the NextFlow icon in Chrome's toolbar, then try again.");
    await extension.clickIcon(page);
    await panel.click('Use text selected on the page for Paragraph');
    await expect.poll(() => panel.evaluate(`document.querySelector('[name=paragraph]').value`)).toContain('Dear Ann,\n');

    await page.goto('chrome://version');
    await panel.click('Use text selected on the page for Paragraph');
    await expect.poll(() => panel.text()).toContain("Chrome doesn't let extensions read this page.");
  });

  test('the menu on a protected page, and in a frame of another website', async ({ extension, nextflow }) => {
    const page = await extension.openPage(`${nextflow.url}/article`);
    await extension.clickIcon(page);
    const panel = await extension.sidePanel();
    nextflow.pages['/mixed'] = `<p>outside</p><iframe src="${nextflow.otherSite}/article" width="600" height="400"></iframe>`;
    await page.goto(`${nextflow.url}/mixed`);
    const frameUrl = `${nextflow.otherSite}/article`;
    await page.frameLocator('iframe').locator('#box').selectText();
    await extension.chooseMenuItem(page, 'tool:rewriter', { frameUrl, editable: true });
    await expect.poll(() => panel.evaluate(`document.querySelector('[name=paragraph]')?.value`)).toBe('Dear Ann, see you on Monday. Bye');
    expect(await panel.text()).toContain(`This text is part of ${new URL(frameUrl).host}`);
    expect(await panel.text()).toContain('Allow reading it');

    await page.goto('chrome://version');
    await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('#copyright') ?? document.body));
    await extension.chooseMenuItem(page, 'tool:rewriter');
    await expect.poll(() => panel.text()).toContain("Chrome doesn't let extensions read this page, so line breaks may be missing.");
  });
});
