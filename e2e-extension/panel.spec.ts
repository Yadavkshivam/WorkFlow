import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { FakeNextFlow, REWRITER, field, tool } from './fake-nextflow';

async function fillRewriter(panel: Page, text = 'my text') {
  await panel.getByRole('button', { name: /^Rewriter/ }).click();
  await panel.getByRole('textbox', { name: 'Paragraph', exact: true }).fill(text);
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const run = (panel: Page) => panel.getByRole('button', { name: 'Run', exact: true });
const status = (panel: Page) => panel.locator('#runStatus');

test.describe('the panel', () => {
  test.describe('as it ships', () => {
    test.use({ strict: true, connected: false });

    test('a click on the icon opens the real side panel, which stays open on other tabs and pages', async ({ extension, nextflow }) => {
      const page = await extension.context.newPage();
      await page.goto(`${nextflow.url}/first`);
      await extension.clickIcon(page);
      const panel = await extension.sidePanel();
      await expect.poll(() => panel.text()).toContain('Connect NextFlow to use your tools');

      await panel.evaluate('window.stillTheSamePanel = true');
      await page.goto(`${nextflow.url}/second`);
      const other = await extension.context.newPage();
      await other.goto(`${nextflow.url}/third`);
      expect(await (await extension.sidePanel()).evaluate('window.stillTheSamePanel')).toBe(true);
      // Clicking again must not start it over.
      await extension.clickIcon(other);
      expect(await (await extension.sidePanel()).evaluate('window.stillTheSamePanel')).toBe(true);
    });

    test('asks only for the permissions it needs', async ({ extension }) => {
      const manifest = await extension.worker.evaluate(() => (globalThis as any).chrome.runtime.getManifest());
      expect(manifest.host_permissions).toBeUndefined();
      expect(manifest.content_scripts).toBeUndefined();
    });
  });

  test('runs a tool and shows the result as text', async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'success', result: { zeta: '<img src=x onerror=alert(1)>', alpha: ['one', 'two'], total: -20 } };
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toHaveText('Done');
    await expect(panel.locator('#result')).toContainText('<img src=x onerror=alert(1)>');
    await expect(panel.locator('#result img')).toHaveCount(0);
    // In the order NextFlow sent them, also when read back from the browser's storage.
    await expect(panel.locator('#result dt')).toHaveText(['Zeta', 'Alpha', 'Total']);
    expect(nextflow.runs[0].inputs).toEqual({ style: '', paragraph: 'my text' });
  });

  test('shows a required field that is empty, and what the server refuses, at the field', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await panel.getByRole('button', { name: /^Rewriter/ }).click();
    await run(panel).click();
    await expect(panel.getByText('This field is required.')).toBeVisible();
    await expect(panel.getByRole('textbox', { name: 'Paragraph', exact: true })).toBeFocused();
    expect(nextflow.posts()).toBe(0);

    await panel.getByRole('textbox', { name: 'Paragraph', exact: true }).fill('REFUSE');
    await run(panel).click();
    await expect(panel.getByText('NextFlow refused this.')).toBeVisible();
    await expect(panel.getByRole('textbox', { name: 'Paragraph', exact: true })).toHaveValue('REFUSE');
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: 'Results' }).click();
    await expect(panel.getByText('Nothing here yet')).toBeVisible();
  });

  test('sends every kind of field', async ({ extension, nextflow }) => {
    nextflow.tools = [
      tool('Everything', [
        field('text', 'text'), field('long', 'long_text'), field('list', 'list'), field('number', 'number'), field('date', 'date'),
        field('check', 'checkbox'), field('pick', 'dropdown', { options: ['A', 'B'] }), field('photo', 'image'), field('doc', 'file'),
      ]),
    ];
    const panel = await extension.openPanel();
    await panel.getByRole('button', { name: /^Everything/ }).click();
    await panel.getByLabel('Text', { exact: true }).fill('a');
    await panel.getByLabel('Long', { exact: true }).fill('b\nc');
    await panel.getByLabel('List', { exact: true }).fill('one\n\n two ');
    await panel.getByLabel('Number', { exact: true }).fill('-1.5');
    await panel.getByLabel('Date', { exact: true }).fill('2026-12-31');
    await panel.getByLabel('Check', { exact: true }).check();
    await panel.getByLabel('Pick', { exact: true }).selectOption('B');
    await panel.getByLabel('Photo', { exact: true }).setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PNG });
    await panel.getByLabel('Doc', { exact: true }).setInputFiles({ name: 'd.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') });
    await run(panel).click();
    await expect(status(panel)).toHaveText('Done');
    expect(nextflow.runs[0].inputs).toEqual({
      text: 'a', long: 'b\nc', list: ['one', 'two'], number: '-1.5', date: '2026-12-31', check: true, pick: 'B',
      photo: expect.stringMatching(/^data:image\/png;base64,iVBOR/), doc: 'notes',
    });
    // The photo is not kept once NextFlow has it.
    await expect.poll(() => panel.evaluate(async () => (await (await caches.open('unconfirmed-starts')).keys()).length)).toBe(0);
    expect(JSON.stringify(await extension.storage('runs'))).not.toContain('base64');
  });

  test('keeps what was typed when going to another tool and back', async ({ extension, nextflow }) => {
    nextflow.tools = [REWRITER, tool('Other', [field('note', 'text')])];
    const panel = await extension.openPanel();
    await fillRewriter(panel, 'half finished');
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: /^Other/ }).click();
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: /^Rewriter/ }).click();
    await expect(panel.getByRole('textbox', { name: 'Paragraph', exact: true })).toHaveValue('half finished');
  });

  test('follows a tool that is published again with other fields', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await fillRewriter(panel, 'keep me');
    nextflow.tools = [{ ...REWRITER, version: 2, fields: [REWRITER.fields[1], field('tone', 'text')] }];
    const other = await extension.openPanel(); // its fresh list reaches the first panel too
    await expect.poll(async () => (await extension.storage('apps'))[0].version).toBe(2);
    await other.close();
    await expect(panel.getByLabel('Tone', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('Style', { exact: true })).toHaveCount(0);
    await expect(panel.getByRole('textbox', { name: 'Paragraph', exact: true })).toHaveValue('keep me');
  });
});

test.describe('one press is one run', () => {
  test('double click', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).dblclick();
    await expect(status(panel)).toHaveText('Done');
    // Two clicks in the same instant, faster than any person.
    await panel.getByRole('button', { name: 'Run again' }).click();
    await run(panel).evaluate((button: HTMLButtonElement) => (button.click(), button.click()));
    await expect.poll(() => nextflow.runs.length).toBe(2);
    await expect(panel.locator('#runView')).toBeVisible();
    await expect(status(panel)).toHaveText('Done');
    await panel.waitForTimeout(1000); // time for a second one to show up, if there were one
    expect(nextflow.posts()).toBe(2);
  });

  test('the answer to the start is lost', async ({ extension, nextflow }) => {
    let lost = 0;
    nextflow.hook = (req) => (req.method === 'POST' && lost++ < 2 ? 'drop-after' : null);
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toContainText('Could not reach');
    await expect(status(panel)).toHaveText('Done');
    expect(nextflow.posts()).toBe(3);
    expect(nextflow.runs).toHaveLength(1);
  });

  test('the panel is closed before the start was confirmed', async ({ extension, nextflow }) => {
    nextflow.hook = (req) => (req.method === 'POST' ? 'drop-after' : null);
    const panel = await extension.openPanel();
    // Keys in an order that a browser store would change: the repeat must be the same letter for letter.
    await fillRewriter(panel, 'नमस्ते "quoted"\nline two');
    await run(panel).click();
    await expect.poll(() => nextflow.posts()).toBeGreaterThan(0);
    await panel.close();
    nextflow.hook = () => null;

    const again = await extension.openPanel();
    await expect(status(again)).toHaveText('Done');
    expect(nextflow.runs).toHaveLength(1);
    expect(nextflow.runs[0].inputs.paragraph).toBe('नमस्ते "quoted"\nline two');
  });

  test('two panels are open while the start is repeated', async ({ extension, nextflow }) => {
    nextflow.hook = (req) => (req.method === 'POST' ? 'drop' : null);
    const first = await extension.openPanel();
    const second = await extension.openPanel();
    await fillRewriter(first);
    await run(first).click();
    await expect.poll(() => nextflow.posts()).toBeGreaterThan(0);
    nextflow.hook = () => null;
    await expect(status(first)).toHaveText('Done');
    await second.getByRole('button', { name: /^Results/ }).click();
    await expect(second.locator('#runList')).toContainText('Done');
    expect(nextflow.runs).toHaveLength(1);
  });

  test('another panel takes over when the one that started it is closed', async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'running' };
    const first = await extension.openPanel();
    const second = await extension.openPanel();
    await fillRewriter(first);
    await run(first).click();
    await expect(status(first)).toHaveText('Running…');
    await first.close();
    Object.assign(nextflow.runs[0], { status: 'success', result: 'finished later' });
    await second.getByRole('button', { name: /^Results/ }).click();
    await expect(second.locator('#runList')).toContainText('Done', { timeout: 20_000 });
    expect(nextflow.runs).toHaveLength(1);
  });

  test('a start that is too old to repeat safely is not repeated', async ({ extension, nextflow }) => {
    await extension.worker.evaluate(async (connectionId) => {
      await (await caches.open('unconfirmed-starts')).put('https://unconfirmed-start.invalid/old', new Response('{"inputs":{"paragraph":"x"}}'));
      const runs = [{ id: 'old', connectionId, slug: 'rewriter', name: 'Rewriter', status: 'starting', createdAt: Date.now() - 24 * 60 * 60 * 1000 }];
      await (globalThis as any).chrome.storage.local.set({ runs });
    }, await extension.storage('connectionId'));
    const panel = await extension.openPanel();
    await expect(status(panel)).toContainText('It is not known whether this run started');
    expect(nextflow.posts()).toBe(0);
  });
});

test.describe('a run is never lost', () => {
  test('closing and reopening shows it going on, then the result', async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'running' };
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toHaveText('Running…');
    await panel.close();

    const again = await extension.openPanel();
    await expect(status(again)).toHaveText('Running…');
    Object.assign(nextflow.runs[0], { status: 'success', result: { rewritten: 'worth waiting for' } });
    await expect(again.locator('#result')).toContainText('worth waiting for');
  });

  test('restarting the browser too', async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'running' };
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toHaveText('Running…');
    await extension.restartBrowser();
    const again = await extension.openPanel();
    await expect(status(again)).toHaveText('Running…');
    Object.assign(nextflow.runs[0], { status: 'success', result: 'still here' });
    await expect(again.locator('#result')).toContainText('still here');
    expect(nextflow.runs).toHaveLength(1);
  });

  test('a lost connection while waiting is waited out', async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'running' };
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toHaveText('Running…');
    const port = nextflow.port;
    await nextflow.close();
    await expect(status(panel)).toContainText('Could not reach');
    await expect(status(panel)).toContainText('Still trying');

    const back = new FakeNextFlow();
    back.runs = nextflow.runs.map((item) => ({ ...item, status: 'success', result: 'back again' }));
    await back.listen(port);
    await expect(panel.locator('#result')).toContainText('back again', { timeout: 20_000 });
    await back.close();
  });

  test('says when there is no internet, and goes on by itself when it is back', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await extension.context.setOffline(true);
    await run(panel).click();
    await expect(status(panel)).toContainText('There is no internet connection. Still trying');
    expect(nextflow.runs).toHaveLength(0);
    await extension.context.setOffline(false);
    await expect(status(panel)).toHaveText('Done');
    expect(nextflow.runs).toHaveLength(1);
  });

  test('a Wi-Fi sign-in page in between does not end the run', async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'running' };
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toHaveText('Running…');
    nextflow.hook = () => ({ status: 200, body: '<h1>Sign in to this Wi-Fi</h1>' });
    await expect(status(panel)).toContainText('answered, but not like NextFlow does');
    Object.assign(nextflow.runs[0], { status: 'success', result: 'done' });
    nextflow.hook = () => null;
    await expect(status(panel)).toHaveText('Done', { timeout: 20_000 });
  });

  test('approval: says who it waits for, and shows the result after that', async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'waiting', waitingFor: ['Check the letter'] };
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toContainText('Waiting for a person to approve it in NextFlow: Check the letter.');
    Object.assign(nextflow.runs[0], { status: 'success', result: 'approved text', waitingFor: [] });
    await expect(panel.locator('#result')).toContainText('approved text', { timeout: 25_000 });
  });

  test('keeps the last 20 results, which can be opened, deleted and cleared', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    for (let i = 1; i <= 21; i += 1) {
      nextflow.nextRun = { status: 'success', result: `answer ${i}` };
      await run(panel).click();
      await expect(panel.locator('#result')).toHaveText(`answer ${i}`);
      await panel.getByRole('button', { name: 'Run again' }).click();
    }
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: 'Results' }).click();
    const items = panel.locator('#runList button');
    await expect(items).toHaveCount(20);
    await expect(items.first()).toContainText(/Rewriter[^]*\d[^]*Done/);
    await items.last().click();
    await expect(panel.locator('#result')).toHaveText('answer 2');
    await panel.getByRole('button', { name: 'Delete' }).click();
    await expect(items).toHaveCount(19);

    nextflow.nextRun = { status: 'running' };
    await panel.getByRole('button', { name: 'Tools' }).click();
    await panel.getByRole('button', { name: /^Rewriter/ }).click();
    await run(panel).click();
    await expect(status(panel)).toHaveText('Running…');
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: 'Results (1 in progress)' }).click();
    await panel.getByRole('button', { name: 'Clear finished results' }).click();
    await expect(items).toHaveCount(1); // the one still going stays
    const left = await extension.worker.evaluate(async () => Object.keys(await (globalThis as any).chrome.storage.local.get(null)).filter((key) => key.startsWith('result:')));
    expect(left).toEqual([]);
  });

  test('a result too big to keep is read from NextFlow again', async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'success', result: `${'अ'.repeat(150_000)} the end` };
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(panel.locator('#result')).toContainText('the end');
    const [{ id }] = await extension.storage<{ id: string }[]>('runs');
    expect(await extension.storage(`result:${id}`)).toBeUndefined();
  });
});

test.describe('clear messages', () => {
  test('a key that was revoked', async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'running' };
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toHaveText('Running…');
    nextflow.key = 'nfk_other';
    await expect(status(panel)).toContainText('did not accept the API key');
    await panel.getByRole('button', { name: 'Back' }).click();
    await expect(panel.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
    await expect(panel.locator('#setup')).toContainText('did not accept the API key');
    expect(await extension.storage('apps')).toBeNull();
  });

  test('a tool that was unpublished', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    nextflow.tools = [];
    await run(panel).click();
    await expect(status(panel)).toContainText('Not started. This tool is no longer published');
  });

  test('a plan limit, too many requests, a failed run and a server problem', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    nextflow.hook = (req) => (req.method === 'POST' ? { status: 402, body: { error: 'Your plan allows 100 runs a month.' } } : null);
    await run(panel).click();
    await expect(status(panel)).toHaveText('Not started. Limit reached. Your plan allows 100 runs a month.');

    let busy = 0;
    nextflow.hook = (req) => (req.method === 'POST' && busy++ === 0 ? { status: 429, body: { error: 'Rate limit exceeded' }, headers: { 'Retry-After': '2' } } : null);
    await panel.getByRole('button', { name: 'Run again' }).click();
    await run(panel).click();
    await expect(status(panel)).toContainText('Too many requests in a short time. Still trying');
    await expect(status(panel)).toHaveText('Done');

    nextflow.nextRun = { status: 'failed', error: 'The AI service did not answer.' };
    await panel.getByRole('button', { name: 'Run again' }).click();
    await run(panel).click();
    await expect(status(panel)).toHaveText('Failed. The AI service did not answer.');
    expect(nextflow.runs).toHaveLength(2);

    nextflow.hook = (req) => (req.method === 'POST' ? { status: 500, body: { error: 'Internal server error' } } : null);
    await panel.getByRole('button', { name: 'Run again' }).click();
    await run(panel).click();
    await expect(status(panel)).toContainText('Not started. NextFlow is having a problem', { timeout: 25_000 });
    expect(nextflow.runs).toHaveLength(2);
  });

  // Vercel refuses a request over 4.5 MB itself, in plain text. It was taken for
  // a wrong address, and uploaded again every 30 seconds for 23 hours (R-2).
  test('something that is too big, before and after sending it', async ({ extension, nextflow }) => {
    nextflow.tools = [{ ...REWRITER, fields: [{ id: 'a', name: 'a', label: 'First', type: 'file', required: false }, { id: 'b', name: 'b', label: 'Second', type: 'file', required: false }] }];
    const panel = await extension.openPanel();
    await panel.getByRole('button', { name: /^Rewriter/ }).click();
    const pdf = (mb: number) => ({ name: `${mb}.pdf`, mimeType: 'application/pdf', buffer: Buffer.alloc(mb * 1024 * 1024, 'x') });
    await panel.getByLabel('First').setInputFiles(pdf(3.2));
    await expect(panel.getByText('The file must be 3 MB or smaller.')).toBeVisible();
    await panel.getByLabel('First').setInputFiles(pdf(3));
    await panel.getByLabel('Second').setInputFiles(pdf(1));
    let sent = 0;
    nextflow.hook = (req) => (req.method === 'POST' && ++sent ? { status: 413, body: 'Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE', headers: { 'Content-Type': 'text/plain' } } : null);
    await run(panel).click();
    await expect(panel.getByText('too big to send')).toBeVisible();
    expect(sent).toBe(0);

    await panel.getByLabel('Second').setInputFiles([]);
    await run(panel).click();
    await expect(status(panel)).toContainText('Not started. This is too big to send.');
    await panel.waitForTimeout(3_000);
    expect(sent).toBe(1);
  });

  test('a wrong address', async ({ extension, nextflow }) => {
    nextflow.hook = () => ({ status: 200, body: '<h1>A different website</h1>' });
    const panel = await extension.openPanel();
    await expect(panel.getByRole('alert')).toContainText('answered, but not like NextFlow does. Check the address');
    await extension.connect('http://127.0.0.1:9');
    await expect(panel.getByRole('alert')).toContainText('Could not reach http://127.0.0.1:9');
  });
});

test.describe('the connection', () => {
  test('another key clears the tools and results of the first', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toHaveText('Done');

    nextflow.key = 'nfk_second';
    nextflow.tools = [tool('Second', [field('note', 'text')])];
    const options = await extension.context.newPage();
    await options.goto(`chrome-extension://${extension.id}/options.html`);
    await options.getByLabel('Workspace API key').fill('nfk_wrong');
    await options.getByRole('button', { name: 'Save and test' }).click();
    await expect(options.getByRole('status')).toContainText('did not accept the API key');
    expect(await extension.storage('runs')).toHaveLength(1);

    await options.getByLabel('Workspace API key').fill('nfk_second');
    await options.getByRole('button', { name: 'Save and test' }).click();
    await expect(options.getByRole('status')).toContainText('Connected. 1 app available.');
    await expect(panel.getByRole('button', { name: /^Second/ })).toBeVisible();
    await panel.getByRole('button', { name: 'Results' }).click();
    await expect(panel.getByText('Nothing here yet')).toBeVisible();
    const keys = await extension.worker.evaluate(async () => Object.keys(await (globalThis as any).chrome.storage.local.get(null)));
    expect(keys.filter((key) => key.startsWith('result:'))).toEqual([]);

    await options.getByRole('button', { name: 'Remove key' }).click();
    await expect(panel.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  });

  test('the settings of the previous version keep working', async ({ extension, nextflow }) => {
    await extension.worker.evaluate(async (baseUrl) => {
      const { local } = (globalThis as any).chrome.storage;
      await local.clear();
      await local.set({ baseUrl, apiKey: 'nfk_test_key' });
    }, nextflow.url);
    const panel = await extension.openPanel();
    await fillRewriter(panel);
    await run(panel).click();
    await expect(status(panel)).toHaveText('Done');
  });
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`fits 320 pixels and has no accessibility problems in ${colorScheme} mode`, async ({ extension, nextflow }) => {
    nextflow.nextRun = { status: 'success', result: { summary: 'Averyveryveryveryveryveryveryveryveryveryveryverylongwordwithoutaspace', items: ['a', 'b'] } };
    nextflow.tools = [REWRITER, tool('A tool with a really long name that does not fit', [field('note', 'text'), field('pick', 'dropdown', { options: ['A'] }), field('ok', 'checkbox')])];
    const panel = await extension.openPanel();
    await panel.emulateMedia({ colorScheme });
    await panel.setViewportSize({ width: 320, height: 640 });
    const check = async (where: string) => {
      expect((await new AxeBuilder({ page: panel }).analyze()).violations, where).toEqual([]);
      expect(await panel.evaluate(() => document.documentElement.scrollWidth), where).toBeLessThanOrEqual(320);
    };
    await expect(panel.getByRole('button', { name: /^Rewriter/ })).toBeVisible();
    await check('tools');
    await panel.getByRole('button', { name: /^A tool/ }).click();
    await check('form');
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: /^Rewriter/ }).click();
    await run(panel).click();
    await check('form with an error');
    await panel.getByRole('textbox', { name: 'Paragraph', exact: true }).fill('x');
    await run(panel).click();
    await expect(status(panel)).toHaveText('Done');
    await check('result');
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: 'Results' }).click();
    await check('results');
    await panel.goto(`chrome-extension://${extension.id}/options.html`);
    await check('settings');
  });
}

test('works with the keyboard alone', async ({ extension }) => {
  const panel = await extension.openPanel();
  await expect(panel.getByRole('button', { name: /^Rewriter/ })).toBeVisible();
  await panel.getByRole('searchbox').press('Tab');
  await panel.keyboard.press('Enter');
  await expect(panel.getByRole('textbox', { name: 'Style', exact: true })).toBeFocused();
  await panel.keyboard.type('short');
  await panel.keyboard.press('Enter'); // sends the form, as in any one-line box
  await expect(panel.getByRole('textbox', { name: 'Paragraph', exact: true })).toBeFocused();
  await panel.keyboard.type('hello');
  await panel.getByRole('button', { name: 'Run', exact: true }).focus();
  await panel.keyboard.press('Enter');
  await expect(status(panel)).toHaveText('Done');
  await expect(panel.getByRole('heading', { level: 1 })).toBeFocused();
});
