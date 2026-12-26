/**
 * @jest-environment node
 *
 * The HTTP request step with caller-supplied values: they must not add
 * headers or change the URL's shape.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { Edge, Node } from '@xyflow/react';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/db', () => ({ db: {} }));
const sent: { method: string; url: string; headers: string; body: string }[] = [];
jest.mock('@/lib/execution/http-node', () => ({
  performHttpRequest: async (request: { method: string; url: string; headers: string; body: string }) => {
    sent.push(request);
    return { status: 200, body: { ok: true } };
  },
  parseHeaders: jest.requireActual<typeof import('@/lib/execution/http-node')>('@/lib/execution/http-node').parseHeaders,
}));

import { runGraph } from '@/lib/execution/engine';
import { parseHeaders } from '@/lib/execution/http-node';

const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string): Edge => ({ id: `${source}-${target}`, source, sourceHandle, target, targetHandle: 'Input' });

async function send(fields: Record<string, string>, http: Record<string, unknown>) {
  sent.length = 0;
  const result = await runGraph(
    [node('in', 'requestInputs', { fields: Object.entries(fields).map(([name, value]) => ({ id: name, name, value })) }), node('http', 'httpNode', http)],
    [edge('in', Object.keys(fields)[0], 'http')],
  );
  expect(result.status).toBe('success');
  return sent[0];
}

describe('HTTP step with caller values', () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it('keeps a header value on its own line', async () => {
    const request = await send(
      { customer: 'acme\nX-Forwarded-For: 10.0.0.1\r\nAuthorization: evil' },
      { method: 'GET', url: 'https://api.example.com/x', headers: 'Authorization: Bearer real\nX-Customer: {{inputs.customer}}' },
    );
    const headers = parseHeaders(request.headers);
    expect(headers).toEqual({ Authorization: 'Bearer real', 'X-Customer': 'acme X-Forwarded-For: 10.0.0.1 Authorization: evil' });
  });

  it('URL-encodes values after the start of the URL, but allows a whole base URL first', async () => {
    const encoded = await send({ id: '../admin?role=owner#x' }, { method: 'GET', url: 'https://api.example.com/users/{{inputs.id}}?q={{inputs.id}}' });
    expect(encoded.url).toBe('https://api.example.com/users/..%2Fadmin%3Frole%3Downer%23x?q=..%2Fadmin%3Frole%3Downer%23x');
    const host = await send({ sub: 'evil.com/x?' }, { method: 'GET', url: 'https://{{inputs.sub}}.example.com/' });
    // Encoded, the value can't move the request to another host (the URL is then refused).
    expect(host.url).toBe('https://evil.com%2Fx%3F.example.com/');

    const base = await send({ base: 'https://api.example.com/v2' }, { method: 'GET', url: '{{inputs.base}}/users' });
    expect(base.url).toBe('https://api.example.com/v2/users');
  });
});
