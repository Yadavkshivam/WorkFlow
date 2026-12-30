// Zips chrome-extension/ into dist/nextflow-apps-extension-<version>.zip,
// ready to share or to upload to the Chrome Web Store.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const source = path.join(root, 'chrome-extension');
const manifest = JSON.parse(readFileSync(path.join(source, 'manifest.json'), 'utf8'));
const outDir = path.join(root, 'dist');
const outFile = path.join(outDir, `nextflow-apps-extension-${manifest.version}.zip`);

mkdirSync(outDir, { recursive: true });
rmSync(outFile, { force: true });
const copy = mkdtempSync(path.join(tmpdir(), 'nextflow-extension-'));
cpSync(source, copy, { recursive: true });
// "key" fixes the id of the unpacked folder. The Web Store gives its own id and refuses it.
delete manifest.key;
writeFileSync(path.join(copy, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
// The README is for developers; Chrome only needs the extension files.
execFileSync('zip', ['-r', '-X', outFile, '.', '-x', 'README.md', '-x', '.*'], { cwd: copy, stdio: 'inherit' });
rmSync(copy, { recursive: true });
console.log(`\nCreated ${path.relative(root, outFile)}`);
