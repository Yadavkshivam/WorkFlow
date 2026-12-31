import Link from "next/link";
import { headers } from "next/headers";
import { ArrowLeft } from "lucide-react";
import { appOrigin } from "@/lib/app-url";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { LeadSourcesManager, QualificationSettingsForm } from "@/components/leads/LeadSettings";

export const dynamic = "force-dynamic";

export default async function LeadSettingsPage() {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;
  const isAdmin = hasRole(role, "ADMIN");

  const sources = await db.leadSource.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { leads: true } } },
  });

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <div className="border-b border-zinc-800/60 px-4 sm:px-8 py-6 flex items-center gap-4">
        <Link href={`/w/${workspace.slug}/leads`} className="text-zinc-500 hover:text-white" aria-label="Back to leads">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Lead sources and settings</h1>
          <p className="text-xs text-zinc-500 mt-1">Where leads come from, and the context the AI uses to score them and draft follow-ups.</p>
        </div>
      </div>
      <div className="px-4 sm:px-8 py-8 max-w-4xl space-y-10">
        <section>
          <h2 className="text-lg font-semibold mb-3">Sources</h2>
          <LeadSourcesManager
            canEdit={isAdmin}
            origin={appOrigin(await headers())}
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
