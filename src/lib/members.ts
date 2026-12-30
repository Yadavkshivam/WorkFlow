import 'server-only';
import { clerkClient } from '@clerk/nextjs/server';
import { db } from '@/lib/db';

export type MemberSummary = { userId: string; name: string; email: string | null; role: string };

// Workspace members with display names from Clerk. Falls back to user ids if
// Clerk can't be reached, so pages still render.
export async function listMembers(workspaceId: string): Promise<MemberSummary[]> {
  const members = await db.member.findMany({ where: { workspaceId }, orderBy: { createdAt: 'asc' } });
  if (members.length === 0) return [];

  const profiles = new Map<string, { name: string; email: string | null }>();
  try {
    const client = await clerkClient();
    const { data } = await client.users.getUserList({ userId: members.map((m) => m.clerkUserId), limit: 100 });
    for (const user of data) {
      const email = user.primaryEmailAddress?.emailAddress ?? null;
      const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || email || user.id;
      profiles.set(user.id, { name, email });
    }
  } catch {
    // Display only; ids are an acceptable fallback.
  }

  return members.map((member) => ({
    userId: member.clerkUserId,
    name: profiles.get(member.clerkUserId)?.name ?? member.clerkUserId,
    email: profiles.get(member.clerkUserId)?.email ?? null,
    role: member.role,
  }));
}

export async function isWorkspaceMember(workspaceId: string, userId: string) {
  return (await db.member.count({ where: { workspaceId, clerkUserId: userId } })) > 0;
}

/** Name and email from Clerk. Throws when Clerk can't be reached. */
export async function fetchUserContact(userId: string) {
  const client = await clerkClient();
  const user = await client.users.getUser(userId);
  return {
    name: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || 'Team',
    email: user.primaryEmailAddress?.emailAddress ?? null,
  };
}

/** Like fetchUserContact, but falls back to a placeholder when Clerk fails. */
export async function getUserContact(userId: string) {
  try {
    return await fetchUserContact(userId);
  } catch {
    return { name: 'Team', email: null };
  }
}
