import 'server-only';
import { z } from 'zod';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { decryptSecret, encryptSecret, randomToken } from '@/lib/crypto';
import { NotFoundError } from '@/lib/errors';
import type { WorkspaceContext } from '@/lib/auth/workspace';

export const sourceInputSchema = z.object({
  kind: z.enum(['FORM', 'WEBHOOK']),
  name: z.string().trim().min(1).max(100),
});

const newSecret = () => `whsec_${randomToken(32)}`;

/**
 * Creates a lead source. A webhook source returns its signing secret exactly
 * once; afterwards only an encrypted copy is stored (needed to verify HMACs).
 */
export async function createLeadSource(ctx: WorkspaceContext, raw: unknown) {
  const input = sourceInputSchema.parse(raw);
  const secret = input.kind === 'WEBHOOK' ? newSecret() : null;

  const source = await db.$transaction(async (tx) => {
    const created = await tx.leadSource.create({
      data: {
        workspaceId: ctx.workspace.id,
        kind: input.kind,
        name: input.name,
        publicId: randomToken(16),
        secretCiphertext: secret ? encryptSecret(secret) : null,
        createdById: ctx.userId,
      },
    });
    await recordAudit(
      { workspaceId: ctx.workspace.id, actorId: ctx.userId, action: 'lead_source.created', targetType: 'lead_source', targetId: created.id, meta: { kind: input.kind } },
      tx
    );
    return created;
  });

  return { source, secret };
}

export async function rotateWebhookSecret(ctx: WorkspaceContext, sourceId: string) {
  const source = await db.leadSource.findFirst({ where: { id: sourceId, workspaceId: ctx.workspace.id, kind: 'WEBHOOK' } });
  if (!source) throw new NotFoundError('Webhook source not found.');
  const secret = newSecret();
  await db.$transaction(async (tx) => {
    await tx.leadSource.update({ where: { id: source.id }, data: { secretCiphertext: encryptSecret(secret) } });
    await recordAudit({ workspaceId: ctx.workspace.id, actorId: ctx.userId, action: 'lead_source.secret_rotated', targetType: 'lead_source', targetId: source.id }, tx);
  });
  return secret;
}

export async function setLeadSourceActive(ctx: WorkspaceContext, sourceId: string, isActive: boolean) {
  const source = await db.leadSource.findFirst({ where: { id: sourceId, workspaceId: ctx.workspace.id } });
  if (!source) throw new NotFoundError('Lead source not found.');
  await db.$transaction(async (tx) => {
    await tx.leadSource.update({ where: { id: source.id }, data: { isActive } });
    await recordAudit(
      { workspaceId: ctx.workspace.id, actorId: ctx.userId, action: isActive ? 'lead_source.enabled' : 'lead_source.disabled', targetType: 'lead_source', targetId: source.id },
      tx
    );
  });
}

// Public intake lookups: by unguessable publicId, active sources only.
export async function findActiveSource(publicId: string, kind: 'FORM' | 'WEBHOOK') {
  if (!/^[A-Za-z0-9_-]{10,64}$/.test(publicId)) return null;
  return db.leadSource.findFirst({
    where: { publicId, kind, isActive: true, workspace: { deletedAt: null } },
    include: { workspace: { select: { id: true, name: true } } },
  });
}

export function webhookSecretFor(source: { secretCiphertext: string | null }) {
  return source.secretCiphertext ? decryptSecret(source.secretCiphertext) : null;
}
