import 'server-only';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { accountIsGone, lockPerson } from '@/lib/auth/membership';
import { hasRole } from '@/lib/auth/roles';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { randomToken, safeEqual } from '@/lib/crypto';
import { InputError, NotFoundError } from '@/lib/errors';
import { fetchUserContact, listMembers } from '@/lib/members';
import { rateLimit } from '@/lib/rate-limit';
import { newKey, personContext } from './api-keys';

// Connecting someone's Chrome extension without copying a key (OAuth's
// authorization code flow with PKCE, cut down to one client and one grant):
// 1. The extension opens /connect/chrome with the hash of a secret it keeps.
// 2. The signed-in person presses Connect. The page sends a one-time code to
//    the extension's own address, which only Chrome can deliver.
// 3. The extension swaps code + secret for a key at /api/public/extension/token.

const CODE_TTL_MS = 5 * 60_000;
/** Browsers one person can have connected to one workspace. */
export const MAX_CHROMES_PER_PERSON = 10;

const EXTENSION_ID = /^[a-p]{32}$/;
const SHA256_BASE64URL = /^[A-Za-z0-9_-]{43}$/;

type Env = Record<string, string | undefined>;

/** The extensions that may be connected, from CHROME_EXTENSION_IDS. */
const allowedExtensions = (env: Env) => (env.CHROME_EXTENSION_IDS ?? '').split(',').map((id) => id.trim()).filter(Boolean);

function isAllowedExtension(id: string, env: Env) {
  if (!EXTENSION_ID.test(id)) return false;
  const allowed = allowedExtensions(env);
  // On a developer's computer the extension can have any id.
  return allowed.length > 0 ? allowed.includes(id) : env.NODE_ENV !== 'production';
}

export type ConnectRequest = { clientId: string; redirectUri: string; state: string; challenge: string };
export type ConnectProblem = 'not-set-up' | 'unknown-extension' | 'invalid';

/** Checks what the extension put in the address of /connect/chrome. */
export function parseConnectRequest(params: Record<string, unknown>, env: Env = process.env): ConnectRequest | ConnectProblem {
  const text = (name: string) => (typeof params[name] === 'string' ? (params[name] as string) : '');
  const clientId = text('client_id');
  const request = { clientId, redirectUri: text('redirect_uri'), state: text('state'), challenge: text('code_challenge') };
  const wellFormed =
    EXTENSION_ID.test(clientId) &&
    // The only address codes are ever sent to. Chrome hands it to that extension and nobody else.
    request.redirectUri === `https://${clientId}.chromiumapp.org/` &&
    /^[A-Za-z0-9_-]{16,128}$/.test(request.state) &&
    SHA256_BASE64URL.test(request.challenge);
  if (!wellFormed) return 'invalid';
  if (env.NODE_ENV === 'production' && allowedExtensions(env).length === 0) return 'not-set-up';
  return isAllowedExtension(clientId, env) ? request : 'unknown-extension';
}

/**
 * NextFlow hears from Clerk's webhook that someone left a team. Without it
 * their Chrome would keep working, so teams can't connect until it is set up.
 */
export const hearsAboutLeavers = (workspace: { personalOwnerId: string | null }, env: Env = process.env) =>
  Boolean(workspace.personalOwnerId || env.CLERK_WEBHOOK_SIGNING_SECRET || env.NODE_ENV !== 'production');

const sha256 = (text: string, encoding: 'hex' | 'base64url') => createHash('sha256').update(text).digest(encoding);

export function answerUrl({ redirectUri, state }: ConnectRequest, answer: { code: string } | { error: string }) {
  return `${redirectUri}?${new URLSearchParams({ ...answer, state })}`;
}

/** The person pressed Connect. Returns the address that takes the code to the extension. */
export async function approveConnection(ctx: WorkspaceContext, request: ConnectRequest) {
  if (!hearsAboutLeavers(ctx.workspace)) throw new InputError('Connecting is not set up for teams yet.');
  const limit = await rateLimit('chrome-connect', ctx.userId, 20, 600);
  if (!limit.allowed) throw new InputError(`Too many attempts. Try again in ${Math.ceil(limit.resetSeconds / 60)} minutes.`);

  if (await accountIsGone(db, ctx.userId)) throw new InputError('This account was deleted.');

  const code = randomToken(32);
  const owner = { workspaceId: ctx.workspace.id, userId: ctx.userId };
  // Only the latest attempt of a person counts.
  await db.$transaction([
    db.chromeConnectCode.deleteMany({ where: owner }),
    db.chromeConnectCode.create({
      data: { ...owner, codeHash: sha256(code, 'hex'), challenge: request.challenge, expiresAt: new Date(Date.now() + CODE_TTL_MS) },
    }),
  ]);
  return answerUrl(request, { code });
}

export const exchangeSchema = z.object({
  code: z.string().min(1).max(200),
  verifier: z.string().min(43).max(128),
  device: z.string().trim().max(60).catch('').default(''),
});

/** Swaps a code for the key of a new connection. Null when the code is wrong, old or used. */
export async function exchangeCode({ code, verifier, device }: z.output<typeof exchangeSchema>) {
  const found = await db.chromeConnectCode.findUnique({ where: { codeHash: sha256(code, 'hex') }, include: { workspace: true } });
  if (!found) return null;
  // Any attempt uses the code up, also one with the wrong secret. Of two at the same moment, one gets it.
  const { count } = await db.chromeConnectCode.deleteMany({ where: { id: found.id, expiresAt: { gt: new Date() } } });
  if (count === 0 || !safeEqual(sha256(verifier, 'base64url'), found.challenge)) return null;
  const owner = { workspaceId: found.workspaceId, userId: found.userId };
  const { key, ...stored } = newKey();
  const connected = await db.$transaction(async (tx) => {
    // Takes turns with the webhook that ends the connections of people who left:
    // either it finds this one, or it is known here that they left.
    await lockPerson(tx, found.userId);
    if ((await accountIsGone(tx, found.userId)) || !(await personContext(found.workspace, found.userId, tx))) return false;
    // At the limit, the browsers that were not used for longest make room.
    const active = await tx.workspaceApiKey.findMany({ where: { ...owner, revokedAt: null }, select: { id: true, lastUsedAt: true, createdAt: true } });
    const lastUse = (item: (typeof active)[number]) => (item.lastUsedAt ?? item.createdAt).getTime();
    const extra = active.sort((a, b) => lastUse(b) - lastUse(a)).slice(MAX_CHROMES_PER_PERSON - 1);
    for (const { id } of extra) await revoke(tx, { id, workspaceId: found.workspaceId }, found.userId);

    const { id } = await tx.workspaceApiKey.create({
      data: { ...owner, name: device || 'Chrome', ...stored, createdById: found.userId },
      select: { id: true },
    });
    await recordAudit({ workspaceId: found.workspaceId, actorId: found.userId, action: 'chrome.connected', targetType: 'chrome_connection', targetId: id }, tx);
    return true;
  });
  if (!connected) return null;

  const contact = await fetchUserContact(found.userId).catch(() => null);
  return { key, workspace: found.workspace.name, account: contact?.email ?? contact?.name ?? '' };
}

async function revoke(tx: Prisma.TransactionClient, where: { id: string; workspaceId: string; userId?: string }, actorId: string) {
  const { count } = await tx.workspaceApiKey.updateMany({
    where: { userId: { not: null }, ...where, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count > 0) await recordAudit({ workspaceId: where.workspaceId, actorId, action: 'chrome.disconnected', targetType: 'chrome_connection', targetId: where.id }, tx);
  return count > 0;
}

/** Ends one connection: the person's own, or anyone's for an Admin. */
export async function disconnectChrome(ctx: WorkspaceContext, connectionId: string) {
  const mine = hasRole(ctx.role, 'ADMIN') ? {} : { userId: ctx.userId };
  const done = await db.$transaction((tx) => revoke(tx, { id: connectionId, workspaceId: ctx.workspace.id, ...mine }, ctx.userId));
  if (!done) throw new NotFoundError('This Chrome is not connected any more.');
}

/** Ends every connection of someone who left the workspace. */
export async function disconnectLeaver(tx: Prisma.TransactionClient, workspaceId: string, userId: string) {
  const { count } = await tx.workspaceApiKey.updateMany({ where: { workspaceId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await tx.chromeConnectCode.deleteMany({ where: { workspaceId, userId } });
  return count;
}

/** Ends every connection of someone whose account is gone, and what could still become one. */
export async function disconnectPerson(tx: Prisma.TransactionClient, userId: string) {
  await tx.workspaceApiKey.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await tx.chromeConnectCode.deleteMany({ where: { userId } });
}

/** The person's own connections; an Admin sees everyone's. */
export async function listChromes(ctx: WorkspaceContext) {
  const found = await db.workspaceApiKey.findMany({
    where: { workspaceId: ctx.workspace.id, revokedAt: null, userId: hasRole(ctx.role, 'ADMIN') ? { not: null } : ctx.userId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, userId: true, name: true, lastUsedAt: true, createdAt: true },
  });
  if (found.length === 0) return [];
  const names = new Map((await listMembers(ctx.workspace.id)).map((member) => [member.userId, member.email ?? member.name]));
  return found.map(({ userId, ...item }) => ({
    id: item.id,
    device: item.name,
    person: names.get(userId!) ?? userId!,
    mine: userId === ctx.userId,
    lastUsedAt: item.lastUsedAt?.toISOString() ?? null,
    createdAt: item.createdAt.toISOString(),
  }));
}

export type ChromeSummary = Awaited<ReturnType<typeof listChromes>>[number];

/** Housekeeping, run from the cron route. */
export async function purgeExpiredConnectCodes(now = new Date()) {
  return (await db.chromeConnectCode.deleteMany({ where: { expiresAt: { lte: now } } })).count;
}
