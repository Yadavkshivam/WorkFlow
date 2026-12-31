import 'server-only';
import { lookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { cut } from '@/lib/text';

// The HTTP request node. Builders type the URL, so it is treated as untrusted:
// only http(s), only public addresses (no localhost, private networks or cloud
// metadata), no redirects, a timeout and a response size cap.
//
// The address check runs inside the socket's DNS lookup, so the connection is
// made to exactly the address that was checked (no DNS-rebinding window).

const TIMEOUT_MS = 15_000;
const TOTAL_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const BLOCKED_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'cookie']);

function ipv4ToInt(ip: string) {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inRange(ip: string, cidr: string) {
  const [base, bits] = cidr.split('/');
  const mask = bits === '0' ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

const PRIVATE_V4 = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4'];

// Expands an IPv6 address (any notation, incl. embedded dotted IPv4) to 8 groups.
function ipv6Groups(ip: string): number[] | null {
  let address = ip.toLowerCase().split('%')[0];
  const dotted = address.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (isIP(dotted[1]) !== 4) return null;
    const n = ipv4ToInt(dotted[1]);
    address = `${address.slice(0, -dotted[1].length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part ? part.split(':').map((group) => parseInt(group, 16)) : []);
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill(0), ...tail];
  return groups.some((group) => Number.isNaN(group) || group < 0 || group > 0xffff) ? null : groups;
}

function v4FromGroups(high: number, low: number) {
  return [high >>> 8, high & 0xff, low >>> 8, low & 0xff].join('.');
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return PRIVATE_V4.some((cidr) => inRange(ip, cidr));
  const g = ipv6Groups(ip);
  if (!g) return true; // unparseable: refuse
  const zeroPrefix = (n: number) => g.slice(0, n).every((group) => group === 0);
  if (zeroPrefix(5) && g[5] === 0xffff) return isPrivateAddress(v4FromGroups(g[6], g[7])); // ::ffff:a.b.c.d
  if (zeroPrefix(6)) return g[6] === 0 && g[7] <= 1 ? true : isPrivateAddress(v4FromGroups(g[6], g[7])); // ::, ::1, ::a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return true; // NAT64 64:ff9b::/96 can reach IPv4 inside
  if (g[0] === 0x2002) return true; // 6to4
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true; // link / site local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

export async function assertPublicUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // The address stays out of the message: everyone who can see runs reads it, and it can hold a key.
    throw new Error('HTTP request: the address is not a valid URL. It has to start with https://.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('HTTP request: only http and https URLs are allowed.');
  if (url.username || url.password) throw new Error('HTTP request: put credentials in a header, not in the URL.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new Error('HTTP request: local and internal addresses are not allowed.');
  }
  if (isIP(host) && isPrivateAddress(host)) throw new Error('HTTP request: private network addresses are not allowed.');
  return url;
}

// DNS lookup for the socket: resolves, then refuses private addresses. The
// socket connects to the address returned here, so the check cannot be bypassed.
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    const list = (addresses as { address: string; family: number }[]) ?? [];
    if (list.length === 0) return callback(new Error(`HTTP request: could not resolve ${hostname}.`), '', 0);
    if (list.some(({ address }) => isPrivateAddress(address))) {
      return callback(new Error('HTTP request: private network addresses are not allowed.'), '', 0);
    }
    // Callers that asked for all addresses get the list (Node's lookup overloads).
    if ((options as { all?: boolean }).all) return (callback as unknown as (error: null, addresses: LookupAddress[]) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

export function parseHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const trimmed = text.trim();
  if (!trimmed) return headers;
  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    for (const [key, value] of Object.entries(parsed)) headers[key] = String(value);
  } else {
    for (const line of trimmed.split('\n')) {
      const index = line.indexOf(':');
      if (index > 0) headers[line.slice(0, index).trim()] = line.slice(index + 1).trim();
    }
  }
  for (const key of Object.keys(headers)) {
    if (BLOCKED_HEADERS.has(key.toLowerCase())) delete headers[key];
  }
  return headers;
}

function send(url: URL, method: string, headers: Record<string, string>, body: string) {
  return new Promise<{ status: number; contentType: string; text: string }>((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(
      url,
      { method, headers, lookup: safeLookup, timeout: TIMEOUT_MS },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) {
            request.destroy(new Error('HTTP request: the response is larger than 1 MB.'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () =>
          resolve({ status: response.statusCode ?? 0, contentType: String(response.headers['content-type'] ?? ''), text: Buffer.concat(chunks).toString('utf8') })
        );
        response.on('error', reject);
      }
    );
    request.on('timeout', () => request.destroy(new Error('HTTP request: the server did not answer within 15 seconds.')));
    // `timeout` above only fires when the socket is idle; this caps the whole request.
    const deadline = setTimeout(
      () => request.destroy(new Error(`HTTP request: the server did not finish within ${TOTAL_TIMEOUT_MS / 1000} seconds.`)),
      TOTAL_TIMEOUT_MS
    );
    request.on('close', () => clearTimeout(deadline));
    request.on('error', reject);
    if (body) request.write(body);
    request.end();
  });
}

export async function performHttpRequest(request: { method: string; url: string; headers: string; body: string }) {
  const method = request.method.toUpperCase();
  if (!ALLOWED_METHODS.has(method)) throw new Error(`HTTP request: method ${method} is not supported.`);
  const url = await assertPublicUrl(request.url);
  let headers: Record<string, string>;
  try {
    headers = parseHeaders(request.headers);
  } catch {
    throw new Error('HTTP request: headers must be JSON or "Name: value" lines.');
  }
  if (request.body && !Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = /^\s*[[{]/.test(request.body) ? 'application/json' : 'text/plain';
  }

  const response = await send(url, method, headers, request.body).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.startsWith('HTTP request') ? message : `HTTP request failed: ${message}`);
  });

  if (response.status >= 300 && response.status < 400) {
    throw new Error(`HTTP request: the server redirected (${response.status}); use the final URL instead.`);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`HTTP request: the server answered ${response.status}. ${cut(response.text, 200)}`);
  }

  let body: unknown = response.text;
  if (response.contentType.includes('json') || /^\s*[[{]/.test(response.text)) {
    try {
      body = JSON.parse(response.text);
    } catch {
      body = response.text;
    }
  }
  return { status: response.status, body };
}
