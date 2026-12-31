import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { REWRITER, field, tool, type Draft } from './fake-nextflow';

test.use({ connected: false });
test.beforeEach(async ({ extension, nextflow }) => {
  await extension.connectPerson(nextflow.url);
});

const button = (panel: Page, name: string | RegExp) => panel.getByRole('button', { name, exact: typeof name === 'string' });
const create = (panel: Page) => panel.locator('#showCreate').click();
const problem = (panel: Page) => panel.getByRole('textbox', { name: 'What problem do you want to solve?' });
const changeBox = (panel: Page) => panel.getByRole('textbox', { name: /^Use your own words/ });
const note = (panel: Page) => panel.locator('#tryForm [name=note]');
const steps = (panel: Page) => panel.locator('#draftSteps li');
const IDEA = 'Plus means earned, minus means spent';

async function describe(panel: Page, text = IDEA) {
  await create(panel);
  await problem(panel).fill(text);
  await button(panel, 'Build it for me').click();
}
/** The tool "Rewriter" as a draft in NextFlow, so it can be improved. */
const rewriterDraft: Draft = { id: 'wf-rewriter', slug: 'rewriter', name: 'First name', summary: '', problems: [], before: null, fields: REWRITER.fields, steps: [{ id: 'a', label: 'Rewrite', does: 'AI reads it and works out the answer' }] };

test('from a problem in words to a tool in the list and the right-click menu', async ({ extension, nextflow }) => {
  const panel = await extension.openPanel();
  await describe(panel);
  await expect(panel.getByRole('heading', { level: 1 })).toHaveText('Profit Checker');
  await expect(panel.locator('#draftSummary')).toHaveText('Adds up your notes.');
  await expect(steps(panel)).toHaveText(['Read the numbers · AI reads the file or photo']);
  expect(nextflow.asked).toEqual([{ request: IDEA, history: [] }]);
  await expect(button(panel, 'Undo the last change')).toBeHidden();

  // Try it: what is missing, what the server refuses, the result.
  await button(panel, 'Try it').click();
  await expect(panel.getByText('This field is required.')).toBeVisible();
  await note(panel).fill('REFUSE');
  await button(panel, 'Try it').click();
  await expect(panel.getByText('NextFlow refused this.')).toBeVisible();
  nextflow.nextRun = { status: 'success', result: { total: -20 } };
  await note(panel).fill('+40 -60');
  await button(panel, 'Try it').click();
  await expect(panel.locator('#tryResult')).toContainText('-20');
  expect(nextflow.runs.map((run) => run.inputs)).toEqual([{ note: '+40 -60' }]);

  // Say what to change. The AI sees the last try and the earlier words; what was typed stays.
  nextflow.design = () => ({ summary: 'Adds up your notes and answers in Hindi.', steps: [...nextflow.drafts[0].steps, { id: 'hi', label: 'Say it in Hindi', does: 'AI writes text' }] });
  await changeBox(panel).fill('Also in Hindi');
  await button(panel, 'Change it').click();
  await expect(steps(panel)).toHaveCount(2);
  await expect(panel.locator('#tryResult')).toBeEmpty();
  await expect(changeBox(panel)).toHaveValue('');
  expect(nextflow.asked[1]).toEqual({ workflowId: 'wf-1', request: 'Also in Hindi', history: [IDEA], lastRunId: 'try_1' });
  await expect(note(panel)).toHaveValue('+40 -60');

  await button(panel, 'Undo the last change').click();
  await expect(steps(panel)).toHaveCount(1);
  await expect(panel.locator('#draftSummary')).toHaveText('Adds up your notes.');
  await expect(button(panel, 'Undo the last change')).toBeHidden();

  await panel.getByRole('textbox', { name: 'Name', exact: true }).fill('My profit');
  await button(panel, 'Publish').click();
  await expect(panel.getByText('Published. It is ready to use')).toBeVisible();
  expect(nextflow.asked[2]).toEqual({ name: 'My profit', acknowledgeBreaking: false, revision: 'r2' });
  // Its form is open, ready to use.
  await expect(panel.getByRole('heading', { level: 1 })).toHaveText('My profit');
  await panel.locator('#appForm [name=note]').fill('+1');
  await button(panel, 'Run').click();
  await expect(panel.locator('#result')).toContainText('-20');
  await button(panel, 'Back').click();
  await expect(panel.locator('#appList button')).toHaveText([/^Rewriter/, /^My profit/]);
  await create(panel);
  await expect(panel.locator('#unfinished')).toBeHidden();

  const page = await extension.openPage(`${nextflow.url}/x`);
  nextflow.pages['/x'] = '<p>+5 -3</p>';
  await page.reload();
  await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('p')!));
  await extension.chooseMenuItem(page, 'tool:my-profit');
  await expect(panel.locator('#appForm [name=note]')).toHaveValue('+5 -3');
});

test.describe('the AI is slow, or fails', () => {
  test('closing the panel meanwhile loses nothing, and asks only once', async ({ extension, nextflow }) => {
    nextflow.hook = (req) => (req.url === '/api/public/builder' ? 'drop-after' : null);
    const panel = await extension.openPanel();
    await describe(panel);
    await expect(panel.locator('#draftStatus')).toContainText('Still trying');
    await panel.close();
    nextflow.hook = () => null;
    const again = await extension.openPanel();
    await expect(steps(again)).toHaveCount(1);
    expect(nextflow.asked).toHaveLength(1);
    expect(nextflow.drafts).toHaveLength(1);
  });

  test('while NextFlow is still working on it the panel waits, also after a restart of the browser', async ({ extension, nextflow }) => {
    let working = true;
    nextflow.hook = (req) => (working && req.url === '/api/public/builder' ? { status: 409, body: { error: 'in progress' } } : null);
    const panel = await extension.openPanel();
    await describe(panel);
    await expect(panel.locator('#draftStatus')).toHaveText('Working on it… this can take a minute. You can close the panel meanwhile.');
    await expect(button(panel, 'Working on it…')).toBeDisabled();
    await button(panel, 'Back').click();
    await expect(panel.locator('#draftList')).toContainText('Working on it…');
    await expect(panel.locator('#showCreate')).toHaveText('Create (working…)');
    await extension.restartBrowser();
    const again = await extension.openPanel();
    await expect(again.locator('#draftStatus')).toContainText('Working on it');
    working = false;
    await expect(steps(again)).toHaveCount(1);
  });

  test('two panels and a double click still make one tool', async ({ extension, nextflow }) => {
    const [panel, other] = [await extension.openPanel(), await extension.openPanel()];
    await create(other);
    await create(panel);
    await problem(panel).fill(IDEA);
    await button(panel, 'Build it for me').evaluate((item: HTMLButtonElement) => (item.click(), item.click()));
    await expect(steps(panel)).toHaveCount(1);
    await expect(other.locator('#draftList')).toContainText('Profit Checker');
    expect(nextflow.asked).toHaveLength(1);

    await note(panel).fill('x');
    await button(panel, 'Try it').evaluate((item: HTMLButtonElement) => (item.click(), item.click()));
    await expect(panel.locator('#tryResult')).toContainText('Better text');
    await button(panel, 'Publish').evaluate((item: HTMLButtonElement) => (item.click(), item.click()));
    await expect(panel.getByText('Published.')).toBeVisible();
    expect(nextflow.runs).toHaveLength(1);
    expect(nextflow.requests.filter((line) => line.endsWith('/publish'))).toHaveLength(1);
  });

  for (const [what, status, error, says] of [
    ['does not answer', 422, 'The AI provider is busy. Try again in a minute.', 'The AI provider is busy.'],
    ['the plan is used up', 402, 'Your plan allows 100 AI actions a month.', 'Limit reached. Your plan allows'],
    ['the server breaks', 500, 'Internal server error', 'NextFlow is having a problem'],
  ] as const) {
    test(`${what}: says so and keeps the words`, async ({ extension, nextflow }) => {
      nextflow.hook = (req) => (req.url === '/api/public/builder' ? { status, body: { error } } : null);
      const panel = await extension.openPanel();
      await describe(panel);
      await expect(panel.locator('#draftError')).toContainText(says);
      await expect(changeBox(panel)).toHaveValue(IDEA);
      expect(nextflow.requests.filter((line) => line === 'POST /api/public/builder').length).toBe(status === 500 ? 2 : 1);
      await panel.reload(); // still there later
      await create(panel);
      await expect(panel.locator('#draftList')).toContainText(says);
      await panel.locator('#draftList button').click();
      nextflow.hook = () => null;
      await button(panel, 'Build it for me').click();
      await expect(steps(panel)).toHaveCount(1);
      await expect(panel.locator('#draftError')).toBeEmpty();
    });
  }

  test('a failed change leaves the tool as it was', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await describe(panel);
    await expect(steps(panel)).toHaveCount(1);
    nextflow.hook = (req) => (req.url === '/api/public/builder' ? { status: 422, body: { error: 'This workflow was changed somewhere else in the meantime.' } } : null);
    await changeBox(panel).fill('Make it shorter');
    await button(panel, 'Change it').click();
    await expect(panel.locator('#draftError')).toContainText('changed somewhere else');
    await expect(changeBox(panel)).toHaveValue('Make it shorter');
    await expect(steps(panel)).toHaveCount(1);
    await expect(button(panel, 'Publish')).toBeEnabled();
  });

  test('a design that is not complete can be changed, not tried or published', async ({ extension, nextflow }) => {
    nextflow.design = () => ({ problems: ['Connect a step to the Response node'], steps: [] });
    const panel = await extension.openPanel();
    await describe(panel);
    await expect(panel.getByText("It isn't complete yet.")).toBeVisible();
    await expect(button(panel, 'Try it')).toBeDisabled();
    await expect(button(panel, 'Publish')).toBeDisabled();
    await expect(button(panel, 'Change it')).toBeEnabled();
  });
});

test.describe('closing the panel in the middle', () => {
  test('keeps words that were not sent, the name and the last try', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await describe(panel);
    await note(panel).fill('+40');
    await button(panel, 'Try it').click();
    await expect(panel.locator('#tryResult')).toContainText('Better text');
    await changeBox(panel).fill('It missed the last');
    await panel.getByRole('textbox', { name: 'Name', exact: true }).fill('Kept name');
    await expect.poll(async () => (await extension.storage('drafts'))[0]).toEqual(expect.objectContaining({ request: 'It missed the last', name: 'Kept name' }));
    await panel.close();

    const again = await extension.openPanel();
    await create(again);
    await again.getByRole('button', { name: /^Kept name/ }).click();
    await expect(changeBox(again)).toHaveValue('It missed the last');
    await expect(again.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Kept name');
    await expect(again.locator('#tryResult')).toContainText('Better text');
    expect(nextflow.runs).toHaveLength(1);
  });

  test('keeps a new problem that was only typed; drafts can be taken off the list', async ({ extension }) => {
    const panel = await extension.openPanel();
    await create(panel);
    await button(panel, /^Teacher/).click();
    await expect(problem(panel)).toHaveValue(/10 questions/);
    await problem(panel).fill('Half a thought');
    await expect.poll(() => extension.storage('newRequest')).toBe('Half a thought');
    await panel.reload();
    await create(panel);
    await expect(problem(panel)).toHaveValue('Half a thought');
    await button(panel, 'Build it for me').click();
    await expect(steps(panel)).toHaveCount(1);
    await button(panel, 'Back').click();
    await expect(problem(panel)).toHaveValue('');
    await panel.locator('#draftList button').click();
    await button(panel, 'Remove from this list').click();
    await expect(panel.locator('#unfinished')).toBeHidden();
    await problem(panel).fill('hi');
    await button(panel, 'Build it for me').click();
    await expect(panel.getByRole('alert')).toHaveText('Describe it in a few words first.');
  });

  test('disconnecting clears the drafts too', async ({ extension }) => {
    const panel = await extension.openPanel();
    await describe(panel);
    await expect(steps(panel)).toHaveCount(1);
    const settings = await extension.openSettings();
    await settings.getByRole('button', { name: 'Disconnect' }).click();
    await expect(panel.locator('#setup')).toBeVisible();
    await expect(panel.locator('#showCreate')).toBeHidden();
    expect(await extension.storage('drafts')).toEqual([]);
  });
});

test.describe('improving a tool', () => {
  test.beforeEach(({ nextflow }) => {
    nextflow.drafts = [structuredClone(rewriterDraft)];
  });

  test('asks before changing a form people use, then the list and the open form follow', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await button(panel, /^Rewriter/).click();
    await button(panel, 'Improve this tool').click();
    await expect(panel.getByRole('heading', { level: 1 })).toHaveText('Rewriter');
    await expect(steps(panel)).toHaveText(['Rewrite · AI reads it and works out the answer']);
    await expect(panel.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Rewriter');
    // Only looking leaves nothing behind.
    await button(panel, 'Back').click();
    await create(panel);
    await expect(panel.locator('#unfinished')).toBeHidden();

    await panel.getByRole('button', { name: 'Tools' }).click();
    await button(panel, /^Rewriter/).click();
    await button(panel, 'Improve this tool').click();
    nextflow.design = () => ({ summary: 'Rewrites, shorter.', fields: [REWRITER.fields[1], field('length', 'text')] });
    await changeBox(panel).fill('Ask for the length instead of the style');
    await button(panel, 'Change it').click();
    await expect(panel.locator('#draftSummary')).toHaveText('Rewrites, shorter.');
    expect(nextflow.asked[0]).toEqual({ workflowId: 'wf-rewriter', request: 'Ask for the length instead of the style', history: [] });

    await button(panel, 'Publish the update').click();
    await expect(panel.locator('#breaking')).toContainText('People already use this. The new form is different:');
    await expect(panel.locator('#breaking li')).toHaveText(['Input "style" was removed or renamed.']);
    expect(nextflow.tools[0].version).toBe(1);
    await button(panel, 'Publish anyway').click();
    await expect(panel.getByText('Published.')).toBeVisible();
    await expect(panel.locator('#appForm [name=length]')).toBeVisible();
    await expect(panel.locator('#appForm [name=style]')).toHaveCount(0);
    expect(nextflow.tools).toEqual([expect.objectContaining({ slug: 'rewriter', version: 2 })]);
  });

  test('also from a result; and says so when the tool is gone', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await button(panel, /^Rewriter/).click();
    await panel.getByRole('textbox', { name: 'Paragraph', exact: true }).fill('x');
    await button(panel, 'Run').click();
    await expect(panel.locator('#runStatus')).toHaveText('Done');
    await button(panel, 'Improve this tool').click();
    await expect(steps(panel)).toHaveCount(1);
    nextflow.drafts = [];
    await changeBox(panel).fill('Shorter');
    await button(panel, 'Change it').click();
    await expect(panel.locator('#draftError')).toHaveText('This tool no longer exists in NextFlow.');
  });

  test('is not offered with an API key, which only runs tools', async ({ extension, nextflow }) => {
    await extension.connect(nextflow.url);
    const panel = await extension.openPanel();
    await expect(panel.locator('#showCreate')).toBeHidden();
    await button(panel, /^Rewriter/).click();
    await expect(button(panel, 'Improve this tool')).toBeHidden();
    await button(panel, 'Back').click();
    const opened = extension.context.waitForEvent('page');
    await button(panel, 'Solve a new problem').click();
    await (await opened).waitForURL(`${nextflow.url}/create`);
  });
});

test('says so when the connection ended meanwhile', async ({ extension, nextflow }) => {
  const panel = await extension.openPanel();
  await describe(panel);
  await expect(steps(panel)).toHaveCount(1);
  nextflow.personKeys = [];
  await changeBox(panel).fill('Shorter');
  await button(panel, 'Change it').click();
  await expect(panel.locator('#draftError')).toContainText('not connected to NextFlow any more');
  await button(panel, 'Back').click();
  await panel.getByRole('button', { name: 'Tools' }).click();
  await expect(panel.locator('#setup')).toContainText('not connected to Acme Ltd any more');
});

test('text and pictures from a page work in the practice form too', async ({ extension, nextflow }) => {
  nextflow.pages['/notes'] = '<p>+40 and\n-60</p>';
  nextflow.design = () => ({ fields: [field('note', 'text'), field('photo', 'image')] });
  const panel = await extension.openPanel();
  await describe(panel);
  await expect(note(panel)).toBeVisible();
  const page = await extension.openPage(`${nextflow.url}/notes`);
  await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('p')!));
  await button(panel, 'Use text selected on the page for Note').evaluate((item: HTMLButtonElement) => item.click());
  await expect(note(panel)).toHaveValue('+40 and -60');
  await panel.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 30, height: 10 });
    canvas.getContext('2d')!.fillRect(0, 0, 30, 10);
    const data = new DataTransfer();
    data.items.add(new File([await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!)))], 'a.png', { type: 'image/png' }));
    document.querySelector('#draftSummary')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(panel.getByAltText('Your picture: a.png')).toBeVisible();
  await button(panel, 'Try it').click();
  await expect(panel.locator('#tryResult')).toContainText('Better text');
  expect(nextflow.runs[0].inputs).toEqual({ note: '+40 and -60', photo: expect.stringMatching(/^data:image\/png;base64,/) });
});

// A colleague's unfinished change went live, or was taken back, without a word (R-4).
test('a tool that was changed elsewhere is looked at before it is published or taken back', async ({ extension, nextflow }) => {
  nextflow.drafts = [{ ...structuredClone(rewriterDraft), before: {} }];
  const panel = await extension.openPanel();
  await button(panel, /^Rewriter/).click();
  await button(panel, 'Improve this tool').click();
  await expect(steps(panel)).toHaveCount(1);
  await changeBox(panel).fill('my words');
  const elsewhere = (label: string) => Object.assign(nextflow.drafts[0], { revision: (nextflow.drafts[0].revision ?? 0) + 1, summary: label, steps: [...nextflow.drafts[0].steps, { id: label, label, does: 'x' }] });

  elsewhere('Sends it to everybody');
  await button(panel, 'Publish the update').click();
  await expect(panel.locator('#newer')).toContainText('changed somewhere else');
  expect(nextflow.tools[0].version).toBe(REWRITER.version);
  await expect(steps(panel)).toHaveCount(1);
  await button(panel, 'Open the newer version').click();
  await expect(steps(panel)).toHaveText([/Rewrite/, /Sends it to everybody/]);
  await expect(panel.locator('#draftSummary')).toHaveText('Sends it to everybody');
  await expect(panel.locator('#newer')).toBeHidden();
  await expect(changeBox(panel)).toHaveValue('my words');

  elsewhere('One more');
  await button(panel, 'Undo the last change').click();
  await expect(panel.locator('#newer')).toContainText('changed somewhere else');
  expect(nextflow.drafts[0].steps).toHaveLength(3);
  await button(panel, 'Open the newer version').click();
  await button(panel, 'Publish the update').click();
  await expect(panel.getByText('Published.')).toBeVisible();
});

test('fits 320 pixels and has no accessibility problems', async ({ extension, nextflow }) => {
  nextflow.drafts = [{ ...structuredClone(rewriterDraft), before: {}, summary: 'A_very_long_word_without_any_space_in_it_to_see_if_it_still_fits', fields: [field('length', 'text')] }];
  const panel = await extension.openPanel();
  await panel.setViewportSize({ width: 320, height: 640 });
  const check = async (where: string) => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await panel.emulateMedia({ colorScheme });
      expect((await new AxeBuilder({ page: panel }).analyze()).violations, `${where} ${colorScheme}`).toEqual([]);
      expect(await panel.evaluate(() => document.documentElement.scrollWidth), where).toBeLessThanOrEqual(320);
    }
  };
  await create(panel);
  await check('create');
  await panel.getByRole('button', { name: 'Tools' }).click();
  await button(panel, /^Rewriter/).click();
  await check('form');
  await button(panel, 'Improve this tool').click();
  await expect(steps(panel)).toHaveCount(1);
  await panel.locator('#tryForm [name=length]').fill('5');
  await button(panel, 'Try it').click();
  await expect(panel.locator('#tryResult')).toContainText('Better text');
  await button(panel, 'Publish the update').click();
  await expect(panel.locator('#breaking')).toBeVisible();
  await check('draft');
});
