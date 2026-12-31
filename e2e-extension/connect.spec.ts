import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { PERSON_KEY, REWRITER, field, tool } from './fake-nextflow';

test.use({ connected: false });

const connectButton = (page: Page) => page.getByRole('button', { name: 'Connect', exact: true });
const rewriter = (panel: Page) => panel.getByRole('button', { name: /^Rewriter/ });

test('Connect opens the website, and one press there is enough', async ({ extension, nextflow }) => {
  const panel = await extension.openPanel();
  await panel.getByLabel('NextFlow address').fill(nextflow.url.replace('http://', '')); // the way people type it
  await connectButton(panel).click();
  const website = await extension.connectWindow();
  await expect(panel.getByRole('button', { name: /^Connecting/ })).toBeDisabled();
  await website.locator('#connect').click();
  await expect(rewriter(panel)).toBeVisible();

  const [asked] = nextflow.connecting;
  expect(asked.client_id).toBe(extension.id);
  expect(asked.redirect_uri).toBe(`https://${extension.id}.chromiumapp.org/`);
  expect(asked.state).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(asked.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(await extension.storage('apiKey')).toBe(`${PERSON_KEY}_1`);
  expect(await extension.storage('person')).toEqual({ workspace: 'Acme Ltd', account: 'ann@example.com' });
  expect(nextflow.device).toMatch(/^\w[\w ]* on Linux$|^\w[\w ]* on \w/);

  const settings = await extension.openSettings();
  await expect(settings.getByText('Connected to Acme Ltd as ann@example.com')).toBeVisible();
  await expect(connectButton(settings)).toBeHidden();
});

test.describe('made for one address', () => {
  test.use({ forOneAddress: true });
  test('nobody has to type it', async ({ extension }) => {
    const panel = await extension.openPanel();
    await expect(panel.getByLabel('NextFlow address')).toBeHidden();
    await connectButton(panel).click();
    await (await extension.connectWindow()).locator('#connect').click();
    await expect(rewriter(panel)).toBeVisible();
  });
});

test('goes on when the panel is closed meanwhile, and opens one window only', async ({ extension, nextflow }) => {
  const panel = await extension.openPanel();
  const settings = await extension.openSettings();
  await panel.getByLabel('NextFlow address').fill(nextflow.url);
  await settings.getByLabel('NextFlow address').fill(nextflow.url);
  await connectButton(panel).click();
  const website = await extension.connectWindow();
  await connectButton(settings).click();
  await panel.close();
  await website.locator('#connect').click();
  await expect(settings.getByRole('status')).toContainText('Connected.');
  expect(nextflow.connecting).toHaveLength(1);
  await expect(rewriter(await extension.openPanel())).toBeVisible();
});

test.describe('says what went wrong, and changes nothing', () => {
  test.beforeEach(async ({ extension, nextflow }) => {
    await extension.connect(nextflow.url, ''); // the address is known already
  });
  test.afterEach(async ({ extension }) => {
    expect(await extension.storage('apiKey')).toBe('');
  });

  test('Cancel, a closed window, a forged answer', async ({ extension }) => {
    const panel = await extension.openPanel();
    await connectButton(panel).click();
    await (await extension.connectWindow()).locator('#cancel').click();
    await expect(panel.getByRole('alert')).toHaveText('Not connected, because you pressed Cancel.');
    await connectButton(panel).click();
    await (await extension.connectWindow()).close();
    await expect(panel.getByRole('alert')).toContainText('the window was closed');
    await connectButton(panel).click();
    await (await extension.connectWindow()).locator('#forged').click();
    await expect(panel.getByRole('alert')).toContainText('did not belong to this request');
  });

  test('a request that expired', async ({ extension, nextflow }) => {
    nextflow.hook = (req) => (req.url?.endsWith('/token') ? { status: 400, body: { error: 'This connection request is no longer valid. Press Connect again.' } } : null);
    const panel = await extension.openPanel();
    await connectButton(panel).click();
    await (await extension.connectWindow()).locator('#connect').click();
    await expect(panel.getByRole('alert')).toHaveText('This connection request is no longer valid. Press Connect again.');
  });

  test('a wrong address, and no server there', async ({ extension }) => {
    const panel = await extension.openPanel();
    for (const [address, message] of [
      ['', 'Enter the full address'],
      ['not an address', 'Enter the full address'],
      ['http://nextflow.example.com', 'Use https'],
      ['http://127.0.0.1:9', 'http://127.0.0.1:9 could not be opened'],
    ]) {
      await panel.getByLabel('NextFlow address').fill(address);
      await connectButton(panel).click();
      await expect(panel.getByRole('alert')).toContainText(message);
    }
  });
});

test('says so when NextFlow ended the connection, and connects again', async ({ extension, nextflow }) => {
  await extension.connectPerson(nextflow.url);
  const panel = await extension.openPanel();
  await expect(rewriter(panel)).toBeVisible();
  nextflow.personKeys = [];
  await panel.reload();
  await expect(panel.locator('#setup')).toContainText('not connected to Acme Ltd any more');
  await connectButton(panel).click();
  await (await extension.connectWindow()).locator('#connect').click();
  await expect(rewriter(panel)).toBeVisible();
});

test.describe('disconnecting', () => {
  const run = async (panel: Page) => {
    await rewriter(panel).click();
    await panel.getByRole('textbox', { name: 'Paragraph', exact: true }).fill('text');
    await panel.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(panel.locator('#runStatus')).toHaveText('Done');
  };

  test('ends it in NextFlow and clears this browser', async ({ extension, nextflow }) => {
    await extension.connectPerson(nextflow.url);
    const panel = await extension.openPanel();
    await run(panel);
    const settings = await extension.openSettings();
    await settings.getByRole('button', { name: 'Disconnect' }).click();
    await expect(settings.getByRole('status')).toContainText('Disconnected.');
    expect(nextflow.personKeys).toEqual([]);
    await expect(connectButton(panel)).toBeVisible();
    const left = await extension.worker.evaluate(() => (globalThis as any).chrome.storage.local.get(null));
    expect(left).toEqual(expect.objectContaining({ apiKey: '', person: null, apps: null, runs: [] }));
    expect(Object.keys(left).filter((key) => key.startsWith('result:'))).toEqual([]);
  });

  test('gives back the access to websites that was allowed on the way', async ({ extension, nextflow }) => {
    await extension.connectPerson(nextflow.url);
    const settings = await extension.openSettings();
    // Chrome's own question can't be answered in a test, so this says what was allowed.
    await settings.evaluate(`(() => {
      globalThis.givenBack = [];
      chrome.permissions.getAll = async () => ({ origins: ['http://127.0.0.1/*', 'https://pictures.example/*', 'https://shop.example/*', 'https://frames.example/*'] });
      chrome.permissions.remove = async ({ origins }) => {
        if (origins.includes('https://shop.example/*')) throw new Error('refused');
        givenBack.push(...origins);
        return true;
      };
    })()`);
    await settings.getByRole('button', { name: 'Disconnect' }).click();
    await expect(settings.getByRole('status')).toContainText('Disconnected.');
    // Not the address the extension is made for, and not stopped by one that fails.
    expect(await settings.evaluate('givenBack')).toEqual(['https://pictures.example/*', 'https://frames.example/*']);
  });

  test('clears this browser also when NextFlow can not be reached, and says so', async ({ extension, nextflow }) => {
    await extension.connectPerson(nextflow.url);
    const settings = await extension.openSettings();
    await nextflow.close();
    await settings.getByRole('button', { name: 'Disconnect' }).click();
    await expect(settings.getByRole('status')).toContainText('NextFlow could not be reached. To end the connection there too');
    expect(await extension.storage('apiKey')).toBe('');
  });
});

test('from an API key to the own account, and from one account to another', async ({ extension, nextflow }) => {
  await extension.connect(nextflow.url);
  const settings = await extension.openSettings();
  await expect(settings.getByText('with an API key')).toBeVisible();
  await connectButton(settings).click();
  await (await extension.connectWindow()).locator('#connect').click();
  await expect(settings.getByText('Connected to Acme Ltd as')).toBeVisible();
  expect(nextflow.requests).not.toContain('POST /api/public/extension/disconnect'); // others may use the API key

  // Connecting again ends the connection it replaces.
  nextflow.personKeys = [];
  const panel = await extension.openPanel();
  await expect(panel.locator('#setup')).toContainText('any more');
  nextflow.personKeys = [`${PERSON_KEY}_1`];
  nextflow.tools = [REWRITER, tool('Second', [field('note', 'text')])];
  await connectButton(panel).click();
  await (await extension.connectWindow()).locator('#connect').click();
  await expect(panel.getByRole('button', { name: /^Second/ })).toBeVisible();
  await expect.poll(() => nextflow.personKeys).toEqual([`${PERSON_KEY}_2`]);
});

test('fits 320 pixels and has no accessibility problems', async ({ extension, nextflow }) => {
  const check = async (page: Page) => {
    await page.setViewportSize({ width: 320, height: 640 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    }
  };
  const panel = await extension.openPanel();
  await expect(connectButton(panel)).toBeVisible();
  await check(panel);
  const settings = await extension.openSettings();
  await settings.getByText('Other ways to connect').click();
  await check(settings);
  await extension.connectPerson(nextflow.url);
  await settings.reload();
  await expect(settings.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  await check(settings);
});
