import { NextResponse } from 'next/server';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { readBodyLimited } from '@/lib/request-body';
import { createLead } from '@/modules/leads/intake';
import { webhookLeadSchema } from '@/modules/leads/schemas';
import { findActiveSource, webhookSecretFor } from '@/modules/leads/sources';
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyWebhookSignature } from '@/modules/leads/webhook-signature';
import { QuotaExceededError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { withIdempotency } from '@/lib/idempotency';
import { parseJson } from '@/lib/json';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 64_000;

// Signed webhook intake. Each request carries X-NextFlow-Timestamp and
// X-NextFlow-Signature: v1=hex(HMAC-SHA256(secret, `${timestamp}.${body}`)).
// Send external_id (or an Idempotency-Key header) so retries are recognised
// and don't create duplicates.
export async function POST(req: Request, { params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params;

  // Coarse per-IP limit before the signature check; the per-source limit is
  // only charged for signed deliveries, so unsigned junk can't block them.
  const perIp = await rateLimit('webhook-ip', `${publicId}:${clientIp(req)}`, 300, 60);
  if (!perIp.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: { 'Retry-After': String(perIp.resetSeconds) } });
  }

  const raw = await readBodyLimited(req, MAX_BODY_BYTES);
  if (raw === null) return NextResponse.json({ error: 'Payload too large.' }, { status: 413 });

  const source = await findActiveSource(publicId, 'WEBHOOK');
  const secret = source ? webhookSecretFor(source) : null;
  if (!source || !secret) return NextResponse.json({ error: 'Unknown source.' }, { status: 404 });

  const check = verifyWebhookSignature(secret, raw, {
    signature: req.headers.get(SIGNATURE_HEADER),
    timestamp: req.headers.get(TIMESTAMP_HEADER),
  });
  if (!check.ok) return NextResponse.json({ error: check.reason }, { status: 401 });

  const limit = await rateLimit('webhook', publicId, 120, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: { 'Retry-After': String(limit.resetSeconds) } });
  }

  let body: unknown;
  try {
    body = parseJson(raw);
  } catch {
    return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 });
  }

  const parsed = webhookLeadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid lead.', details: parsed.error.flatten().fieldErrors }, { status: 422 });
  }

  // Idempotency-Key (optional): a retried delivery replays the first response.
  return withIdempotency(req, { workspaceId: source.workspaceId, name: `lead-webhook:${source.id}`, body: raw }, async () => {
    try {
      const { external_id: externalId, ...input } = parsed.data;
      const result = await createLead(source.workspaceId, input, { source: 'webhook', sourceId: source.id, externalId });
      return {
        status: result.created ? 201 : 200,
        body: { id: result.lead.id, created: result.created, deduplicated: result.dedupedBy },
      };
    } catch (error) {
      if (error instanceof QuotaExceededError) {
        return { status: 402, body: { error: 'Monthly lead limit reached for this workspace.' } };
      }
      logger.error('Webhook lead intake failed', { publicId, error });
      return { status: 500, body: { error: 'Internal error.' } };
    }
  });
}
