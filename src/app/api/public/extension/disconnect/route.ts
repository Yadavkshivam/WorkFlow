import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-errors';
import { authenticateApiKey } from '@/modules/apps/api-keys';
import { disconnectChrome } from '@/modules/apps/chrome';

export const runtime = 'nodejs';

// "Disconnect" in the extension: its own key stops working everywhere.
export async function POST(req: Request) {
  try {
    const auth = await authenticateApiKey(req);
    if (!auth) return NextResponse.json({ error: 'Invalid or missing key' }, { status: 401 });
    // Other systems may be using the same API key. An Admin revokes those.
    if (!auth.person) return NextResponse.json({ error: 'An API key is revoked in NextFlow, not from here.' }, { status: 403 });
    await disconnectChrome(auth.person, auth.keyId);
    return NextResponse.json({ disconnected: true });
  } catch (error) {
    return errorResponse(error, 'Disconnecting a Chrome extension failed');
  }
}
