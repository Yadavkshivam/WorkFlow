import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-nextflow-signature';
export const TIMESTAMP_HEADER = 'x-nextflow-timestamp';
export const SIGNATURE_TOLERANCE_SECONDS = 300;

// signature = "v1=" + hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`))
export function signWebhook(secret: string, timestamp: number, rawBody: string) {
  return `v1=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
}

export type SignatureCheck = { ok: true } | { ok: false; reason: string };

export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  headers: { signature: string | null; timestamp: string | null },
  nowSeconds = Math.floor(Date.now() / 1000)
): SignatureCheck {
  if (!headers.signature || !headers.timestamp) return { ok: false, reason: 'Missing signature headers.' };
  const timestamp = Number(headers.timestamp);
  if (!Number.isInteger(timestamp)) return { ok: false, reason: 'Invalid timestamp.' };
  // Rejects old captures being replayed and clocks that are badly off.
  if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return { ok: false, reason: 'Timestamp outside the allowed window.' };

  const expected = Buffer.from(signWebhook(secret, timestamp, rawBody));
  const provided = Buffer.from(headers.signature.trim());
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return { ok: false, reason: 'Signature does not match.' };
  }
  return { ok: true };
}
