import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collectExtension, websiteAddress } from '../scripts/extension-package.mjs';
import { Extension, expect, test as base } from './fixtures';

// What goes to the Chrome Web Store, made with the same code as
// `npm run extension:zip`, for the address of the stand-in server.
const test = base.extend({
  extension: async ({ nextflow }, provide) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nextflow-store-'));
    for (const [name, bytes] of collectExtension(path.resolve(__dirname, '../chrome-extension'), websiteAddress(nextflow.url, { allowHttp: true }))) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), bytes);
    }
    const profile = mkdtempSync(path.join(tmpdir(), 'nextflow-profile-'));
    const extension = await Extension.launch(dir, profile);
    await provide(extension);
    await extension.context.close();
    for (const folder of [dir, profile]) rmSync(folder, { recursive: true, force: true });
  },
});

test('the packaged extension connects and runs a tool without asking for an address or access', async ({ extension, nextflow }) => {
  const panel = await extension.openPanel();
  await expect(panel.getByLabel('NextFlow address')).toBeHidden();
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
  await (await extension.connectWindow()).locator('#connect').click();
  await panel.getByRole('button', { name: /^Rewriter/ }).click();
  await panel.getByRole('textbox', { name: 'Paragraph', exact: true }).fill('my text');
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(panel.locator('#runStatus')).toHaveText('Done');
  // Chrome complains here about anything in a manifest it does not understand.
  const access = await extension.worker.evaluate(() => (globalThis as any).chrome.permissions.getAll());
  expect(access.origins).toEqual([`${nextflow.url}/*`]);
  expect(access.permissions.sort()).toEqual(['activeTab', 'contextMenus', 'identity', 'scripting', 'sidePanel', 'storage']);
});
