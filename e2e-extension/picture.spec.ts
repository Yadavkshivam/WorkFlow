import { randomBytes } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import sharp from 'sharp';
import { expect, test } from './fixtures';
import { REWRITER, field, tool } from './fake-nextflow';

const PHOTO = tool('Read photo', [field('note', 'text'), field('photo', 'image', { required: true })]);
const SCAN = tool('Read scan', [field('scan', 'file')]);

const plain = (width: number, height: number, background = 'red') => sharp({ create: { width, height, channels: 3, background } });
/** Left half blue, right half red, with everything a phone writes into a photo. */
async function phonePhoto(width: number, height: number, orientation?: number) {
  const left = await plain(width / 2, height, 'blue').png().toBuffer();
  const photo = plain(width, height).composite([{ input: left, left: 0, top: 0 }]).jpeg({ quality: 95 });
  return photo.withExif({ IFD0: { Make: 'SecretPhone' }, IFD3: { GPSLatitudeRef: 'N' } }).withMetadata({ orientation }).toBuffer();
}
const noise = (width: number, height: number) => sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } });
const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic0000mif1heic')]);

const preview = (panel: Page) => panel.getByAltText(/^Your picture/);
const photoInput = (panel: Page) => panel.locator('[data-name=photo] input');
const openTool = (panel: Page, name = 'Read photo') => panel.getByRole('button', { name: new RegExp(`^${name}`) }).click();
async function run(panel: Page) {
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(panel.locator('#runView')).toBeVisible();
  await expect(panel.locator('#runStatus')).toHaveText('Done');
}
/** What NextFlow received, as a picture. */
async function received(value: unknown) {
  const [, type, data] = String(value).match(/^data:(image\/\w+);base64,(.+)$/)!;
  const bytes = Buffer.from(data, 'base64');
  const { data: pixels, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const colorAt = (x: number, y: number) => {
    const [r, g, b] = pixels.subarray((y * info.width + x) * info.channels);
    return r > 200 && g > 200 && b > 200 ? 'white' : r > b ? 'red' : 'blue';
  };
  return { type, bytes, colorAt, width: info.width, height: info.height, metadata: await sharp(bytes).metadata() };
}

test.beforeEach(({ nextflow }) => {
  nextflow.tools = [REWRITER, PHOTO, SCAN];
});

test.describe('big photos', () => {
  test('are made smaller and turned upright, without what the phone wrote in them', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await openTool(panel);
    // Held upright: stored lying down, with a note to turn it a quarter to the right.
    await photoInput(panel).setInputFiles({ name: 'IMG_1.JPG', mimeType: 'image/jpeg', buffer: await phonePhoto(4000, 3000, 6) });
    await expect(preview(panel)).toBeVisible();
    await run(panel);
    const photo = await received(nextflow.runs[0].inputs.photo);
    expect([photo.type, photo.width, photo.height]).toEqual(['image/jpeg', 1200, 1600]);
    expect([photo.colorAt(600, 100), photo.colorAt(600, 1500)]).toEqual(['blue', 'red']); // left became top
    expect(photo.metadata.exif).toBeUndefined();
    expect(photo.metadata.orientation).toBeUndefined();
    expect(photo.bytes.toString('latin1')).not.toContain('SecretPhone');
  });

  test('stay under the limit of the server, also at their worst', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await openTool(panel);
    const buffer = await noise(3000, 3000).png().toBuffer();
    expect(buffer.length).toBeGreaterThan(20_000_000);
    await photoInput(panel).setInputFiles({ name: 'noise.png', mimeType: 'image/png', buffer });
    await expect(preview(panel)).toBeVisible({ timeout: 20_000 });
    await run(panel);
    const photo = await received(nextflow.runs[0].inputs.photo);
    expect(photo.width).toBe(1600);
    expect(photo.bytes.length).toBeLessThanOrEqual(3 * 1024 * 1024);
  });

  test('small ones keep their size; screenshots stay PNG; see-through becomes white; other types are converted', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    const see = await sharp({ create: { width: 40, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const cases = [
      { name: 'a.png', mimeType: 'image/png', buffer: see, type: 'image/png', color: 'white' },
      { name: 'b.webp', mimeType: 'image/webp', buffer: await plain(40, 20).webp().toBuffer(), type: /png|jpeg/, color: 'red' },
      { name: 'c.gif', mimeType: 'image/gif', buffer: await plain(40, 20).gif().toBuffer(), type: /png|jpeg/, color: 'red' },
      { name: 'd.avif', mimeType: 'image/avif', buffer: await plain(40, 20).avif().toBuffer(), type: /png|jpeg/, color: 'red' },
      // The name and the type are wrong; the content counts.
      { name: 'e.gif', mimeType: 'image/gif', buffer: await plain(40, 20).jpeg().toBuffer(), type: 'image/jpeg', color: 'red' },
    ];
    for (const [i, { type, color, ...file }] of cases.entries()) {
      await openTool(panel);
      await photoInput(panel).setInputFiles(file);
      await run(panel);
      const photo = await received(nextflow.runs[i].inputs.photo);
      expect(photo.type, file.name).toMatch(type);
      expect([photo.width, photo.height, photo.colorAt(20, 10)], file.name).toEqual([40, 20, color]);
      await panel.getByRole('button', { name: 'Back' }).click();
    }
  });

  test('Run waits for a picture that is still being prepared', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await openTool(panel);
    const buffer = await phonePhoto(6000, 4000);
    await panel.evaluate(() => {
      const real = createImageBitmap;
      (window as any).createImageBitmap = async (...args: [any, any]) => (await new Promise((resolve) => setTimeout(resolve, 1500)), real(...args));
    });
    await photoInput(panel).setInputFiles({ name: 'big.jpg', mimeType: 'image/jpeg', buffer });
    await expect(panel.getByText('Getting it ready…')).toBeVisible();
    await run(panel);
    expect((await received(nextflow.runs[0].inputs.photo)).width).toBe(1600);
  });
});

test('refuses what is not a usable picture, and says what to do', async ({ extension, nextflow }) => {
  const panel = await extension.openPanel();
  await openTool(panel);
  for (const [name, mimeType, buffer, message] of [
    ['a.svg', 'image/svg+xml', SVG, 'SVG drawings can’t be used'],
    ['a.heic', '', HEIC, 'HEIC photo, which Chrome can’t open'],
    ['a.png', 'image/png', Buffer.from('not a picture'), 'can’t be opened'],
    ['a.pdf', 'application/pdf', Buffer.from('%PDF-1.4'), 'can’t be opened'],
    ['a.png', 'image/png', Buffer.alloc(0), 'can’t be opened'],
  ] as const) {
    await photoInput(panel).setInputFiles({ name, mimeType, buffer });
    await expect(panel.locator('[data-name=photo] .error'), name).toContainText(message);
    await expect(preview(panel)).toBeHidden();
    expect(await photoInput(panel).evaluate((input: HTMLInputElement) => input.files!.length)).toBe(0);
  }
  // Never sent without it unnoticed: it has to be replaced or removed.
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(panel.locator('[data-name=photo] .error')).toContainText('can’t be opened');
  await panel.getByRole('button', { name: 'Remove the file that can’t be used' }).click();
  await expect(panel.locator('[data-name=photo] .error')).toBeHidden();
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(panel.getByText('This field is required.')).toBeVisible();
  expect(nextflow.runs).toHaveLength(0);
  // A file field says the same for pictures, and still takes PDF and text as they are.
  await panel.getByRole('button', { name: 'Back' }).click();
  await openTool(panel, 'Read scan');
  const scan = panel.getByLabel('Scan', { exact: true });
  await scan.setInputFiles({ name: 'photo.HEIC', mimeType: '', buffer: HEIC });
  await expect(panel.locator('[data-name=scan] .error')).toContainText('HEIC');
  await scan.setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await run(panel);
  expect(nextflow.runs[0].inputs.scan).toBe(`data:application/pdf;base64,${Buffer.from('%PDF-1.4').toString('base64')}`);
});

test('can be removed again', async ({ extension }) => {
  const panel = await extension.openPanel();
  await openTool(panel);
  await photoInput(panel).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: await plain(9, 9).png().toBuffer() });
  await panel.getByRole('button', { name: 'Remove a.png' }).click();
  await expect(preview(panel)).toBeHidden();
  await expect(photoInput(panel)).toBeFocused();
  expect(await photoInput(panel).evaluate((input: HTMLInputElement) => input.files!.length)).toBe(0);
});

test.describe('right-click on a picture', () => {
  const show = async (extension: any, nextflow: any, html: string) => {
    nextflow.pages['/page'] = html;
    const panel = await extension.openPanel();
    return { panel, page: await extension.openPage(`${nextflow.url}/page`) as Page };
  };
  test.beforeEach(async ({ nextflow }) => {
    nextflow.pictures['/pics/cat%20one.jpg'] = { type: 'image/jpeg', body: await phonePhoto(2000, 1000) };
  });

  test('opens the tool with the picture in it', async ({ extension, nextflow }) => {
    const { panel, page } = await show(extension, nextflow, '<img src="/pics/cat%20one.jpg" width=200>');
    await extension.chooseMenuItem(page, 'tool:read-photo', { picture: 'img' });
    await expect(preview(panel)).toBeVisible();
    await run(panel);
    const photo = await received(nextflow.runs[0].inputs.photo);
    expect([photo.width, photo.height, photo.colorAt(100, 400), photo.colorAt(1500, 400)]).toEqual([1600, 800, 'blue', 'red']);
  });

  test('from another website, and inside a frame of it', async ({ extension, nextflow }) => {
    const { panel, page } = await show(extension, nextflow, `<img src="${nextflow.otherSite}/pics/cat%20one.jpg"><iframe src="${nextflow.otherSite}/inner"></iframe>`);
    await extension.chooseMenuItem(page, 'tool:read-photo', { picture: 'img' });
    await expect(preview(panel)).toBeVisible();
    await panel.getByRole('button', { name: /^Remove/ }).click();
    nextflow.pages['/inner'] = '<img src="/pics/cat%20one.jpg">';
    await page.reload();
    await extension.chooseMenuItem(page, 'tool:read-photo', { picture: 'img', frameUrl: `${nextflow.otherSite}/inner` });
    await expect(preview(panel)).toBeVisible();
  });

  test('made by the page itself: data and blob addresses, also when already thrown away', async ({ extension, nextflow }) => {
    const { panel, page } = await show(extension, nextflow, '<img id=data><img id=blob><img id=gone>');
    await page.evaluate(async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 30, height: 10 });
      canvas.getContext('2d')!.fillRect(0, 0, 30, 10);
      const image = (id: string) => document.getElementById(id) as HTMLImageElement;
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!)));
      image('data').src = canvas.toDataURL();
      image('blob').src = URL.createObjectURL(blob);
      image('gone').src = URL.createObjectURL(blob);
      await image('gone').decode();
      URL.revokeObjectURL(image('gone').src);
    });
    for (const id of ['#data', '#blob', '#gone']) {
      await extension.chooseMenuItem(page, 'tool:read-photo', { picture: id });
      await expect(preview(panel), id).toBeVisible();
      await panel.getByRole('button', { name: /^Remove/ }).click();
    }
  });

  test('"Open NextFlow": the picture waits until a tool is chosen', async ({ extension, nextflow }) => {
    const { panel, page } = await show(extension, nextflow, '<img src="/pics/cat%20one.jpg">');
    await extension.chooseMenuItem(page, 'open', { picture: 'img' });
    await expect(panel.locator('#picked')).toContainText('Choose a tool for the picture.');
    await expect(panel.locator('#appList button')).toHaveText([/^Read photo/, /^Read scan/]);
    await openTool(panel, 'Read scan');
    await expect(preview(panel)).toBeVisible();
  });

  test('never replaces a picture the person added without asking, and one from a page it does', async ({ extension, nextflow }) => {
    const { panel, page } = await show(extension, nextflow, '<img src="/pics/cat%20one.jpg">');
    await openTool(panel);
    await photoInput(panel).setInputFiles({ name: 'mine.png', mimeType: 'image/png', buffer: await plain(9, 9).png().toBuffer() });
    await expect(preview(panel)).toBeVisible();
    await extension.chooseMenuItem(page, 'tool:read-photo', { picture: 'img' });
    await expect(panel.getByText('“Photo” already has a file you added.')).toBeVisible();
    await expect(panel.getByAltText('Your picture: mine.png')).toBeVisible();
    await panel.getByRole('button', { name: 'Replace it with this picture' }).click();
    await expect(panel.getByAltText('Your picture: cat%20one.jpg')).toBeVisible();
    nextflow.pictures['/pics/dog.jpg'] = nextflow.pictures['/pics/cat%20one.jpg'];
    await page.evaluate(() => ((document.querySelector('img') as HTMLImageElement).src = '/pics/dog.jpg'));
    await extension.chooseMenuItem(page, 'tool:read-photo', { picture: 'img' });
    await expect(panel.getByAltText('Your picture: dog.jpg')).toBeVisible();
  });

  test('a picture inside selected text goes to a tool that takes only text as text', async ({ extension, nextflow }) => {
    const { panel, page } = await show(extension, nextflow, '<p>Before <img src="/pics/cat%20one.jpg"> after</p>');
    await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('p')!));
    await extension.chooseMenuItem(page, 'tool:rewriter', { picture: 'img' });
    await expect(panel.getByRole('textbox', { name: 'Paragraph', exact: true })).toHaveValue('Before  after');
  });

  test('says so when the website sends something else, or a drawing', async ({ extension, nextflow }) => {
    nextflow.pictures['/draw.svg'] = { type: 'image/svg+xml', body: SVG };
    const { panel, page } = await show(extension, nextflow, `<img id=svg src="/draw.svg"><img id=gone src="${nextflow.otherSite}/missing.png">`);
    await extension.chooseMenuItem(page, 'tool:read-photo', { picture: '#svg' });
    await expect(panel.locator('[data-name=photo] .error')).toContainText('SVG drawings can’t be used');
    await extension.chooseMenuItem(page, 'tool:read-photo', { picture: '#gone' });
    await expect(panel.locator('[data-name=photo] .error')).toContainText('did not hand over this picture. Take a screenshot');
  });

  test.describe('as it ships', () => {
    test.use({ strict: true });
    test('asks for the website of the picture only when it is needed', async ({ extension, nextflow }) => {
      nextflow.pages['/page'] = `<img id=own src="/pics/cat%20one.jpg"><img id=other src="${nextflow.otherSite}/pics/cat%20one.jpg">`;
      const page = await extension.openPage(`${nextflow.url}/page`);
      await extension.clickIcon(page); // the access that a click in the menu gives as well
      const panel = await extension.sidePanel();
      await expect.poll(() => panel.text()).toContain('Read photo');
      await extension.chooseMenuItem(page, 'tool:read-photo', { picture: '#own' });
      await expect.poll(() => panel.evaluate(`Boolean(document.querySelector('.chosen img'))`)).toBe(true);

      await extension.chooseMenuItem(page, 'tool:read-photo', { picture: '#other' });
      await expect.poll(() => panel.text()).toContain('does not share this picture with other pages');
      expect(await panel.text()).toContain(`You can let NextFlow get the picture from ${new URL(nextflow.otherSite).host}.`);
      // The question itself belongs to Chrome. What the button asks for, and what follows a yes and a no:
      await panel.evaluate(`(() => { chrome.permissions.request = async (asked) => (globalThis.asked = asked, false); })()`);
      await panel.click('Allow and add the picture');
      await expect.poll(() => panel.text()).toContain("the picture can't be read. Take a screenshot of it and paste that here.");
      expect(await panel.evaluate('globalThis.asked')).toEqual({ origins: [`${nextflow.otherSite}/*`] });
    });
  });
});

test.describe('pasting and dropping', () => {
  const paste = async (panel: Page, items: Record<string, string>) => {
    await panel.evaluate(async (wanted) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 30, height: 10 });
      canvas.getContext('2d')!.fillRect(0, 0, 30, 10);
      const png = await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!)));
      const data = Object.fromEntries(Object.entries(wanted).map(([type, text]) => [type, type === 'image/png' ? png : new Blob([text], { type })]));
      await navigator.clipboard.write([new ClipboardItem(data)]);
    }, items);
    await panel.keyboard.press('Control+V');
  };
  const drop = (panel: Page, selector: string, files: { name: string; type: string; base64: string }[], html = '') =>
    panel.evaluate(
      ([where, dropped, markup]) => {
        const data = new DataTransfer();
        for (const file of dropped as any[]) data.items.add(new File([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], file.name, { type: file.type }));
        if (markup) {
          data.setData('text/html', markup as string);
          data.setData('text/uri-list', 'https://example.com/');
        }
        const target = document.querySelector(where as string)!;
        const over = !target.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }));
        const taken = !target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
        return [over, taken];
      },
      [selector, files, html] as const
    );
  const png = async (color = 'red') => ({ name: 'dropped.png', type: 'image/png', base64: (await plain(20, 20, color).png().toBuffer()).toString('base64') });

  test.beforeEach(async ({ extension }) => {
    await extension.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  });

  test('a pasted screenshot fills the picture field, wherever the cursor is', async ({ extension, nextflow }) => {
    const panel = await extension.openPanel();
    await openTool(panel);
    await expect(panel.getByRole('textbox', { name: 'Note', exact: true })).toBeFocused();
    await paste(panel, { 'image/png': '' });
    await expect(preview(panel)).toBeVisible();
    await run(panel);
    expect((await received(nextflow.runs[0].inputs.photo)).width).toBe(30);
  });

  test('text that comes with a picture of itself is pasted as text', async ({ extension }) => {
    const panel = await extension.openPanel();
    await openTool(panel);
    await paste(panel, { 'image/png': '', 'text/plain': 'from a document' });
    await expect(panel.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('from a document');
    await expect(preview(panel)).toBeHidden();
  });

  test('in the list of tools it waits for one; a tool without a picture field says so', async ({ extension }) => {
    const panel = await extension.openPanel();
    await panel.getByRole('searchbox').focus();
    await paste(panel, { 'image/png': '' });
    await expect(panel.locator('#picked')).toContainText('Choose a tool for the picture.');
    await openTool(panel);
    await expect(preview(panel)).toBeVisible();
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: /^Rewriter/ }).click();
    await paste(panel, { 'image/png': '' });
    await expect(panel.getByRole('alert')).toHaveText('This tool takes no picture.');
  });

  test('a dropped picture goes to the field it is dropped on, else to the first free one', async ({ extension, nextflow }) => {
    nextflow.tools = [tool('Two', [field('front', 'image'), field('back', 'image'), field('doc', 'file')])];
    const panel = await extension.openPanel();
    await openTool(panel, 'Two');
    expect(await drop(panel, '[data-name=back] label', [await png('blue')])).toEqual([true, true]);
    await expect(panel.locator('[data-name=back] img')).toBeVisible();
    expect(await drop(panel, 'h1', [await png('red'), await png('red')])).toEqual([true, true]);
    await expect(panel.locator('[data-name=front] img')).toBeVisible();
    await expect(panel.getByText('Only the first one was added.')).toBeVisible();
    // Not a picture: the one field that takes files.
    await drop(panel, '[data-name=front] label', [{ name: 'a.txt', type: 'text/plain', base64: btoa('hello') }]);
    await expect(panel.getByRole('button', { name: 'Remove a.txt' })).toBeVisible();
    await run(panel);
    const { front, back, doc } = nextflow.runs[0].inputs;
    expect([(await received(front)).colorAt(5, 5), (await received(back)).colorAt(5, 5), doc]).toEqual(['red', 'blue', 'hello']);
  });

  test('a picture dragged from a page as an address only', async ({ extension, nextflow }) => {
    nextflow.pictures['/a.png'] = { type: 'image/png', body: await plain(20, 20).png().toBuffer() };
    const panel = await extension.openPanel();
    await openTool(panel);
    await drop(panel, 'h1', [], `<meta charset=utf-8><img src="${nextflow.url}/a.png">`);
    await expect(panel.getByAltText('Your picture: a.png')).toBeVisible();
  });

  test('a file dropped where it has no use never replaces the panel', async ({ extension }) => {
    const panel = await extension.openPanel();
    await panel.getByRole('button', { name: 'Results' }).click();
    expect(await drop(panel, 'h1', [await png()])).toEqual([true, true]);
    await expect(panel.getByText('Nothing here yet')).toBeVisible();
  });
});

test('fits 320 pixels and has no accessibility problems', async ({ extension }) => {
  const panel = await extension.openPanel();
  await panel.setViewportSize({ width: 320, height: 640 });
  await openTool(panel);
  await photoInput(panel).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: await plain(3000, 200).png().toBuffer() });
  await expect(preview(panel)).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await panel.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page: panel }).analyze()).violations).toEqual([]);
    expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});
