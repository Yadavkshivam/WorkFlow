import 'server-only';
import { createHash } from 'node:crypto';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { InputError, NotFoundError } from '@/lib/errors';
import { randomToken } from '@/lib/crypto';

// Workspace API keys authenticate app webhooks/API calls and the MCP endpoint.
// Only a SHA-256 hash is stored; the key itself is shown once.

const KEY_PREFIX = 'nfk_';

export function hashApiKey(key: string) {
  return createHash('sha256').update(key).digest('hex');
}

export async function createApiKey(ctx: { workspaceId: string; userId: string }, name: string) {
  const cleanName = name.trim().slice(0, 60);
  if (!cleanName) throw new InputError('Give the key a name, e.g. "Zapier" or "Claude".');
  const active = await db.workspaceApiKey.count({ where: { workspaceId: ctx.workspaceId, revokedAt: null } });
  if (active >= 20) throw new InputError('Revoke an old key first (at most 20 active keys).');

  const key = `${KEY_PREFIX}${randomToken(32)}`;
  const created = await db.workspaceApiKey.create({
    data: {
      workspaceId: ctx.workspaceId,
      name: cleanName,
      prefix: key.slice(0, 12),
      keyHash: hashApiKey(key),
      createdById: ctx.userId,
    },
    select: { id: true },
  });
  await recordAudit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'api_key.created', targetType: 'api_key', targetId: created.id });
  return { id: created.id, key };
}

export async function listApiKeys(workspaceId: string) {
  const keys = await db.workspaceApiKey.findMany({
    where: { workspaceId, revokedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, name: true, prefix: true, lastUsedAt: true, createdAt: true },
  });
  return keys.map((key) => ({ ...key, lastUsedAt: key.lastUsedAt?.toISOString() ?? null, createdAt: key.createdAt.toISOString() }));
}

export async function revokeApiKey(ctx: { workspaceId: string; userId: string }, keyId: string) {
  const { count } = await db.workspaceApiKey.updateMany({
    where: { id: keyId, workspaceId: ctx.workspaceId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw new NotFoundError('Key not found.');
  await recordAudit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'api_key.revoked', targetType: 'api_key', targetId: keyId });
}

// Reads "Authorization: Bearer nfk_..." (or "x-api-key"). Returns the workspace or null.
export async function authenticateApiKey(req: Request) {
  const header = req.headers.get('authorization') ?? '';
  const key = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : (req.headers.get('x-api-key') ?? '').trim();
  if (!key.startsWith(KEY_PREFIX) || key.length > 200) return null;

  const found = await db.workspaceApiKey.findUnique({
    where: { keyHash: hashApiKey(key) },
    select: { id: true, workspaceId: true, revokedAt: true, lastUsedAt: true, workspace: { select: { deletedAt: true } } },
  });
  if (!found || found.revokedAt || found.workspace.deletedAt) return null;

  if (!found.lastUsedAt || Date.now() - found.lastUsedAt.getTime() > 60_000) {
    await db.workspaceApiKey.update({ where: { id: found.id }, data: { lastUsedAt: new Date() } });
  }
  return { workspaceId: found.workspaceId, keyId: found.id, actorId: `api_key:${found.id}` };
}
