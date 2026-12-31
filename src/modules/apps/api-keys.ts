import 'server-only';
import { createHash } from 'node:crypto';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { InputError, NotFoundError } from '@/lib/errors';
import { randomToken } from '@/lib/crypto';
import { hasRole } from '@/lib/auth/roles';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import type { Prisma, Workspace } from '@prisma/client';
import { cut } from '@/lib/text';

// Two kinds of keys, in one table. Only a SHA-256 hash of either is stored.
// - A workspace API key (userId null) authenticates app webhooks/API calls and
//   the MCP endpoint. It is shown once and runs only apps that opted in.
// - A Chrome connection (userId set, see chrome.ts) is one person's browser
//   extension. It can do what that person can do on the website, checked anew
//   on every request.

const KEY_PREFIX = 'nfk_';

export function newKey() {
  const key = `${KEY_PREFIX}${randomToken(32)}`;
  return { key, prefix: key.slice(0, 12), keyHash: hashApiKey(key) };
}

export function hashApiKey(key: string) {
  return createHash('sha256').update(key).digest('hex');
}

export async function createApiKey(ctx: { workspaceId: string; userId: string }, name: string) {
  const cleanName = cut(name.trim(), 60);
  if (!cleanName) throw new InputError('Give the key a name, e.g. "Zapier" or "Claude".');
  const active = await db.workspaceApiKey.count({ where: { workspaceId: ctx.workspaceId, userId: null, revokedAt: null } });
  if (active >= 20) throw new InputError('Revoke an old key first (at most 20 active keys).');

  const { key, ...stored } = newKey();
  const created = await db.workspaceApiKey.create({
    data: {
      workspaceId: ctx.workspaceId,
      name: cleanName,
      ...stored,
      createdById: ctx.userId,
    },
    select: { id: true },
  });
  await recordAudit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'api_key.created', targetType: 'api_key', targetId: created.id });
  return { id: created.id, key };
}

export async function listApiKeys(workspaceId: string) {
  const keys = await db.workspaceApiKey.findMany({
    where: { workspaceId, userId: null, revokedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, name: true, prefix: true, lastUsedAt: true, createdAt: true },
  });
  return keys.map((key) => ({ ...key, lastUsedAt: key.lastUsedAt?.toISOString() ?? null, createdAt: key.createdAt.toISOString() }));
}

export async function revokeApiKey(ctx: { workspaceId: string; userId: string }, keyId: string) {
  const { count } = await db.workspaceApiKey.updateMany({
    where: { id: keyId, workspaceId: ctx.workspaceId, userId: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw new NotFoundError('Key not found.');
  await recordAudit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'api_key.revoked', targetType: 'api_key', targetId: keyId });
}

/**
 * The person's rights in the workspace at this moment, or null when they may
 * not run tools there (left, only a viewer, or the workspace is closed).
 */
export async function personContext(workspace: Workspace, userId: string, client: Pick<Prisma.TransactionClient, 'member'> = db): Promise<WorkspaceContext | null> {
  if (workspace.deletedAt) return null;
  const role = workspace.personalOwnerId
    ? workspace.personalOwnerId === userId && 'OWNER'
    : (await client.member.findUnique({ where: { workspaceId_clerkUserId: { workspaceId: workspace.id, clerkUserId: userId } }, select: { role: true } }))?.role;
  return role && hasRole(role, 'OPERATOR') ? { userId, workspace, role } : null;
}

export type ApiAuth = {
  workspaceId: string;
  keyId: string;
  actorId: string;
  /** What rate limits count by. A person has the same limits however many browsers they connect. */
  limitId: string;
  /** Set for a Chrome connection: act as this person. Null for a workspace API key. */
  person: WorkspaceContext | null;
};

// Reads "Authorization: Bearer nfk_..." (or "x-api-key"). Returns null when the key is not valid (any more).
export async function authenticateApiKey(req: Request): Promise<ApiAuth | null> {
  const header = req.headers.get('authorization') ?? '';
  const key = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : (req.headers.get('x-api-key') ?? '').trim();
  if (!key.startsWith(KEY_PREFIX) || key.length > 200) return null;

  const found = await db.workspaceApiKey.findUnique({
    where: { keyHash: hashApiKey(key) },
    select: { id: true, workspaceId: true, userId: true, revokedAt: true, lastUsedAt: true, workspace: true },
  });
  if (!found || found.revokedAt || found.workspace.deletedAt) return null;
  const person = found.userId ? await personContext(found.workspace, found.userId) : null;
  if (found.userId && !person) return null;

  if (!found.lastUsedAt || Date.now() - found.lastUsedAt.getTime() > 60_000) {
    // updateMany: the key may be deleted with its workspace at this very moment.
    await db.workspaceApiKey.updateMany({ where: { id: found.id }, data: { lastUsedAt: new Date() } });
  }
  return {
    workspaceId: found.workspaceId,
    keyId: found.id,
    actorId: person?.userId ?? `api_key:${found.id}`,
    limitId: person ? `${found.workspaceId}:${person.userId}` : found.id,
    person,
  };
}
