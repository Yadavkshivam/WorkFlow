import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-errors';
import { rateLimit } from '@/lib/rate-limit';
import { authenticateApiKey } from '@/modules/apps/api-keys';
import { handleMcpMessage } from '@/modules/apps/mcp';
import { readBodyLimited } from '@/lib/request-body';
import { parseJson } from '@/lib/json';
import { MAX_REQUEST_BYTES, TOO_BIG } from '@/lib/limits';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_BATCH = 20;

// MCP endpoint (Streamable HTTP). Add it to an AI client as a remote MCP
// server with the header "Authorization: Bearer <workspace API key>".
export async function POST(req: Request) {
  try {
    const auth = await authenticateApiKey(req);
    // A Chrome connection is for the extension only.
    if (!auth || auth.person) {
      return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Invalid or missing API key' } }, { status: 401 });
    }
    const text = await readBodyLimited(req, MAX_REQUEST_BYTES);
    if (text === null) {
      return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: TOO_BIG } }, { status: 413 });
    }
    let body: unknown = null;
    try {
      body = parseJson(text);
    } catch {
      body = null;
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
    }

    // Each message in a batch counts against the limit, so a batch can't start
    // more runs than the same calls sent one by one.
    if (Array.isArray(body) && body.length > MAX_BATCH) {
      return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `A batch can hold at most ${MAX_BATCH} messages` } }, { status: 400 });
    }
    const messages: unknown[] = Array.isArray(body) ? body : [body];
    const limit = await rateLimit('mcp', auth.keyId, 120, 60, messages.length);
    if (!limit.allowed) {
      return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32002, message: 'Rate limit exceeded' } }, { status: 429, headers: { 'Retry-After': String(limit.resetSeconds) } });
    }

    if (Array.isArray(body)) {
      // Batched tool calls start their runs and return at once (no long waits).
      const replies = (await Promise.all(messages.map((message) => handleMcpMessage(message as Parameters<typeof handleMcpMessage>[0], auth, { wait: false })))).filter(Boolean);
      return replies.length ? NextResponse.json(replies) : new NextResponse(null, { status: 202 });
    }
    const reply = await handleMcpMessage(body as Parameters<typeof handleMcpMessage>[0], auth);
    return reply ? NextResponse.json(reply) : new NextResponse(null, { status: 202 });
  } catch (error) {
    return errorResponse(error, 'MCP error:');
  }
}

// This server does not open server-to-client streams.
export async function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
}

export async function DELETE() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
}
