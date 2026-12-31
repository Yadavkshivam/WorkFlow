"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { createLeadAction, moveLeadStageAction } from "@/actions/leads";
import { LEAD_STAGES, STAGE_LABELS, type LeadStageValue } from "@/modules/leads/schemas";
import { LeadLabelChip } from "./LeadBits";
import { attempt } from "@/lib/requests";
import { LocalTime } from "@/components/LocalTime";

export type BoardLead = {
  id: string;
  name: string;
  company: string | null;
  stage: LeadStageValue;
  label: string | null;
  score: number | null;
  qualificationStatus: string;
  nextFollowUpAt: string | null;
  ownerName: string | null;
  source: string;
};

const inputClass = "w-full rounded-md bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-sm text-white placeholder:text-zinc-600";

function NewLeadForm({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: "", email: "", company: "", phone: "", message: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const result = await attempt(() => createLeadAction(values));
      if (!result.ok) return setError(result.error);
      if (result.data && !result.data.created) {
        setError("A lead with this email already exists; the details were added to its timeline.");
        router.refresh();
        return;
      }
      onDone();
      router.refresh();
    });

  return (
    <div className="rounded-2xl border border-zinc-800 p-4 space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        <input className={inputClass} aria-label="Name" required placeholder="Name *" value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} />
        <input className={inputClass} aria-label="Email" type="email" placeholder="Email" value={values.email} onChange={(e) => setValues({ ...values, email: e.target.value })} />
        <input className={inputClass} aria-label="Company" placeholder="Company" value={values.company} onChange={(e) => setValues({ ...values, company: e.target.value })} />
        <input className={inputClass} aria-label="Phone" placeholder="Phone" value={values.phone} onChange={(e) => setValues({ ...values, phone: e.target.value })} />
      </div>
      <textarea className={inputClass} rows={2} aria-label="What do they need?" placeholder="What do they need? (optional)" value={values.message} onChange={(e) => setValues({ ...values, message: e.target.value })} />
      <div className="flex items-center gap-3">
        <button type="button" disabled={pending || !values.name.trim()} onClick={submit} className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-zinc-200 disabled:opacity-50">
          {pending ? "Adding…" : "Add lead"}
        </button>
        <button type="button" className="text-sm text-zinc-400 hover:text-white" onClick={onDone}>Cancel</button>
        {error ? <span className="text-sm text-amber-300">{error}</span> : null}
      </div>
    </div>
  );
}

export function LeadBoard({ slug, leads, canEdit }: { slug: string; leads: BoardLead[]; canEdit: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState(leads);
  const [dragging, setDragging] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // Server refreshes replace local state when the props change.
  const [lastProps, setLastProps] = useState(leads);
  if (lastProps !== leads) {
    setLastProps(leads);
    setItems(leads);
  }

  const move = (leadId: string, stage: LeadStageValue) => {
    const previous = items;
    setItems((current) => current.map((lead) => (lead.id === leadId ? { ...lead, stage } : lead)));
    setError(null);
    startTransition(async () => {
      const result = await attempt(() => moveLeadStageAction(leadId, stage));
      if (!result.ok) {
        setItems(previous);
        setError(result.error);
      } else {
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-4">
      {canEdit ? (
        adding ? (
          <NewLeadForm onDone={() => setAdding(false)} />
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-2 rounded-md bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-zinc-200">
            <Plus className="w-4 h-4" /> New lead
          </button>
        )
      ) : null}
      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {LEAD_STAGES.map((stage) => {
          const column = items.filter((lead) => lead.stage === stage);
          return (
            <section
              key={stage}
              aria-label={`${STAGE_LABELS[stage]} stage`}
              onDragOver={(event) => {
                if (!canEdit) return;
                event.preventDefault();
                setOverStage(stage);
              }}
              onDragLeave={() => setOverStage(null)}
              onDrop={(event) => {
                event.preventDefault();
                setOverStage(null);
                const id = event.dataTransfer.getData("text/plain");
                if (id) move(id, stage);
                setDragging(null);
              }}
              className={`min-w-0 rounded-xl border p-2 min-h-[200px] transition-colors ${overStage === stage ? "border-purple-500 bg-purple-500/5" : "border-zinc-800 bg-zinc-900/40"}`}
            >
              <h2 className="px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">
                {STAGE_LABELS[stage]} <span className="text-zinc-600">{column.length}</span>
              </h2>
              <div className="space-y-2">
                {column.map((lead) => (
                  <article
                    key={lead.id}
                    draggable={canEdit}
                    onDragStart={(event) => {
                      event.dataTransfer.setData("text/plain", lead.id);
                      setDragging(lead.id);
                    }}
                    onDragEnd={() => setDragging(null)}
                    className={`rounded-lg border border-zinc-800 bg-zinc-900 p-2.5 text-sm [overflow-wrap:anywhere] ${dragging === lead.id ? "opacity-50" : ""} ${canEdit ? "cursor-grab" : ""}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                      <Link href={`/w/${slug}/leads/${lead.id}`} className="min-w-0 font-medium text-white hover:underline">
                        {lead.name}
                      </Link>
                      {lead.qualificationStatus === "PENDING" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-500 shrink-0" aria-label="Qualifying" />
                      ) : (
                        <LeadLabelChip label={lead.label} score={lead.score} />
                      )}
                    </div>
                    {lead.company ? <p className="text-xs text-zinc-400 mt-0.5">{lead.company}</p> : null}
                    <p className="text-[11px] text-zinc-500 mt-1.5">
                      {lead.nextFollowUpAt ? (
                        <>Follow up <LocalTime iso={lead.nextFollowUpAt} /></>
                      ) : (
                        <span className="capitalize">{lead.source}</span>
                      )}
                      {lead.ownerName ? ` · ${lead.ownerName}` : ""}
                    </p>
                    {canEdit ? (
                      // Keyboard and touch alternative to drag and drop.
                      <select
                        aria-label={`Move ${lead.name}`}
                        value={lead.stage}
                        onChange={(event) => move(lead.id, event.target.value as LeadStageValue)}
                        className="mt-2 w-full rounded bg-zinc-950 border border-zinc-800 px-1.5 py-0.5 text-[11px] text-zinc-400"
                      >
                        {LEAD_STAGES.map((option) => (
                          <option key={option} value={option}>{STAGE_LABELS[option]}</option>
                        ))}
                      </select>
                    ) : null}
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
