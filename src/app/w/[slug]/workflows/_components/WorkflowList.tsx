'use client';

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { Plus, Pencil, Trash2, Loader2, Zap, Clock, CheckCircle2, XCircle, PlayCircle, ChevronRight, LayoutTemplate } from "lucide-react";
import { createWorkflow, deleteWorkflow, renameWorkflow } from "@/actions/workflow";
import { createWorkflowFromTemplate } from "@/actions/apps";
import { attempt } from "@/lib/requests";
import { WORKFLOW_TEMPLATES } from "@/modules/apps/templates";

type WorkflowType = {
  id: string;
  name: string;
  updatedAt: Date;
  runs: { status: string; startedAt: Date; duration?: number | null }[];
};

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { icon: any; label: string; className: string }> = {
    success: { icon: CheckCircle2, label: "Success", className: "text-emerald-400 bg-emerald-400/10 border-emerald-400/20" },
    failed: { icon: XCircle, label: "Failed", className: "text-red-400 bg-red-400/10 border-red-400/20" },
    running: { icon: PlayCircle, label: "Running", className: "text-blue-400 bg-blue-400/10 border-blue-400/20" },
  };
  const cfg = map[status] ?? { icon: Clock, label: status, className: "text-zinc-400 bg-zinc-400/10 border-zinc-400/20" };
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${cfg.className}`}>
      <Icon className="w-3 h-3" />
      {cfg.label}
    </span>
  );
}

const cardVariants = {
  hidden: { opacity: 0, y: 24 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.06, duration: 0.4, ease: 'easeOut' as const },
  }),
};

export function WorkflowList({ initialWorkflows, canEdit = true }: { initialWorkflows: WorkflowType[]; canEdit?: boolean }) {
  const router = useRouter();
  const [isCreating, setIsCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [templateBusy, setTemplateBusy] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);

  const handleTemplate = async (templateId: string) => {
    setTemplateBusy(templateId);
    setError(null);
    const result = await attempt(() => createWorkflowFromTemplate(templateId));
    setTemplateBusy(null);
    if (!result.ok) return setError(result.error);
    if (result.data) router.push(`/workflow/${result.data.workflowId}`);
  };

  const handleCreate = async () => {
    setIsCreating(true);
    setError(null);
    const id = await attempt(() => createWorkflow("Untitled Workflow"));
    setIsCreating(false);
    if (typeof id !== "string") return setError(id.error);
    router.push(`/workflow/${id}`);
  };

  const handleDelete = async (id: string) => {
    if (confirm("Are you sure you want to delete this workflow?")) {
      setDeletingId(id);
      const failed = await attempt(() => deleteWorkflow(id));
      setDeletingId(null);
      setError(failed ? failed.error : null);
    }
  };

  const submitRename = async (id: string) => {
    if (editName.trim()) {
      const failed = await attempt(() => renameWorkflow(id, editName.trim()));
      setError(failed ? failed.error : null);
      if (failed) return; // the new name stays in the box
    }
    setEditingId(null);
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-500">{initialWorkflows.length} workflow{initialWorkflows.length !== 1 ? 's' : ''}</p>
        {canEdit && <div className="flex items-center gap-2">
        <div className="relative group">
          <button
            type="button"
            disabled={templateBusy !== null}
            className="flex items-center gap-2 border border-zinc-700 text-zinc-300 hover:text-white hover:border-pink-500/60 px-4 py-2 rounded-lg font-medium text-sm transition-all disabled:opacity-50"
          >
            {templateBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LayoutTemplate className="w-4 h-4" />}
            From template
          </button>
          <div className="absolute left-0 top-full pt-2 hidden sm:left-auto sm:right-0 group-hover:block group-focus-within:block z-20">
            <div className="w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-zinc-800 bg-zinc-900 p-1 shadow-xl">
              {WORKFLOW_TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => handleTemplate(template.id)}
                  disabled={templateBusy !== null}
                  className="w-full rounded-lg px-3 py-2 text-left hover:bg-zinc-800 disabled:opacity-50"
                >
                  <span className="block text-sm font-medium text-zinc-100">{template.name}</span>
                  <span className="block text-xs text-zinc-500">{template.description}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <button
          onClick={handleCreate}
          disabled={isCreating}
          className="flex items-center gap-2 bg-purple-600 hover:bg-purple-500 text-white px-4 py-2 rounded-lg font-medium text-sm transition-all shadow-lg shadow-purple-900/30 disabled:opacity-50"
        >
          {isCreating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          New Workflow
        </button>
        </div>}
      </div>

      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}

      {/* Empty state */}
      {initialWorkflows.length === 0 && (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="text-center py-24 border border-dashed border-zinc-700 rounded-2xl"
        >
          <div className="w-14 h-14 bg-purple-900/30 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <Zap className="w-7 h-7 text-purple-400" />
          </div>
          <h3 className="text-lg font-semibold text-zinc-200">No workflows yet</h3>
          <p className="text-zinc-500 text-sm mt-2">Click New Workflow to get started.</p>
        </motion.div>
      )}

      {/* Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <AnimatePresence>
          {initialWorkflows.map((wf, i) => {
            const lastRun = wf.runs?.[0];
            return (
              <motion.div
                key={wf.id}
                custom={i}
                variants={cardVariants}
                initial="hidden"
                animate="visible"
                exit={{ opacity: 0, scale: 0.95 }}
                className="group relative bg-zinc-900 border border-zinc-800 rounded-2xl p-5 hover:border-purple-500/50 hover:shadow-xl hover:shadow-purple-900/10 transition-all duration-300 cursor-pointer overflow-hidden"
                onClick={() => router.push(`/workflow/${wf.id}`)}
              >
                {/* Gradient shine on hover */}
                <div className="absolute inset-0 bg-gradient-to-br from-purple-600/0 via-transparent to-indigo-600/0 group-hover:from-purple-600/5 group-hover:to-indigo-600/5 transition-all duration-500 pointer-events-none rounded-2xl" />

                {/* Header */}
                <div className="flex items-start justify-between mb-4">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-purple-600/30 to-indigo-600/30 border border-purple-500/20 flex items-center justify-center flex-shrink-0">
                    <Zap className="w-4 h-4 text-purple-400" />
                  </div>

                  {/* Actions — viewers are read-only (the server enforces this too) */}
                  {canEdit && <div
                    className="flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100 transition-opacity"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      onClick={() => { setEditingId(wf.id); setEditName(wf.name); }}
                      aria-label={`Rename ${wf.name}`}
                      className="p-1.5 text-zinc-500 hover:text-zinc-200 rounded-md hover:bg-zinc-800 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDelete(wf.id)}
                      disabled={deletingId === wf.id}
                      aria-label={`Delete ${wf.name}`}
                      className="p-1.5 text-zinc-500 hover:text-red-400 rounded-md hover:bg-red-900/20 transition-colors"
                    >
                      {deletingId === wf.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>}
                </div>

                {/* Name */}
                {editingId === wf.id ? (
                  <input
                    autoFocus
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onBlur={() => submitRename(wf.id)}
                    onKeyDown={(e) => e.key === 'Enter' && submitRename(wf.id)}
                    onClick={(e) => e.stopPropagation()}
                    className="w-full bg-zinc-800 border border-purple-500/50 rounded-lg px-2 py-1 mb-1 text-sm font-semibold text-white focus:ring-2 focus:ring-purple-500 outline-none"
                  />
                ) : (
                  <h3 className="font-semibold text-zinc-100 truncate group-hover:text-white transition-colors">
                    {wf.name}
                  </h3>
                )}

                {/* Meta */}
                <div className="mt-4 flex items-center justify-between">
                  <div className="flex flex-col gap-1.5">
                    {lastRun && <StatusBadge status={lastRun.status} />}
                    <p suppressHydrationWarning className="text-[10px] text-zinc-600">
                      <Clock className="w-2.5 h-2.5 inline mr-1" />
                      {new Date(wf.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </p>
                  </div>

                  <div className="w-8 h-8 rounded-full bg-zinc-800 group-hover:bg-purple-600/20 flex items-center justify-center transition-colors">
                    <ChevronRight className="w-4 h-4 text-zinc-600 group-hover:text-purple-400 transition-colors" />
                  </div>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}
