const STYLES: Record<string, { label: string; className: string }> = {
  UPLOADED: { label: "Queued", className: "text-zinc-300 bg-zinc-400/10 border-zinc-400/20" },
  EXTRACTING: { label: "Extracting", className: "text-blue-300 bg-blue-400/10 border-blue-400/20" },
  NEEDS_REVIEW: { label: "Needs review", className: "text-amber-300 bg-amber-400/10 border-amber-400/20" },
  APPROVED: { label: "Approved", className: "text-emerald-300 bg-emerald-400/10 border-emerald-400/20" },
  REJECTED: { label: "Rejected", className: "text-zinc-400 bg-zinc-400/10 border-zinc-400/20" },
  EXPORTED: { label: "Exported", className: "text-purple-300 bg-purple-400/10 border-purple-400/20" },
  FAILED: { label: "Failed", className: "text-red-300 bg-red-400/10 border-red-400/20" },
  OPEN: { label: "Open", className: "text-emerald-300 bg-emerald-400/10 border-emerald-400/20" },
  CLOSED: { label: "Closed", className: "text-zinc-400 bg-zinc-400/10 border-zinc-400/20" },
};

export function StatusChip({ status }: { status: string }) {
  const style = STYLES[status] ?? { label: status, className: "text-zinc-300 bg-zinc-400/10 border-zinc-400/20" };
  return (
    <span className={`inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${style.className}`}>
      {style.label}
    </span>
  );
}
