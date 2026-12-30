// Makes the Chrome extension ready for one NextFlow address: collects exactly
// the files it uses, fills in the address, checks everything the Chrome Web
// Store or a reviewer would stumble over, and zips it. Used by
// package-extension.mjs (npm run extension:zip) and by the tests.
// Only Node, no zip program, so it works the same on a Mac, Linux and Windows.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';

const TEXT = /\.(js|html|css|json)$/;
const LOCAL = /^(localhost|.*\.localhost|.*\.local|127\..*|0\.0\.0\.0|10\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*|\[.*\])$/;
// Keys of NextFlow and of the services it uses, and the key that fixes the id of the unpacked folder.
const SECRET = /\b(nfk|gsk|sk|pk|whsec|re)_[A-Za-z0-9_]{12,}|\bsk-[A-Za-z0-9-]{16,}|BEGIN [A-Z ]*PRIVATE KEY|\bMII[A-Za-z0-9+/]{40,}/;

/** "https://app.example.com/anything" -> "https://app.example.com". Throws when people could not use it. */
export function websiteAddress(value, { allowHttp = false } = {}) {
  const text = String(value ?? '').trim();
  if (!text) throw new Error('Say which NextFlow address the extension is for, e.g. npm run extension:zip -- https://nextflow.your-company.com (or set APP_URL).');
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`"${text}" is not a full address. It has to start with https://.`);
  }
  if (url.username || url.password) throw new Error('The address must not contain a user name or password.');
  if (allowHttp && url.protocol === 'http:') return url.origin;
  if (url.protocol !== 'https:') throw new Error(`"${text}" has to start with https://. (For a test on this computer add --allow-http.)`);
  if (!allowHttp && LOCAL.test(url.hostname)) throw new Error(`${url.hostname} only exists on your own computer or network. Use the public address of your website.`);
  if (/(^|\.)example\.(com|org|net)$|\.(example|invalid|test)$/.test(url.hostname)) throw new Error(`${url.hostname} is a placeholder. Use the address of your own website.`);
  if (!allowHttp && !url.hostname.includes('.')) throw new Error(`${url.hostname} is not a public address.`);
  return url.origin;
}

/** The manifest for the store. `key` belongs to the unpacked folder; the store refuses it. */
export function storeManifest({ key: _key, ...manifest }, origin) {
  return {
    ...manifest,
    // Its own website, so nobody is asked for it again after installing.
    host_permissions: [`${origin}/*`],
    // Pictures and frames of other websites, asked for one by one. Plain http is only for development.
    optional_host_permissions: (manifest.optional_host_permissions ?? []).filter((pattern) => pattern.startsWith('https://')),
  };
}

function manifestFiles(manifest) {
  return [
    manifest.background?.service_worker,
    manifest.side_panel?.default_path,
    manifest.options_ui?.page,
    manifest.action?.default_popup,
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
  ].filter(Boolean);
}

/** What a file loads, as paths from the root of the extension. */
function loadedBy(name, text) {
  const found = [];
  const collect = (pattern) => {
    for (const match of text.matchAll(pattern)) found.push(match[1]);
  };
  if (name.endsWith('.js')) {
    collect(/^\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]/gm);
    collect(/^\s*import\s*['"]([^'"]+)['"]/gm);
    collect(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g);
  } else if (name.endsWith('.html')) {
    collect(/<(?:script|img|iframe|source)\b[^>]*\bsrc=["']([^"']+)["']/gi);
    collect(/<link\b[^>]*\bhref=["']([^"']+)["']/gi);
  } else if (name.endsWith('.css')) {
    collect(/url\(\s*["']?([^"')]+)["']?\s*\)/g);
    collect(/@import\s+["']([^"']+)["']/g);
  }
  return found
    .filter((file) => !/^(data|blob):/.test(file))
    .map((file) => {
      if (/^([a-z]+:)?\/\//i.test(file)) throw new Error(`${name} loads ${file}. The store does not allow code or styles from the web.`);
      return path.posix.normalize(path.posix.join(path.posix.dirname(name), file));
    });
}

const pngSize = (bytes) => (bytes.subarray(1, 4).toString() === 'PNG' ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : null);

/** Everything wrong with an extension, given its files (name -> Buffer). */
export function problemsOf(files, origin) {
  const problems = [];
  const manifest = JSON.parse(files.get('manifest.json').toString());
  if (manifest.manifest_version !== 3) problems.push('manifest_version has to be 3.');
  if (!/^\d{1,5}(\.\d{1,5}){0,3}$/.test(manifest.version ?? '')) problems.push(`"${manifest.version}" is not a version Chrome accepts, such as 2.0.1.`);
  if (!manifest.name || manifest.name.length > 75) problems.push('The name has to have 1 to 75 characters.');
  if (!manifest.description || manifest.description.length > 132) problems.push(`The description has to have 1 to 132 characters; it has ${manifest.description?.length ?? 0}.`);
  if (manifest.key) problems.push('The manifest still has "key".');
  if (manifest.content_scripts) problems.push('No script may run on pages by itself (content_scripts).');
  if (JSON.stringify(manifest.host_permissions) !== JSON.stringify([`${origin}/*`])) problems.push('host_permissions has to be the website address and nothing else.');
  for (const [size, file] of Object.entries({ 128: undefined, ...manifest.icons, ...manifest.action?.default_icon })) {
    const real = file && files.has(file) ? pngSize(files.get(file)) : null;
    if (!real) problems.push(`The icon of ${size} pixels is missing or not a PNG.`);
    else if (real[0] !== Number(size) || real[1] !== Number(size)) problems.push(`${file} is ${real.join('x')} pixels, not ${size}x${size}.`);
  }
  const local = /localhost|127\.0\.0\.1|\[::1\]/;
  for (const name of ['manifest.json', 'config.js']) {
    if (origin.startsWith('https:') && local.test(files.get(name)?.toString() ?? '')) problems.push(`${name} names an address of a developer's computer.`);
  }
  for (const [name, bytes] of files) {
    if (!TEXT.test(name)) continue;
    const text = bytes.toString();
    if (SECRET.test(text)) problems.push(`${name} seems to contain a key.`);
    if (/\beval\s*\(|new Function\s*\(/.test(text)) problems.push(`${name} runs text as code, which the store does not allow.`);
  }
  return problems;
}

/** The files of the extension for `origin`, by name, in a fixed order. Throws when something is wrong. */
export function collectExtension(source, origin) {
  const manifest = storeManifest(JSON.parse(readFileSync(path.join(source, 'manifest.json'), 'utf8')), origin);
  const files = new Map([
    ['manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)],
    ['config.js', Buffer.from(`// The address of NextFlow this extension is made for.\nexport const DEFAULT_BASE_URL = ${JSON.stringify(origin)};\n`)],
  ]);
  // Follows what each file loads, so nothing for developers gets in and nothing is forgotten.
  const visited = new Set(['manifest.json']);
  const todo = [...manifestFiles(manifest)];
  while (todo.length) {
    const name = path.posix.normalize(todo.pop());
    if (visited.has(name)) continue;
    visited.add(name);
    const file = path.join(source, name);
    if (name.startsWith('..') || !existsSync(file)) throw new Error(`${name} is used but does not exist in the extension.`);
    if (!files.has(name)) files.set(name, readFileSync(file));
    if (TEXT.test(name)) todo.push(...loadedBy(name, files.get(name).toString()));
  }
  if (!visited.has('config.js')) throw new Error('Nothing uses config.js, so the address would have no effect.');
  const problems = problemsOf(files, origin);
  if (problems.length) throw new Error(`The extension is not ready:\n- ${problems.join('\n- ')}`);
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
}

// ── Zip ────────────────────────────────────────────────────────────────────

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => (bytes.reduce((crc, byte) => CRC[(crc ^ byte) & 255] ^ (crc >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

export function zip(files) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, bytes] of files) {
    const path = Buffer.from(name);
    const packed = deflateRawSync(bytes, { level: 9 });
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // version needed
    common.writeUInt16LE(0x0800, 2); // names are UTF-8
    common.writeUInt16LE(8, 4); // deflate
    common.writeUInt32LE(0x00210000, 6); // 1 January 1980: no build time inside
    common.writeUInt32LE(crc32(bytes), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(bytes.length, 18);
    common.writeUInt16LE(path.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, path, packed]);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE((0o100644 << 16) >>> 0, 6);
    rest.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x03', 'latin1'), common, rest, path]));
    parts.push(local);
    offset += local.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, list, end]);
}
