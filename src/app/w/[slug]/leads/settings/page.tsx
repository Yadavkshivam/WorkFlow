import Link from "next/link";
import { headers } from "next/headers";
import { ArrowLeft } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/auth/workspace";
import { hasRole } from "@/lib/auth/roles";
import { LeadSourcesManager, QualificationSettingsForm } from "@/components/leads/LeadSettings";

export const dynamic = "force-dynamic";

async function appOrigin() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function LeadSettingsPage() {
  const { workspace, role } = await requireWorkspace("VIEWER");
  const isAdmin = hasRole(role, "ADMIN");

  const sources = await db.leadSource.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { leads: true } } },
  });

  return (
    <div className="min-h-screen bg-zinc-950 text-white">
      <div className="border-b border-zinc-800/60 px-8 py-6 flex items-center gap-4">
        <Link href={`/w/${workspace.slug}/leads`} className="text-zinc-500 hover:text-white" aria-label="Back to leads">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Lead sources and settings</h1>
          <p className="text-xs text-zinc-500 mt-1">Where leads come from, and the context the AI uses to score them and draft follow-ups.</p>
        </div>
      </div>
      <div className="px-8 py-8 max-w-4xl space-y-10">
        <section>
          <h2 className="text-lg font-semibold mb-3">Sources</h2>
          <LeadSourcesManager
            canEdit={isAdmin}
            origin={await appOrigin()}
            sources={sources.map((source) => ({
              id: source.id,
              kind: source.kind,
              name: source.name,
              publicId: source.publicId,
              isActive: source.isActive,
              leadCount: source._count.leads,
            }))}
          />
          {!isAdmin ? <p className="mt-2 text-xs text-zinc-500">Only Admins can add or change sources.</p> : null}
        </section>
        <section>
          <h2 className="text-lg font-semibold mb-3">Qualification and tone</h2>
          <QualificationSettingsForm canEdit={isAdmin} initial={{ icpText: workspace.icpText, toneText: workspace.toneText }} />
        </section>
      </div>
    </div>
  );
}
