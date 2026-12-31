import { MAX_REQUEST_BYTES } from './limits';
import { parseJson } from './json';

/**
 * Reads a request body as text, refusing it once it passes maxBytes, so an
 * oversized body is never buffered whole (req.text() reads everything first).
 * Returns null when the body is too large.
 */
export async function readBodyLimited(req: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!req.body) return '';

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export const TOO_LARGE = Symbol('too large');

/** The JSON in a request of the website: null when it isn't JSON, TOO_LARGE when it is more than any request may be. */
export async function readJsonBody(req: Request): Promise<unknown> {
  const text = await readBodyLimited(req, MAX_REQUEST_BYTES);
  if (text === null) return TOO_LARGE;
  try {
    return parseJson(text);
  } catch {
    return null;
  }
}
