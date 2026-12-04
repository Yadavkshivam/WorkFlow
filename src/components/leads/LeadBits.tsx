"use client";

// Small shared pieces for lead screens.

const LABEL_STYLES: Record<string, string> = {
  HOT: "text-red-300 bg-red-400/10 border-red-400/30",
  WARM: "text-amber-300 bg-amber-400/10 border-amber-400/30",
  COLD: "text-sky-300 bg-sky-400/10 border-sky-400/30",
};

export function LeadLabelChip({ label, score }: { label: string | null; score: number | null }) {
  if (!label) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${LABEL_STYLES[label] ?? ""}`}>
      {label}
      {score !== null ? <span className="opacity-70">{score}</span> : null}
    </span>
  );
}

// Renders an ISO timestamp in the viewer's own time zone.
export function LocalTime({ iso, dateOnly = false }: { iso: string | null; dateOnly?: boolean }) {
  if (!iso) return <span>—</span>;
  const date = new Date(iso);
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {dateOnly
        ? date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
        : date.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
    </time>
  );
}
