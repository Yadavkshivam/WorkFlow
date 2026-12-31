/** @jest-environment node */
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { collectExtension, problemsOf, websiteAddress, zip } from '../../../scripts/extension-package.mjs';

const SOURCE = path.resolve(__dirname, '../../../chrome-extension');
const ORIGIN = 'https://tools.acme-shop.in';

describe('the address', () => {
  it('is the origin of a public https website', () => {
    expect(websiteAddress(' https://tools.acme-shop.in/w/me?x=1 ')).toBe(ORIGIN);
    expect(websiteAddress('https://tools.acme-shop.in:8443')).toBe('https://tools.acme-shop.in:8443');
    expect(websiteAddress('http://127.0.0.1:3000/', { allowHttp: true })).toBe('http://127.0.0.1:3000');
  });
  it.each([
    [undefined, 'Say which'], ['', 'Say which'], ['tools.acme-shop.in', 'full address'], ['http://tools.acme-shop.in', 'https://'], ['ftp://tools.acme-shop.in', 'https://'], ['https://localhost:3000', 'your own computer'], ['https://127.0.0.1', 'your own computer'],
    ['https://192.168.1.4', 'your own computer'], ['https://[::1]', 'your own computer'], ['https://office.local', 'your own computer'], ['https://nextflow.example.com', 'placeholder'], ['https://intranet', 'not a public'], ['https://me:pw@tools.acme-shop.in', 'user name'], ['javascript:alert(1)', 'https://'],
  ])('refuses %p', (address, message) => {
    expect(() => websiteAddress(address)).toThrow(message);
  });
});

describe('the zip for the store', () => {
  const files = collectExtension(SOURCE, ORIGIN);
  const text = (name: string) => files.get(name)!.toString();
  const manifest = JSON.parse(text('manifest.json'));

  it('holds exactly what the extension uses', () => {
    expect([...files.keys()]).toEqual([
      'api.js', 'background.js', 'config.js', 'connection.js', 'create.js', 'dom.js', 'drafts.js', 'form.js', 'icons/icon128.png', 'icons/icon16.png', 'icons/icon32.png', 'icons/icon48.png',
      'limits.js', 'manifest.json', 'menu.js', 'options.html', 'options.js', 'page.js', 'panel.html', 'panel.js', 'picture.js', 'result.js', 'runs.js', 'store.js', 'styles.css',
    ]);
  });

  it('is made for the one address, with no more access than needed', () => {
    expect(text('config.js')).toContain(`DEFAULT_BASE_URL = "${ORIGIN}"`);
    expect(manifest).toEqual(expect.objectContaining({ host_permissions: [`${ORIGIN}/*`], optional_host_permissions: ['https://*/*'], permissions: ['storage', 'activeTab', 'scripting', 'sidePanel', 'contextMenus', 'identity'] }));
    expect(manifest).not.toHaveProperty('key');
    expect(text('manifest.json') + text('config.js')).not.toMatch(/localhost|127\.0\.0\.1/);
    expect(manifest.description.length).toBeLessThanOrEqual(132);
  });

  it('can be unpacked again to the same files', () => {
    const bytes = zip(files);
    expect(zip(collectExtension(SOURCE, ORIGIN))).toEqual(bytes);
    let at = 0;
    for (const [name, content] of files) {
      expect(bytes.readUInt32LE(at)).toBe(0x04034b50);
      const packed = bytes.readUInt32LE(at + 18);
      const start = at + 30 + bytes.readUInt16LE(at + 26);
      expect(bytes.subarray(at + 30, start).toString()).toBe(name);
      expect(inflateRawSync(bytes.subarray(start, start + packed)).equals(content)).toBe(true);
      at = start + packed;
    }
    expect(bytes.readUInt32LE(at)).toBe(0x02014b50);
    expect(bytes.readUInt16LE(bytes.length - 12)).toBe(files.size);
  });

  it.each<[string, (dir: string) => void, RegExp]>([
    ['a missing icon', (dir) => rmSync(path.join(dir, 'icons/icon48.png')), /icon48\.png is used but does not exist/],
    ['an icon of another size', (dir) => cpSync(path.join(dir, 'icons/icon16.png'), path.join(dir, 'icons/icon128.png')), /is 16x16 pixels, not 128x128/],
    ['a key', (dir) => writeFileSync(path.join(dir, 'dom.js'), `${readFileSync(path.join(dir, 'dom.js'))}\nconst k = 'nfk_${'a1'.repeat(12)}';`), /dom\.js seems to contain a key/],
    ['a script from the web', (dir) => writeFileSync(path.join(dir, 'options.html'), '<script src="https://cdn.example.com/x.js"></script>'), /does not allow code/],
    ['a script that is imported from the web', (dir) => writeFileSync(path.join(dir, 'dom.js'), "import x from 'https://cdn.example.com/x.js';"), /does not allow code/],
    ['a file that does not exist', (dir) => writeFileSync(path.join(dir, 'options.js'), "import './config.js';\nimport { x } from './gone.js';"), /gone\.js is used but does not exist/],
    ['text run as code', (dir) => writeFileSync(path.join(dir, 'dom.js'), `${readFileSync(path.join(dir, 'dom.js'))}\neval('1');`), /runs text as code/],
    ['a wrong version', (dir) => change(dir, { version: '2.0-beta' }), /not a version/],
    ['a long description', (dir) => change(dir, { description: 'x'.repeat(133) }), /1 to 132 characters; it has 133/],
    ['scripts on every page', (dir) => change(dir, { content_scripts: [{ matches: ['<all_urls>'], js: ['dom.js'] }] }), /content_scripts/],
  ])('is not made with %s', (_what, spoil, message) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nextflow-package-'));
    try {
      cpSync(SOURCE, dir, { recursive: true });
      spoil(dir);
      expect(() => collectExtension(dir, ORIGIN)).toThrow(message);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('notices a developer address and a wrong permission', () => {
    const wrong = new Map(files).set('config.js', Buffer.from("export const DEFAULT_BASE_URL = 'http://localhost:3000';"));
    expect(problemsOf(wrong, ORIGIN)).toEqual([expect.stringContaining('config.js names')]);
    expect(problemsOf(files, 'https://other.in')).toEqual([expect.stringContaining('host_permissions')]);
  });
});

describe('docs/CHROME_WEB_STORE.md', () => {
  const docs = path.resolve(__dirname, '../../../docs');
  const guide = readFileSync(path.join(docs, 'CHROME_WEB_STORE.md'), 'utf8');
  const manifest = JSON.parse(readFileSync(path.join(SOURCE, 'manifest.json'), 'utf8'));

  it('gives a reason for every permission, and the summary as it is', () => {
    for (const permission of manifest.permissions) expect(guide).toMatch(new RegExp(`^\\| \`${permission}\` \\| .{40,}`, 'm'));
    expect(guide).toContain(`*${manifest.description}* (from the manifest, ${manifest.description.length} of 132`);
  });

  it('names pictures that exist in the size the store wants', () => {
    const size = (name: string) => {
      const png = readFileSync(path.join(docs, 'chrome-web-store', name));
      return [png.readUInt32BE(16), png.readUInt32BE(20)];
    };
    const pictures = readdirSync(path.join(docs, 'chrome-web-store')).filter((name) => name.startsWith('screenshot-'));
    expect(pictures).toHaveLength(4);
    for (const name of pictures) expect(size(name)).toEqual([1280, 800]);
    expect(size('promo-tile-440x280.png')).toEqual([440, 280]);
  });
});

function change(dir: string, patch: object) {
  const file = path.join(dir, 'manifest.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...patch }));
}
