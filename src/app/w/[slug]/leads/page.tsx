import { oneParam } from "@/lib/search-params";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { listMembers } from "@/lib/members";
import { PageHeader } from "@/components/workspace/ComingSoon";
import { AutoRefresh } from "@/components/invoices/AutoRefresh";
import { LeadBoard } from "@/components/leads/LeadBoard";
import { LocalTime } from "@/components/LocalTime";

export const dynamic = "force-dynamic";

// The current user's reminders that are due within a day, plus the time used.
async function loadUpcomingReminders(workspaceId: string, userId: string) {
  const now = new Date();
  const reminders = await db.reminder.findMany({
    where: { workspaceId, ownerId: userId, status: { in: ["SCHEDULED", "SENT"] }, dueAt: { lte: new Date(now.getTime() + 24 * 60 * 60 * 1000) } },
    orderBy: { dueAt: "asc" },
    take: 20,
    include: { lead: { select: { id: true, name: true, company: true } } },
  });
  return reminders.map((reminder) => ({ ...reminder, overdue: reminder.dueAt <= now }));
}

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; mine?: string | string[] }> }) {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role, userId } = ctx;
  const asked = await searchParams;
  const params = { q: oneParam(asked.q), mine: oneParam(asked.mine) };
  const base = `/w/${workspace.slug}/leads`;

  const where: Prisma.LeadWhereInput = { workspaceId: workspace.id };
  if (params.mine === "1") where.ownerId = userId;
  if (params.q) {
    where.OR = [
      { name: { contains: params.q, mode: "insensitive" } },
      { company: { contains: params.q, mode: "insensitive" } },
      { email: { contains: params.q, mode: "insensitive" } },
    ];
  }

  const [leads, members, dueReminders] = await Promise.all([
    db.lead.findMany({ where, orderBy: [{ score: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }], take: 500 }),
    listMembers(workspace.id),
    loadUpcomingReminders(workspace.id, userId),
  ]);
  const names = new Map(members.map((member) => [member.userId, member.name]));
  const pending = leads.some((lead) => lead.qualificationStatus === "PENDING");

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <AutoRefresh active={pending} />
      <PageHeader title="Leads" description="Capture, qualify and follow up. Drag a card to change its stage." />
      <div className="px-4 sm:px-8 py-8 space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={params.mine === "1" ? base : `${base}?mine=1`} className={`px-3 py-1.5 rounded-full text-xs border ${params.mine === "1" ? "border-white text-white" : "border-zinc-700 text-zinc-400 hover:text-white"}`}>
            My leads
          </Link>
          <Link href={`${base}/settings`} className="px-3 py-1.5 rounded-full text-xs border border-zinc-700 text-zinc-400 hover:text-white">
            Sources and settings
          </Link>
          <form action={base} className="w-full sm:ml-auto sm:w-auto">
            {params.mine === "1" ? <input type="hidden" name="mine" value="1" /> : null}
            <input name="q" defaultValue={params.q ?? ""} placeholder="Search name, company or email" className="w-full sm:w-72 rounded-md bg-zinc-900 border border-zinc-800 px-3 py-1.5 text-sm text-white placeholder:text-zinc-500" />
          </form>
        </div>

        {dueReminders.length > 0 ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
            <h2 className="text-sm font-semibold text-amber-200 mb-2">Your follow-ups due in the next 24 hours</h2>
            <ul className="space-y-1 text-sm">
              {dueReminders.map((reminder) => (
                <li key={reminder.id} className="flex flex-wrap gap-2">
                  <Link href={`${base}/${reminder.lead.id}`} className="underline">{reminder.lead.name}</Link>
                  {reminder.lead.company ? <span className="text-zinc-400">{reminder.lead.company}</span> : null}
                  <span className={reminder.overdue ? "text-red-300" : "text-zinc-400"}>
                    <LocalTime iso={reminder.dueAt.toISOString()} />
                  </span>
                  {reminder.note ? <span className="text-zinc-500">· {reminder.note}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <LeadBoard
          slug={workspace.slug}
          canEdit={hasRole(role, "OPERATOR")}
          leads={leads.map((lead) => ({
            id: lead.id,
            name: lead.name,
            company: lead.company,
            stage: lead.stage,
            label: lead.label,
            score: lead.score,
            qualificationStatus: lead.qualificationStatus,
            nextFollowUpAt: lead.nextFollowUpAt?.toISOString() ?? null,
            ownerName: lead.ownerId ? names.get(lead.ownerId) ?? null : null,
            source: lead.source,
          }))}
        />
      </div>
    </div>
  );
}
