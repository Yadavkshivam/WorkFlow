import { NextResponse } from 'next/server';
import { appOrigin } from '@/lib/app-url';
import { db } from '@/lib/db';
import { errorResponse } from '@/lib/api-errors';
import { rateLimit } from '@/lib/rate-limit';
import { authenticateApiKey } from '@/modules/apps/api-keys';
import { startAppRunAs } from '@/modules/apps/service';
import { withIdempotency } from '@/lib/idempotency';
import { asRecord } from '@/lib/execution/node-data';
import { readBodyLimited } from '@/lib/request-body';
import { parseJson } from '@/lib/json';
import { MAX_REQUEST_BYTES, TOO_BIG } from '@/lib/limits';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Webhook / API trigger for a published app. Authenticate with a workspace
// API key (the app must have API access turned on) or a person's Chrome
// connection (any app): "Authorization: Bearer nfk_...". Send { "inputs": { ... } }, or the
// form values as the whole JSON body (handy for webhooks you can't shape).
// Send an Idempotency-Key header to make retries safe.
export async function POST(req: Request, { params }: { params: Promise<{ appSlug: string }> }) {
  try {
    const auth = await authenticateApiKey(req);
    if (!auth) return NextResponse.json({ error: 'Invalid or missing API key' }, { status: 401 });

    const limit = await rateLimit('app-api', auth.limitId, 60, 60);
    if (!limit.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429, headers: { 'Retry-After': String(limit.resetSeconds) } });
    }

    const required = auth.person ? undefined : 'apiEnabled';
    const { appSlug } = await params;
    const app = await db.workflowApp.findFirst({
      where: { workspaceId: auth.workspaceId, slug: appSlug, isActive: true, ...(required ? { [required]: true } : {}) },
      select: { id: true },
    });
    if (!app) return NextResponse.json({ error: 'App not found or API access is off' }, { status: 404 });

    const text = await readBodyLimited(req, MAX_REQUEST_BYTES);
    if (text === null) return NextResponse.json({ error: TOO_BIG }, { status: 413 });
    let body: unknown = {};
    try {
      body = text ? parseJson(text) : {};
    } catch {
      return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
    }
    const wrapped = asRecord(body).inputs;
    const inputs = wrapped && typeof wrapped === 'object' ? wrapped : body;

    // Idempotency-Key (optional): a retried call returns the first run instead
    // of starting (and paying for) a second one.
    return await withIdempotency(req, { workspaceId: auth.workspaceId, name: `app-run:${app.id}`, body: text }, async (claimId) => {
      const outcome = await startAppRunAs({
        workspaceId: auth.workspaceId,
        actorId: auth.actorId,
        appId: app.id,
        submitted: inputs,
        source: auth.person ? 'chrome' : 'api',
        require: required,
        runId: claimId,
      });
      if (!outcome.ok) return { status: 422, body: { error: 'Some fields are invalid', fieldErrors: outcome.fieldErrors } };
      const statusUrl = `${appOrigin(req.headers, req.url)}/api/public/apps/runs/${outcome.runId}`;
      return { status: 202, body: { runId: outcome.runId, statusUrl } };
    });
  } catch (error) {
    return errorResponse(error, 'Public app run error:');
  }
}
