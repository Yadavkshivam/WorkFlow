import 'server-only';

/**
 * Where people reach this app: APP_URL, or what the proxy in front of it says.
 * Never the address the server listens on (http://0.0.0.0:3000 in a container).
 */
export function appOrigin(headers: Headers, fallback = 'http://localhost:3000') {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  const first = (name: string) => headers.get(name)?.split(',')[0].trim();
  const host = first('x-forwarded-host') || first('host');
  if (!host) return new URL(fallback).origin;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host);
  return `${first('x-forwarded-proto') || (local ? 'http' : 'https')}://${host}`;
}
