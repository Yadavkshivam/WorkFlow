import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test as base, chromium, expect, type BrowserContext, type CDPSession, type Page, type Worker } from '@playwright/test';
import { FakeNextFlow, KEY, PERSON_KEY } from './fake-nextflow';

export { expect };

const SOURCE = path.resolve(__dirname, '../chrome-extension');

/**
 * Permission prompts belong to Chrome itself and can't be answered in a test,
 * so the copy under test may reach local addresses from the start. `strict`
 * tests leave the extension as it ships.
 */
function extensionCopy(strict: boolean, baseUrl: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nextflow-extension-'));
  cpSync(SOURCE, dir, { recursive: true });
  if (!strict) {
    const file = path.join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...manifest, host_permissions: ['http://127.0.0.1/*', 'http://localhost/*'] }));
  }
  if (baseUrl) writeFileSync(path.join(dir, 'config.js'), `export const DEFAULT_BASE_URL = '${baseUrl}';`);
  return dir;
}

type Fixtures = {
  strict: boolean;
  /** Connected to the fake server before the test starts. */
  connected: boolean;
  /** Made for one address, like the zip for the Chrome Web Store. */
  forOneAddress: boolean;
  nextflow: FakeNextFlow;
  extension: Extension;
};

export class Extension {
  private constructor(
    private dir: string,
    private profile: string,
    public context: BrowserContext,
    public worker: Worker,
    readonly id: string
  ) {}

  static async launch(dir: string, profile: string) {
    const executablePath = process.env.CHROMIUM_PATH || undefined;
    const context = await chromium.launchPersistentContext(profile, {
      // The full browser: the smaller headless shell has no extensions.
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
      headless: true,
      args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, '--no-proxy-server', '--enable-unsafe-extension-debugging'], // the last one: older versions need it for clickIcon
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // Right after it is installed, for a few milliseconds, nothing listens for clicks yet.
    await expect.poll(() => worker.evaluate(() => (globalThis as any).chrome.action?.onClicked.hasListeners())).toBe(true);
    return new Extension(dir, profile, context, worker, new URL(worker.url()).host);
  }

  async restartBrowser() {
    await this.context.close();
    const { context, worker } = await Extension.launch(this.dir, this.profile);
    Object.assign(this, { context, worker });
  }

  /** panel.html in a tab: the same page as the side panel, with everything Playwright can do. */
  async openPanel() {
    const page = await this.context.newPage();
    await page.goto(`chrome-extension://${this.id}/panel.html`);
    return page;
  }

  async connect(baseUrl: string, apiKey = KEY) {
    await this.worker.evaluate(
      (settings) => (globalThis as any).chrome.storage.local.set(settings),
      { baseUrl, apiKey, person: null, connectionId: `${baseUrl} ${apiKey}`, apps: null, runs: [], drafts: [], newRequest: '' }
    );
  }

  /** Connected with someone's own account, as after pressing Connect. */
  async connectPerson(baseUrl: string) {
    await this.connect(baseUrl, PERSON_KEY);
    await this.worker.evaluate(() => (globalThis as any).chrome.storage.local.set({ person: { workspace: 'Acme Ltd', account: 'ann@example.com' } }));
  }

  async openSettings() {
    const page = await this.context.newPage();
    await page.goto(`chrome-extension://${this.id}/options.html`);
    return page;
  }

  /** The window of the website that opens for Connect, once it has loaded. */
  async connectWindow() {
    const isIt = (page: Page) => page.url().includes('/connect/chrome?');
    await expect.poll(() => this.context.pages().some(isIt)).toBe(true);
    return this.context.pages().find(isIt)!;
  }

  async openPage(url: string) {
    const page = await this.context.newPage();
    await page.goto(url);
    return page;
  }

  /**
   * Chooses an item of the right-click menu. The menu itself is drawn by the
   * operating system, so Chrome's message about the click is sent instead,
   * with what Chrome would send: the selected text without its line breaks,
   * or the address of the picture (a selector).
   */
  async chooseMenuItem(page: Page, menuItemId: string, { frameUrl, editable = false, picture }: { frameUrl?: string; editable?: boolean; picture?: string } = {}) {
    await page.bringToFront();
    const frame = frameUrl ? page.frames().find((item) => item.url() === frameUrl)! : page.mainFrame();
    const selected = await frame.evaluate(() => {
      const box = document.activeElement as HTMLTextAreaElement | null;
      return (box?.selectionStart != null ? box.value.slice(box.selectionStart, box.selectionEnd!) : '') || String(getSelection());
    });
    const srcUrl = picture && (await frame.locator(picture).evaluate((image: HTMLImageElement) => image.currentSrc));
    // Chrome numbers frames in its own way; the debugger knows which number is which page.
    const info = { menuItemId, editable, pageUrl: page.url(), selectionText: selected.replace(/\s+/g, ' ').trim(), ...(frameUrl ? { frameUrl } : {}), ...(srcUrl ? { srcUrl, mediaType: 'image' } : {}) };
    await this.worker.evaluate(async (click) => {
      const { chrome } = globalThis as any;
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      let frameId = 0;
      if (click.frameUrl) {
        // Frames of the page are numbered upwards; find the one with this address, or the one that can't be read.
        const readable = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => location.href });
        frameId = readable.find((item: any) => item.result === click.frameUrl)?.frameId;
        for (let id = 1; frameId === undefined; id += 1) {
          const error = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [id] }, func: () => 1 }).catch((reason: Error) => reason.message);
          if (typeof error === 'string' && !error.startsWith('No frame')) frameId = id;
        }
      }
      chrome.contextMenus.onClicked.dispatch({ ...click, frameId }, tab);
    }, info);
  }

  storage<T = any>(key: string, area = 'local'): Promise<T> {
    return this.worker.evaluate(async ([name, from]) => (await (globalThis as any).chrome.storage[from].get(name))[name], [key, area]);
  }

  /** A real click on the toolbar icon, with the page access Chrome gives for it. */
  async clickIcon(page: Page) {
    const browser = await this.context.browser()!.newBrowserCDPSession();
    const { targetInfos } = (await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] } as any)) as any;
    const tab = targetInfos.find((target: any) => target.url === page.url());
    await browser.send('Extensions.triggerAction' as any, { id: this.id, targetId: tab.targetId } as any);
  }

  /** The real side panel, once it is open. Playwright does not list it as a page, so it is reached over CDP. */
  async sidePanel(): Promise<SidePanel> {
    const browser = await this.context.browser()!.newBrowserCDPSession();
    let target: any;
    await expect
      .poll(async () => {
        const { targetInfos } = (await browser.send('Target.getTargets')) as any;
        target = targetInfos.find((item: any) => item.url === `chrome-extension://${this.id}/panel.html`);
        return Boolean(target);
      })
      .toBe(true);
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
    return new SidePanel(browser, sessionId);
  }
}

export class SidePanel {
  private last = 0;
  private waiting = new Map<number, (message: any) => void>();
  constructor(
    private browser: CDPSession,
    private sessionId: string
  ) {
    browser.on('Target.receivedMessageFromTarget', (event) => {
      const message = JSON.parse(event.message);
      this.waiting.get(message.id)?.(message);
    });
  }

  /** Runs code in the panel as if the person had just clicked. */
  async evaluate<T>(code: string): Promise<T> {
    const id = ++this.last;
    const answer = new Promise<any>((resolve) => this.waiting.set(id, resolve));
    const params = { expression: code, awaitPromise: true, returnByValue: true, userGesture: true };
    await this.browser.send('Target.sendMessageToTarget', { sessionId: this.sessionId, message: JSON.stringify({ id, method: 'Runtime.evaluate', params }) });
    const { result } = await answer;
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  text() {
    return this.evaluate<string>("document.body?.innerText ?? ''");
  }
  /** Clicks the visible button with this text (or label). */
  async click(name: string) {
    const find = `[...document.querySelectorAll('button')].find((b) => b.checkVisibility() && !b.dataset.busy && (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(name)}))`;
    await expect.poll(() => this.evaluate(`Boolean(${find})`)).toBe(true);
    await this.evaluate(`${find}.click()`);
  }
}

export const test = base.extend<Fixtures>({
  strict: [false, { option: true }],
  connected: [true, { option: true }],
  forOneAddress: [false, { option: true }],

  nextflow: async ({}, provide) => {
    const server = new FakeNextFlow();
    await server.listen();
    await provide(server);
    await server.close();
  },

  extension: async ({ strict, connected, forOneAddress, nextflow }, provide) => {
    const dir = extensionCopy(strict, forOneAddress ? nextflow.url : '');
    const profile = mkdtempSync(path.join(tmpdir(), 'nextflow-profile-'));
    const extension = await Extension.launch(dir, profile);
    if (connected) await extension.connect(nextflow.url);
    await provide(extension);
    await extension.context.close();
    for (const folder of [dir, profile]) rmSync(folder, { recursive: true, force: true });
  },
});
