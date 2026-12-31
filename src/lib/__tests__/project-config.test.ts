/**
 * @jest-environment node
 *
 * Settings outside src/ that broke before and that no other test runs.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const read = (file: string) => readFileSync(path.resolve(__dirname, '../../..', file), 'utf8');

describe('secret scan', () => {
  it('ignores only complete, exact values', () => {
    const list = read('.gitleaks.toml').match(/regexes = \[([\s\S]*)\n\]/)![1];
    const values = [...list.matchAll(/'''(.*)'''/g)].map((match) => match[1]);
    expect(values.length).toBeGreaterThan(0);
    // From start to end, with no character that could stand for others.
    for (const value of values) expect(value).toMatch(/^\^(?:[\w/=-]|\\\+)+\$$/);
    expect(read('.gitleaks.toml')).not.toMatch(/^\s*(paths|commits|stopwords)\b/m);
  });
});

describe('servers for tests', () => {
  it.each(['.github/workflows/ci.yml', 'playwright.config.ts', 'package.json', 'Dockerfile', 'docker-compose.yml'])('%s never starts Next.js as 127.0.0.1, where it hangs', (file) => {
    expect(read(file)).not.toMatch(/next (start|dev)[^\n]*127\.0\.0\.1|HOSTNAME=127/);
  });
});

// Sentry's build plugin asks for a glob with a known hole (GHSA-ph72-6qx5-m2gq,
// BUG-22). package.json gives it exactly 15.0.15: from 15.0.16 on its filter for
// source maps breaks. What it uses must work.
describe('the glob in Sentry’s build plugin', () => {
  const plugin = path.resolve(__dirname, '../../../node_modules/@sentry/bundler-plugins');

  it('is a repaired version', () => {
    const { version } = JSON.parse(read('package-lock.json')).packages['node_modules/@sentry/bundler-plugins/node_modules/glob'];
    const [major, minor, patch] = version.split('.').map(Number);
    expect(major * 1e6 + minor * 1e3 + patch).toBeGreaterThan(15_000_003);
  });

  it('finds and filters source maps as the plugin does', () => {
    const script = `
      const { globFiles } = require(${JSON.stringify(path.join(plugin, 'build/cjs/core/glob.js'))});
      const filter = require(${JSON.stringify(path.join(plugin, 'build/cjs/core/upload-filter.js'))});
      const createUploadFilter = filter.createUploadFilter;
      const keep = createUploadFilter({ sourcemaps: { assets: ['src/lib/**'], ignore: ['**/auth/**'] } });
      globFiles('src/lib/{json,auth/roles}.ts', { ignore: ['**/auth/**'] }).then((files) => console.log(JSON.stringify([files, keep('src/lib/json.ts'), keep('src/lib/auth/roles.ts'), keep('src/app/page.tsx')])));`;
    const root = path.resolve(__dirname, '../../..');
    const { stdout, stderr } = spawnSync(process.execPath, ['-e', script], { cwd: root, encoding: 'utf8' });
    expect(stderr).toBe('');
    expect(JSON.parse(stdout)).toEqual([[path.join(root, 'src/lib/json.ts')], true, false, false]);
  });
});

describe('migrations', () => {
  // The guide said that none of them stops the running app; one did (R-5).
  it('that write a table anew give up on a lock and are explained in the guide', () => {
    const names = readdirSync(path.resolve(__dirname, '../../../prisma/migrations')).filter((name) => /^\d{14}_/.test(name));
    // Those up to here were on main before the rule, and one that has run is never edited.
    const rewriting = names.filter((name) => name > '20261225010000_usage_ai_tokens' && /ALTER COLUMN "?\w+"? (SET DATA )?TYPE/i.test(read(`prisma/migrations/${name}/migration.sql`)));
    expect(rewriting).toEqual(['20261231040000_answers_keep_their_order']);
    for (const name of rewriting) {
      expect(read(`prisma/migrations/${name}/migration.sql`)).toMatch(/^SET lock_timeout = '\d+s';$/m);
      expect(read('docs/DEPLOYMENT.md')).toContain(`migrate resolve --rolled-back ${name}`);
    }
  });
});

describe('continuous integration', () => {
  it('tests the extension in a browser it installs itself', () => {
    const job = read('.github/workflows/ci.yml').split('  chrome-extension:')[1].split('  docker-image:')[0];
    expect(job.indexOf('npx playwright install --with-deps chromium')).toBeGreaterThan(0);
    expect(job.indexOf('npm run test:extension')).toBeGreaterThan(job.indexOf('npx playwright install'));
    // Nothing in the tests may depend on one computer.
    for (const file of ['e2e-extension/playwright.config.ts', 'e2e-extension/fixtures.ts', 'e2e-extension/fake-nextflow.ts']) expect(read(file)).not.toMatch(/\/opt\/|\/home\/|\/Users\//);
  });
});

describe('npm run check:env', () => {
  const good = {
    DATABASE_URL: 'postgresql://u:p@db.neon.tech/x', NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_live_x', CLERK_SECRET_KEY: 'live', APP_URL: 'https://tools.acme-shop.in', APP_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'), CRON_SECRET: 'x', GROQ_API_KEY: 'x',
    R2_ACCOUNT_ID: 'x', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x', R2_BUCKET: 'x', UPSTASH_REDIS_REST_URL: 'x', UPSTASH_REDIS_REST_TOKEN: 'x', CHROME_EXTENSION_IDS: 'a'.repeat(32),
  };
  // In an empty folder, so no .env file of this computer is read.
  const check = (change: Record<string, string>) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.resolve(__dirname, '../../../scripts/check-env.mjs')], { cwd: tmpdir(), env: { PATH: process.env.PATH, ...good, ...change } as unknown as NodeJS.ProcessEnv, encoding: 'utf8' });
    return { status, text: stdout + stderr };
  };
  it('accepts complete settings and names what is wrong', () => {
    expect(check({})).toEqual(expect.objectContaining({ status: 0 }));
    expect(check({ APP_URL: 'https://app.example.com' }).text).toContain('FAIL  APP_URL is still the example');
    expect(check({ APP_URL: 'tools.acme-shop.in' }).text).toContain('FAIL  APP_URL is not a full address');
    expect(check({ NEXT_PUBLIC_CHROME_STORE_URL: 'https://evil.example/x' }).status).toBe(1);
    expect(check({ NEXT_PUBLIC_CHROME_STORE_URL: `https://chromewebstore.google.com/detail/nextflow/${'a'.repeat(32)}` })).toEqual(expect.objectContaining({ status: 0 }));
    expect(check({ NEXT_PUBLIC_CHROME_STORE_URL: `https://chromewebstore.google.com/detail/nextflow/${'b'.repeat(32)}` }).text).toContain('warn  NEXT_PUBLIC_CHROME_STORE_URL shows');
    expect(check({ NEXT_PUBLIC_CHROME_STORE_URL: 'https://chromewebstore.google.com/detail/x', CHROME_EXTENSION_IDS: '' }).text).toContain('FAIL  CHROME_EXTENSION_IDS is missing');
  });
});
