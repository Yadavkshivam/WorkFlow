import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { listMembers } from "@/lib/members";
import { AutoRefresh } from "@/components/invoices/AutoRefresh";
import { LeadLabelChip } from "@/components/leads/LeadBits";
import { DraftsPanel, LeadDetailsForm, NoteForm, RemindersPanel, RequalifyButton, StageSelect } from "@/components/leads/LeadPanels";
import { LEAD_STAGES, STAGE_LABELS } from "@/modules/leads/schemas";
import { LocalTime } from "@/components/LocalTime";

export const dynamic = "force-dynamic";

// Suggested gap before the next follow-up once a lead has been contacted.
const FOLLOW_UP_DAYS = 3;

function describeEvent(type: string, data: Record<string, unknown> | null, names: Map<string, string>) {
  switch (type) {
    case "created":
      return `Lead created from ${String(data?.source ?? "unknown")}`;
    case "repeat_submission":
      return `Submitted again via ${String(data?.source ?? "unknown")}${data?.message ? `: “${String(data.message).slice(0, 200)}”` : ""}`;
    case "qualified":
      return `Qualified as ${String(data?.label)} (${String(data?.score)})`;
    case "stage_changed":
      return `Stage ${STAGE_LABELS[data?.from as keyof typeof STAGE_LABELS] ?? data?.from} → ${STAGE_LABELS[data?.to as keyof typeof STAGE_LABELS] ?? data?.to}`;
    case "updated":
      return `Details updated (${(data?.fields as string[] | undefined)?.join(", ") ?? ""})`;
    case "note":
      return String(data?.text ?? "");
    case "draft_created":
      return "Follow-up draft generated";
    case "draft_approved":
      return "Follow-up draft approved";
    case "draft_rejected":
      return "Follow-up draft rejected";
    case "follow_up_sent":
      return "Follow-up sent";
    case "reminder_scheduled":
      return `Reminder scheduled for ${names.get(String(data?.ownerId)) ?? "a teammate"}`;
    case "reminder_sent":
      return "Reminder notification sent";
    case "reminder_done":
      return "Reminder marked done";
    case "reminder_cancelled":
      return "Reminder cancelled";
    default:
      return type;
  }
}

export default async function LeadPage({ params }: { params: Promise<{ slug: string; leadId: string }> }) {
  const { leadId } = await params;
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role, userId } = ctx;
  const canEdit = hasRole(role, "OPERATOR");

  const lead = await db.lead.findFirst({
    where: { id: leadId, workspaceId: workspace.id },
    include: {
      leadSource: { select: { name: true } },
      events: { orderBy: { createdAt: "desc" }, take: 100 },
      drafts: { orderBy: { createdAt: "desc" }, take: 20 },
      reminders: { orderBy: { dueAt: "desc" }, take: 20 },
    },
  });
  if (!lead) notFound();

  const members = await listMembers(workspace.id);
  const names = new Map(members.map((member) => [member.userId, member.name]));
  const memberOptions = members.map((member) => ({ userId: member.userId, name: member.name }));

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <AutoRefresh active={lead.qualificationStatus === "PENDING"} />
      <div className="border-b border-zinc-800/60 px-4 sm:px-8 py-6 flex flex-wrap items-center gap-4">
        <Link href={`/w/${workspace.slug}/leads`} className="text-zinc-500 hover:text-white" aria-label="Back to leads">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">
            {lead.name}
            {lead.company ? <span className="text-zinc-400 font-normal"> · {lead.company}</span> : null}
          </h1>
          <p className="text-xs text-zinc-500 mt-1">
            From {lead.leadSource?.name ?? lead.source} · added <LocalTime iso={lead.createdAt.toISOString()} style="date" />
            {lead.lastContactAt ? <> · last contacted <LocalTime iso={lead.lastContactAt.toISOString()} style="date" /></> : null}
          </p>
        </div>
        <LeadLabelChip label={lead.label} score={lead.score} />
        <StageSelect
          key={lead.stage}
          leadId={lead.id}
          stage={lead.stage}
          canEdit={canEdit}
          stages={LEAD_STAGES.map((stage) => ({ value: stage, label: STAGE_LABELS[stage] }))}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 px-4 sm:px-8 py-6">
        <div className="space-y-6">
          <section className="rounded-xl border border-zinc-800 p-4">
            <h2 className="text-sm font-semibold mb-3">Qualification</h2>
            {lead.qualificationStatus === "PENDING" ? (
              <p className="text-sm text-blue-300">Scoring this lead… the page refreshes automatically.</p>
            ) : lead.qualificationStatus === "FAILED" ? (
              <p className="text-sm text-red-300">{lead.qualificationError ?? "Qualification failed."}</p>
            ) : (
              <p className="text-sm text-zinc-200">
                <span className="font-semibold">{lead.label} · {lead.score}/100.</span> {lead.qualificationReason}
              </p>
            )}
            {canEdit && lead.qualificationStatus !== "PENDING" ? <div className="mt-3"><RequalifyButton leadId={lead.id} /></div> : null}
          </section>

          <section className="rounded-xl border border-zinc-800 p-4">
            <h2 className="text-sm font-semibold mb-3">Details</h2>
            <LeadDetailsForm
              key={lead.updatedAt.toISOString()}
              leadId={lead.id}
              canEdit={canEdit}
              members={memberOptions}
              initial={{ name: lead.name, email: lead.email, company: lead.company, phone: lead.phone, message: lead.message, ownerId: lead.ownerId }}
            />
          </section>

          <section className="rounded-xl border border-zinc-800 p-4">
            <h2 className="text-sm font-semibold mb-3">Reminders</h2>
            <RemindersPanel
              leadId={lead.id}
              canEdit={canEdit}
              currentUserId={userId}
              members={memberOptions.length ? memberOptions : [{ userId, name: "Me" }]}
              suggestDays={lead.lastContactAt ? FOLLOW_UP_DAYS : 1}
              reminders={lead.reminders.map((reminder) => ({
                id: reminder.id,
                dueAt: reminder.dueAt.toISOString(),
                note: reminder.note,
                status: reminder.status,
                ownerName: names.get(reminder.ownerId) ?? reminder.ownerId,
              }))}
            />
          </section>
        </div>

        <div className="space-y-6">
          <section className="rounded-xl border border-zinc-800 p-4">
            <h2 className="text-sm font-semibold mb-3">Follow-up drafts</h2>
            <DraftsPanel
              leadId={lead.id}
              leadEmail={lead.email}
              canEdit={canEdit}
              drafts={lead.drafts.map((draft) => ({
                id: draft.id,
                subject: draft.subject,
                body: draft.body,
                status: draft.status,
                version: draft.version,
                createdAt: draft.createdAt.toISOString(),
                model: draft.model,
                sendStatus: draft.sendStatus,
                scheduledSendAt: draft.scheduledSendAt?.toISOString() ?? null,
                sentAt: draft.sentAt?.toISOString() ?? null,
                sendError: draft.sendError,
              }))}
            />
          </section>

          <section className="rounded-xl border border-zinc-800 p-4">
            <h2 className="text-sm font-semibold mb-3">Notes and timeline</h2>
            {canEdit ? <NoteForm leadId={lead.id} /> : null}
            <ol className="mt-4 space-y-2 text-sm">
              {lead.events.map((event) => (
                <li key={event.id} className="flex gap-3">
                  <span className="shrink-0 w-28 text-xs text-zinc-500 pt-0.5"><LocalTime iso={event.createdAt.toISOString()} /></span>
                  <span className={event.type === "note" ? "text-zinc-100 whitespace-pre-wrap" : "text-zinc-400"}>
                    {describeEvent(event.type, event.data as Record<string, unknown> | null, names)}
                    {event.actorId ? <span className="text-zinc-600"> · {names.get(event.actorId) ?? "teammate"}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
