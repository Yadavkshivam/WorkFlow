/** @jest-environment node */
import { buildCsp, clerkFrontendHost } from '../csp';

jest.mock('server-only', () => ({}));
import { assertRateLimitConfigured, RateLimitConfigError } from '../rate-limit';

// pk_test_ + base64("example.clerk.accounts.dev$")
const devKey = `pk_test_${Buffer.from('example.clerk.accounts.dev$').toString('base64')}`;

describe('Content-Security-Policy', () => {
  it('derives the Clerk host from the publishable key and rejects junk', () => {
    expect(clerkFrontendHost(devKey)).toBe('https://example.clerk.accounts.dev');
    expect(clerkFrontendHost('pk_test_###')).toBeNull();
    expect(clerkFrontendHost(undefined)).toBeNull();
  });

  it('is strict in production', () => {
    const csp = buildCsp({ isDev: false, clerkPublishableKey: devKey, sentryDsn: 'https://abc@o1.ingest.sentry.io/2' });
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toMatch(/connect-src [^;]*https:\/\/example\.clerk\.accounts\.dev/);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/o1\.ingest\.sentry\.io/);
    expect(csp).not.toContain('ws:');
  });

  it('allows the dev runtime only in development', () => {
    const csp = buildCsp({ isDev: true });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain('ws:');
    expect(csp).not.toContain('upgrade-insecure-requests');
  });
});

describe('the page that connects a Chrome extension', () => {
  it('cannot be framed, tells no other site its address, and may end at the extension', async () => {
    const { default: config } = await import('../../../next.config');
    // Of rules that match the same address, the last one wins.
    const rules = (await config.headers!()).filter(({ source }) => ['/:path*', '/((?!f/).*)', '/connect/:path*'].includes(source));
    expect(rules).toHaveLength(3);
    const headers = Object.fromEntries(rules.flatMap((rule) => rule.headers).map(({ key, value }) => [key, value]));
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Referrer-Policy']).toBe('same-origin');
    expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'none'");
    expect(headers['Content-Security-Policy']).toMatch(/form-action 'self' https:\/\/\*\.chromiumapp\.org /);
  });
});

describe('search engines', () => {
  it('are told to leave everything but the public pages out', async () => {
    const { default: config } = await import('../../../next.config');
    const rule = (await config.headers!()).find(({ headers }) => headers.some(({ key }) => key === 'X-Robots-Tag'))!;
    const areas = rule.source.match(/:area\((.*)\)/)![1].split('|');
    // Every top-level folder is either public or listed.
    const { readdirSync } = await import('node:fs');
    const folders = readdirSync('src/app', { withFileTypes: true }).filter((item) => item.isDirectory() && !item.name.startsWith('(')).map((item) => item.name);
    expect([...areas].sort()).toEqual([...folders.filter((name) => name !== 'llms.txt'), 'sign-in', 'sign-up'].sort());
  });
});

describe('rate limiter configuration', () => {
  const upstash = { UPSTASH_REDIS_REST_URL: 'https://x.upstash.io', UPSTASH_REDIS_REST_TOKEN: 't' };

  it('refuses in-memory limits in production', () => {
    expect(() => assertRateLimitConfigured({ NODE_ENV: 'production' })).toThrow(RateLimitConfigError);
  });

  it('allows the single-instance opt-out and Upstash', () => {
    expect(assertRateLimitConfigured({ NODE_ENV: 'production', RATE_LIMIT_ALLOW_MEMORY: 'true' })).toBe(false);
    expect(assertRateLimitConfigured({ NODE_ENV: 'production', ...upstash })).toBe(true);
  });

  it('uses memory in development and tests', () => {
    expect(assertRateLimitConfigured({ NODE_ENV: 'development' })).toBe(false);
  });
});

describe('startup check', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('refuses to start a production server without a shared rate limiter', async () => {
    const { register } = await import('../../instrumentation');
    process.env = { ...saved, NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '', RATE_LIMIT_ALLOW_MEMORY: '', SENTRY_DSN: '' };
    await expect(register()).rejects.toBeInstanceOf(RateLimitConfigError);
    process.env.RATE_LIMIT_ALLOW_MEMORY = 'true';
    await expect(register()).resolves.toBeUndefined();
  });
});
