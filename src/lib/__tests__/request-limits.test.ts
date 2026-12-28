/**
 * @jest-environment node
 */
import { readBodyLimited } from '@/lib/request-body';
import { clientIp } from '@/lib/rate-limit';

const post = (body: string, headers: Record<string, string> = {}) => new Request('http://localhost/x', { method: 'POST', body, headers });

describe('readBodyLimited', () => {
  it('returns the body when it fits', async () => {
    expect(await readBodyLimited(post('{"a":1}'), 100)).toBe('{"a":1}');
  });

  it('refuses a body larger than the limit while reading it', async () => {
    expect(await readBodyLimited(post('x'.repeat(101)), 100)).toBeNull();
  });

  it('refuses a declared Content-Length over the limit without reading', async () => {
    expect(await readBodyLimited(post('small', { 'content-length': '5000' }), 100)).toBeNull();
  });

  it('keeps multi-byte characters intact', async () => {
    expect(await readBodyLimited(post('₹ नमस्ते'), 100)).toBe('₹ नमस्ते');
  });
});

describe('clientIp', () => {
  const ip = (headers: Record<string, string>) => clientIp(new Request('http://localhost/x', { headers }));
  afterEach(() => delete process.env.TRUSTED_PROXY_HOPS);

  it("ignores the client's own first X-Forwarded-For entry", () => {
    expect(ip({ 'x-forwarded-for': '6.6.6.6, 203.0.113.7' })).toBe('203.0.113.7');
  });

  it('prefers the Vercel header', () => {
    expect(ip({ 'x-vercel-forwarded-for': '198.51.100.2', 'x-forwarded-for': '6.6.6.6' })).toBe('198.51.100.2');
  });

  it('counts trusted proxy hops from the right', () => {
    process.env.TRUSTED_PROXY_HOPS = '2';
    expect(ip({ 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 10.0.0.2' })).toBe('203.0.113.7');
  });

  it('falls back to X-Real-IP, then unknown', () => {
    expect(ip({ 'x-real-ip': '192.0.2.9' })).toBe('192.0.2.9');
    expect(ip({})).toBe('unknown');
  });
});
