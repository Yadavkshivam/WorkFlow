/**
 * @jest-environment node
 *
 * Settings outside src/ that broke before and that no other test runs.
 */
import { readFileSync } from 'node:fs';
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
