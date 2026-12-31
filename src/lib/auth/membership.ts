import 'server-only';
import type { Prisma, WorkspaceRole } from '@prisma/client';
import { db } from '@/lib/db';

// A Clerk session token says which team and role a person has, and stays valid
// for a minute without asking Clerk. In that minute an open tab of somebody who
// was just removed would write their row again, with no further webhook to take
// it away. So the webhook's word is kept, and a token from before it counts for
// nothing.

type Client = Pick<Prisma.TransactionClient, 'membershipChange' | '$executeRaw'>;

/** Stands for the account itself instead of a team. */
const ACCOUNT = '';
/** Much longer than a session token lives, or a webhook that arrives late or is sent again. */
const KEEP_MS = 30 * 24 * 60 * 60_000;

/** Makes changes to one person's access take turns, until the transaction ends. */
export const lockPerson = (tx: Client, clerkUserId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`person:${clerkUserId}`}, 0))`;

/** Keeps what the webhook said, unless something newer is known. False when it is old news. */
export async function noteChange(tx: Client, change: { clerkOrgId?: string; clerkUserId: string; role: WorkspaceRole | null; changedAt: Date }) {
  const key = { clerkOrgId: change.clerkOrgId ?? ACCOUNT, clerkUserId: change.clerkUserId };
  const known = await tx.membershipChange.findUnique({ where: { clerkOrgId_clerkUserId: key } });
  if (known && known.changedAt > change.changedAt) return false;
  const news = { role: change.role, changedAt: change.changedAt };
  await tx.membershipChange.upsert({ where: { clerkOrgId_clerkUserId: key }, update: news, create: { ...key, ...news } });
  return true;
}

/**
 * The role to go by: the one in the token, or what the webhook said since the
 * token was issued (null: removed). A token that doesn't say when it was issued
 * is taken for an old one.
 */
export async function currentRole(tx: Client, token: { clerkOrgId: string; clerkUserId: string; role: WorkspaceRole; issuedAt: Date | null }) {
  const change = await tx.membershipChange.findUnique({ where: { clerkOrgId_clerkUserId: { clerkOrgId: token.clerkOrgId, clerkUserId: token.clerkUserId } } });
  return change && (!token.issuedAt || token.issuedAt <= change.changedAt) ? change.role : token.role;
}

export const accountIsGone = async (tx: Client, clerkUserId: string) => (await tx.membershipChange.findUnique({ where: { clerkOrgId_clerkUserId: { clerkOrgId: ACCOUNT, clerkUserId } } })) !== null;

/** Housekeeping, run from the cron route: every token from before is long invalid. */
export async function purgeOldMembershipChanges(now = new Date()) {
  return (await db.membershipChange.deleteMany({ where: { changedAt: { lt: new Date(now.getTime() - KEEP_MS) } } })).count;
}
