import { NextResponse } from 'next/server';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { createLead } from '@/modules/leads/intake';
import { leadInputSchema } from '@/modules/leads/schemas';
import { findActiveSource } from '@/modules/leads/sources';
import { QuotaExceededError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { readBodyLimited } from '@/lib/request-body';
import { parseJson } from '@/lib/json';
import { asRecord } from '@/lib/execution/node-data';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 20_000;

// Public hosted-form submission. Unauthenticated by design: protected by an
// unguessable form id, rate limits and a honeypot field.
export async function POST(req: Request, { params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params;

  const perIp = await rateLimit('form-ip', `${publicId}:${clientIp(req)}`, 10, 60);
  if (!perIp.allowed) {
    return NextResponse.json({ error: 'Too many submissions. Please try again in a minute.' }, { status: 429, headers: { 'Retry-After': String(perIp.resetSeconds) } });
  }

  const raw = await readBodyLimited(req, MAX_BODY_BYTES);
  if (raw === null) return NextResponse.json({ error: 'Submission is too large.' }, { status: 413 });

  let body: Record<string, unknown>;
  try {
    body = asRecord(parseJson(raw)); // null and lists are refused below
  } catch {
    return NextResponse.json({ error: 'Invalid submission.' }, { status: 400 });
  }

  // Bots fill every field; people never see this one. Pretend success.
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return NextResponse.json({ ok: true });
  }

  const source = await findActiveSource(publicId, 'FORM');
  if (!source) return NextResponse.json({ error: 'This form is not available.' }, { status: 404 });

  const parsed = leadInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Please check the form.' }, { status: 422 });
  }

  // Counted only for valid submissions that passed the per-IP limit, so one
  // client hammering the form can't lock it for everyone else.
  const perForm = await rateLimit('form', publicId, 300, 3600);
  if (!perForm.allowed) {
    return NextResponse.json({ error: 'Too many submissions. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(perForm.resetSeconds) } });
  }

  try {
    await createLead(source.workspaceId, parsed.data, { source: 'form', sourceId: source.id });
    // Same response for new and repeat submissions, so the form can't be used to probe for existing contacts.
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      // Don't expose the business's plan to visitors.
      logger.warn('Form lead rejected: plan limit', { publicId });
      return NextResponse.json({ error: 'This form cannot accept submissions right now. Please try again later.' }, { status: 503 });
    }
    logger.error('Form lead intake failed', { publicId, error });
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
