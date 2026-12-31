import { Suspense } from "react";
import { db } from "@/lib/db";
import { WorkflowList } from "./_components/WorkflowList";
import { seedSampleWorkflow } from "@/actions/workflow";
import { unstable_noStore as noStore } from "next/cache";
import { Sparkles } from "lucide-react";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import type { WorkspaceRole } from "@prisma/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// ── Async inner component — streamed via Suspense ─────────────────────────
async function WorkflowContent({ workspaceId, role }: { workspaceId: string; role: WorkspaceRole }) {
  noStore();

  const listQuery = (id?: string) =>
    db.workflow.findMany({
      where: { workspaceId, ...(id ? { id } : {}) },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        name: true,
        updatedAt: true,
        runs: {
          orderBy: { startedAt: "desc" },
          take: 1,
          select: {
            status: true,
            startedAt: true,
            duration: true,
          },
        },
      },
    });

  let workflows = await listQuery();

  // Viewers cannot create workflows, so only seed the sample for editors.
  if (workflows.length === 0 && hasRole(role, "OPERATOR")) {
    const workflowId = await seedSampleWorkflow();
    workflows = await listQuery(workflowId);
  }

  const totalRuns = workflows.reduce((acc: number, wf: any) => acc + (wf.runs?.length || 0), 0);

  return (
    <>
      {/* Stats */}
      <div className="hidden md:flex items-center gap-6 text-right absolute top-10 right-8">
        <div>
          <div className="text-2xl font-bold text-white">{workflows.length}</div>
          <div className="text-xs text-zinc-500 mt-0.5">Workflows</div>
        </div>
        <div className="w-px h-10 bg-zinc-800" />
        <div>
          <div className="text-2xl font-bold text-white">{totalRuns}</div>
          <div className="text-xs text-zinc-500 mt-0.5">Total Runs</div>
        </div>
      </div>

      {/* Workflow list */}
      <div className="max-w-6xl mx-auto px-4 sm:px-8 py-10">
        <WorkflowList initialWorkflows={workflows} canEdit={hasRole(role, "OPERATOR")} />
      </div>
    </>
  );
}

// ── Loading skeleton ──────────────────────────────────────────────────────
function WorkflowSkeleton() {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-8 py-10">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {[...Array(3)].map((_, i) => (
          <div
            key={i}
            className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 animate-pulse"
          >
            <div className="flex items-start justify-between mb-4">
              <div className="w-9 h-9 rounded-xl bg-zinc-800" />
              <div className="w-16 h-5 rounded bg-zinc-800" />
            </div>
            <div className="w-3/4 h-4 rounded bg-zinc-800 mb-2" />
            <div className="w-1/2 h-3 rounded bg-zinc-800/60" />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Page shell renders instantly, data streams in ─────────────────────────
export default async function WorkflowsPage() {
  noStore();
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      {/* Hero header — renders immediately, no DB dependency */}
      <div className="relative overflow-hidden border-b border-zinc-800/60">
        <div className="absolute inset-0 bg-gradient-to-br from-purple-900/30 via-zinc-950 to-indigo-900/20 pointer-events-none" />
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[200px] bg-purple-600/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative max-w-6xl mx-auto px-4 sm:px-8 py-10">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-7 h-7 rounded-lg bg-purple-600 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-white" />
            </div>
            <span className="text-xs font-semibold text-purple-400 uppercase tracking-widest">
              {workspace.name}
            </span>
          </div>
          <h1 className="text-4xl font-bold tracking-tight text-white">
            Workflows
          </h1>
          <p className="text-zinc-400 mt-2 text-sm">
            Build, execute and manage your AI-powered automations.
          </p>
        </div>
      </div>

      {/* Content streams in once DB responds */}
      <Suspense fallback={<WorkflowSkeleton />}>
        <WorkflowContent workspaceId={workspace.id} role={role} />
      </Suspense>
    </div>
  );
}
