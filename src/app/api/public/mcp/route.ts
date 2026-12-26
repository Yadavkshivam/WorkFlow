import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-errors';
import { rateLimit } from '@/lib/rate-limit';
import { authenticateApiKey } from '@/modules/apps/api-keys';
import { handleMcpMessage } from '@/modules/apps/mcp';

export const runtime = 'nodejs';
export const maxDuration = 60;

// MCP endpoint (Streamable HTTP). Add it to an AI client as a remote MCP
// server with the header "Authorization: Bearer <workspace API key>".
export async function POST(req: Request) {
  try {
    const auth = await authenticateApiKey(req);
    if (!auth) {
      return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Invalid or missing API key' } }, { status: 401 });
    }
    const limit = await rateLimit('mcp', auth.keyId, 120, 60);
    if (!limit.allowed) {
      return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32002, message: 'Rate limit exceeded' } }, { status: 429 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
    }

    if (Array.isArray(body)) {
      // Batched tool calls start their runs and return at once (no long waits).
      const replies = (await Promise.all(body.slice(0, 20).map((message) => handleMcpMessage(message, auth, { wait: false })))).filter(Boolean);
      return replies.length ? NextResponse.json(replies) : new NextResponse(null, { status: 202 });
    }
    const reply = await handleMcpMessage(body, auth);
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
