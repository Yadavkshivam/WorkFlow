import { Suspense } from "react";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { maskSecrets } from "@/lib/execution/mask-secrets";
import { redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import CanvasWrapper from "./_components/Canvas";
import { ArrowLeft, Loader2 } from "lucide-react";
import Link from "next/link";
import { HistorySidebar } from "./_components/HistorySidebar";
import { normalizeWorkflowGraph } from "@/lib/workflow-normalize";
import { overlayRunOnNodes } from "@/lib/execution/run-view";
import { buildSampleWorkflowGraph, isBrokenSampleWorkflow } from "@/lib/sample-workflow";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function parseWorkflowJson(value: unknown) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  return [];
}

// ── Canvas area skeleton ──────────────────────────────────────────────────
function CanvasSkeleton() {
  return (
    <div className="w-full h-full bg-zinc-950 flex items-center justify-center">
      <div className="flex flex-col items-center gap-3 text-zinc-600">
        <Loader2 className="w-8 h-8 animate-spin" />
        <span className="text-sm">Loading canvas...</span>
      </div>
    </div>
  );
}

// ── Async canvas loader — streams in after DB responds ────────────────────
async function WorkflowCanvas({ id, workspaceId, backHref, canEdit }: { id: string; workspaceId: string; backHref: string; canEdit: boolean }) {
  noStore();
  const workflow = await db.workflow.findFirst({
    where: { id, workspaceId },
    omit: { undo: true },
    include: {
      // History only needs summaries; full outputs and definition snapshots stay on the server.
      runs: {
        orderBy: { startedAt: "desc" },
        take: 100,
        select: { id: true, startedAt: true, status: true, duration: true, scope: true, source: true, nodeDetails: true },
      },
    },
  });

  if (!workflow) {
    redirect(backHref);
  }

  // Parse saved layout — fall back to empty arrays if never saved
  const savedNodes = parseWorkflowJson(workflow.nodes);
  const savedEdges = parseWorkflowJson(workflow.edges);
  const shouldRepairSample = isBrokenSampleWorkflow(workflow.name, savedNodes as any);
  const repairedSample = shouldRepairSample ? buildSampleWorkflowGraph() : null;
  const normalizedGraph = shouldRepairSample
    ? { nodes: repairedSample!.nodes, edges: repairedSample!.edges, changed: true }
    : normalizeWorkflowGraph(savedNodes as any, savedEdges as any);

  if (normalizedGraph.changed && canEdit) {
    // Tidying up is no change of the workflow, so its revision stays; and it
    // must not undo one that was made since it was read.
    await db.workflow.updateMany({
      where: { id: workflow.id, workspaceId, revision: workflow.revision },
      data: {
        ...(shouldRepairSample ? { name: repairedSample!.name } : {}),
        nodes: normalizedGraph.nodes as any,
        edges: normalizedGraph.edges as any,
      },
    });
  }

  // Show the latest run's results on the canvas without writing them into the workflow.
  const latestRun = workflow.runs[0]
    ? await db.workflowRun.findFirst({
        where: { id: workflow.runs[0].id, workspaceId },
        select: { nodeDetails: true, outputs: true },
      })
    : null;
  const steps = canEdit ? normalizedGraph.nodes : maskSecrets(normalizedGraph.nodes);
  const displayNodes = latestRun ? overlayRunOnNodes(steps, latestRun.nodeDetails, latestRun.outputs) : steps;

  return (
    <>
      <div className="flex-1 min-w-0 relative">
        <CanvasWrapper
          workflowId={workflow.id}
          workflowName={workflow.name}
          initialNodes={displayNodes as typeof normalizedGraph.nodes}
          initialEdges={normalizedGraph.edges}
          revision={workflow.revision}
          canEdit={canEdit}
          activeRun={workflow.runs.find((run) => run.source === "canvas" && run.status === "running")?.id ?? null}
        />
      </div>

      <HistorySidebar runs={workflow.runs} />
    </>
  );
}

// ── Page shell renders instantly ─────────────────────────────────────────
export default async function WorkflowPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  noStore();
  const { id } = await params;
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;
  const backHref = `/w/${workspace.slug}/workflows`;

  // Fetch only name for the header — fast single-field query
  const workflowMeta = await db.workflow.findFirst({
    where: { id, workspaceId: workspace.id },
    select: { id: true, name: true },
  });

  if (!workflowMeta) {
    redirect(backHref);
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden">
      {/* Nav header — renders instantly using the fast meta query */}
      <div className="absolute top-4 left-4 z-10 flex items-center gap-4 bg-white/80 dark:bg-zinc-900/80 backdrop-blur-sm px-4 py-2 border border-zinc-200 dark:border-zinc-800 rounded-lg shadow-sm">
        <Link
          href={backHref}
          aria-label="Back to Workflows"
          className="text-zinc-500 hover:text-zinc-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <span className="max-w-[38vw] sm:max-w-[15rem] truncate font-semibold text-zinc-900 dark:text-zinc-100" title={workflowMeta.name}>
          {workflowMeta.name}
        </span>
      </div>

      {/* Canvas + sidebar stream in after full workflow fetch */}
      <Suspense fallback={<CanvasSkeleton />}>
        <WorkflowCanvas id={id} workspaceId={workspace.id} backHref={backHref} canEdit={hasRole(role, "OPERATOR")} />
      </Suspense>
    </div>
  );
}
