"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Mail, Sparkles } from "lucide-react";
import {
  addLeadNoteAction,
  approveDraftAction,
  closeReminderAction,
  generateDraftAction,
  markDraftSentAction,
  scheduleDraftSendAction,
  cancelScheduledSendAction,
  moveLeadStageAction,
  rejectDraftAction,
  requalifyLeadAction,
  scheduleReminderAction,
  updateDraftAction,
  updateLeadAction,
} from "@/actions/leads";
import { attempt } from "@/lib/requests";
import { LocalTime } from "@/components/LocalTime";

const inputClass = "w-full rounded-md bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-sm text-white placeholder:text-zinc-600 disabled:opacity-70";
const primary = "rounded-md bg-white px-3 py-1.5 text-sm font-semibold text-black hover:bg-zinc-200 disabled:opacity-50";
const secondary = "rounded-md border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800 disabled:opacity-50";

type Result = { ok: true } | { ok: false; error: string };

function useAction() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (action: () => Promise<Result | { ok: boolean; error?: string }>, onOk?: () => void) => {
    setError(null);
    startTransition(async () => {
      const result = await attempt(action);
      if (result.ok) {
        onOk?.();
        router.refresh();
      } else {
        setError(("error" in result && result.error) || "Something went wrong.");
      }
    });
  };
  return { error, pending, run };
}

// ── Details ───────────────────────────────────────────────────────────────
export type LeadDetails = { name: string; email: string | null; company: string | null; phone: string | null; message: string | null; ownerId: string | null };

export function LeadDetailsForm({ leadId, initial, members, canEdit }: { leadId: string; initial: LeadDetails; members: { userId: string; name: string }[]; canEdit: boolean }) {
  const [values, setValues] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { error, pending, run } = useAction();
  const field = (key: keyof LeadDetails, label: string, multiline = false) => (
    <label className="block">
      <span className="block text-xs text-zinc-400 mb-1">{label}</span>
      {multiline ? (
        <textarea rows={3} className={inputClass} disabled={!canEdit} value={values[key] ?? ""} onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
      ) : (
        <input className={inputClass} disabled={!canEdit} value={values[key] ?? ""} onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
      )}
    </label>
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {field("name", "Name")}
        {field("company", "Company")}
        {field("email", "Email")}
        {field("phone", "Phone")}
      </div>
      {field("message", "What they asked for", true)}
      <label className="block">
        <span className="block text-xs text-zinc-400 mb-1">Owner</span>
        <select className={inputClass} disabled={!canEdit} value={values.ownerId ?? ""} onChange={(e) => setValues({ ...values, ownerId: e.target.value || null })}>
          <option value="">Unassigned</option>
          {members.map((member) => (
            <option key={member.userId} value={member.userId}>{member.name}</option>
          ))}
        </select>
      </label>
      {canEdit ? (
        <div className="flex items-center gap-3">
          <button type="button" className={primary} disabled={pending} onClick={() => run(() => updateLeadAction(leadId, values), () => setSaved(true))}>
            {pending ? "Saving…" : "Save details"}
          </button>
          {saved && !pending && !error ? <span className="text-sm text-emerald-400">Saved.</span> : null}
          {error ? <span className="text-sm text-red-400">{error}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export function RequalifyButton({ leadId }: { leadId: string }) {
  const { error, pending, run } = useAction();
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" className={secondary} disabled={pending} onClick={() => run(() => requalifyLeadAction(leadId))}>
        {pending ? "Queuing…" : "Re-run qualification"}
      </button>
      {error ? <span className="text-xs text-red-400">{error}</span> : null}
    </span>
  );
}

// ── Drafts ────────────────────────────────────────────────────────────────
export type DraftView = { id: string; subject: string; body: string; status: string; version: number; createdAt: string; model: string | null; sendStatus: string; scheduledSendAt: string | null; sentAt: string | null; sendError: string | null };

function DraftCard({ draft, leadEmail, canEdit }: { draft: DraftView; leadEmail: string | null; canEdit: boolean }) {
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [copied, setCopied] = useState(false);
  const [sendAt, setSendAt] = useState("");
  const { error, pending, run } = useAction();
  const dirty = subject !== draft.subject || body !== draft.body;
  const editable = canEdit && draft.status === "DRAFT";

  return (
    <div className={`rounded-lg border p-3 space-y-2 ${draft.status === "APPROVED" ? "border-emerald-500/40" : draft.status === "REJECTED" ? "border-zinc-800 opacity-60" : "border-zinc-700"}`}>
      <div className="flex items-center justify-between text-xs text-zinc-500">
        <span>
          {draft.status === "DRAFT" ? "Draft — needs approval" : draft.status === "APPROVED" ? "Approved" : "Rejected"} · <LocalTime iso={draft.createdAt} />
          {draft.model === "mock" ? " · mock" : ""}
        </span>
      </div>
      <input className={inputClass} value={subject} disabled={!editable} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" />
      <textarea className={`${inputClass} font-[inherit]`} rows={8} value={body} disabled={!editable} onChange={(e) => setBody(e.target.value)} aria-label="Body" />

      {editable ? (
        <div className="flex flex-wrap gap-2">
          {dirty ? (
            <button type="button" className={secondary} disabled={pending} onClick={() => run(() => updateDraftAction(draft.id, { version: draft.version, subject, body }))}>Save edits</button>
          ) : (
            <button type="button" className={primary} disabled={pending} onClick={() => run(() => approveDraftAction(draft.id, draft.version))}>Approve</button>
          )}
          <button type="button" className={secondary} disabled={pending} onClick={() => run(() => rejectDraftAction(draft.id, draft.version))}>Reject</button>
        </div>
      ) : null}

      {/* Only an approved draft can leave the app, and only through the user's own mail client. */}
      {canEdit && draft.status === "APPROVED" ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={secondary}
            onClick={async () => {
              await navigator.clipboard.writeText(`${draft.subject}\n\n${draft.body}`);
              setCopied(true);
            }}
          >
            <Copy className="inline w-3.5 h-3.5 mr-1" />
            {copied ? "Copied" : "Copy"}
          </button>
          {leadEmail ? (
            <a className={secondary} href={`mailto:${encodeURIComponent(leadEmail)}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`}>
              <Mail className="inline w-3.5 h-3.5 mr-1" /> Open in mail app
            </a>
          ) : null}
          <button type="button" className={primary} disabled={pending} onClick={() => run(() => markDraftSentAction(draft.id))}>I sent it</button>
        </div>
      ) : null}

      {/* Scheduled auto-send: the cron runner emails the lead at the chosen time. */}
      {canEdit && draft.status === "APPROVED" && leadEmail ? (
        draft.sendStatus === "SENT" ? (
          <p className="text-xs text-emerald-400">Sent automatically{draft.sentAt ? <> · <LocalTime iso={draft.sentAt} /></> : null}</p>
        ) : draft.sendStatus === "SCHEDULED" || draft.sendStatus === "SENDING" ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
            <span>Will be emailed to {leadEmail}{draft.scheduledSendAt ? <> at <LocalTime iso={draft.scheduledSendAt} /></> : null}</span>
            {draft.sendStatus === "SCHEDULED" ? (
              <button type="button" className={secondary} disabled={pending} onClick={() => run(() => cancelScheduledSendAction(draft.id))}>Cancel</button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <input type="datetime-local" className={inputClass} style={{ width: "auto" }} value={sendAt} onChange={(e) => setSendAt(e.target.value)} aria-label="Send at" />
            <button
              type="button"
              className={primary}
              disabled={pending || !sendAt}
              onClick={() => run(() => scheduleDraftSendAction(draft.id, new Date(sendAt).toISOString()))}
            >
              Schedule send
            </button>
            {draft.sendStatus === "FAILED" ? <span className="text-xs text-red-400">Last send failed: {draft.sendError ?? "unknown error"}</span> : null}
          </div>
        )
      ) : null}
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
    </div>
  );
}

export function DraftsPanel({ leadId, leadEmail, drafts, canEdit }: { leadId: string; leadEmail: string | null; drafts: DraftView[]; canEdit: boolean }) {
  const { error, pending, run } = useAction();
  return (
    <div className="space-y-3">
      {canEdit ? (
        <div className="flex items-center gap-3">
          <button type="button" className={primary} disabled={pending} onClick={() => run(() => generateDraftAction(leadId))}>
            <Sparkles className="inline w-3.5 h-3.5 mr-1" />
            {pending ? "Writing…" : "Draft a follow-up"}
          </button>
          <span className="text-xs text-zinc-500">Drafts are never sent automatically.</span>
        </div>
      ) : null}
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
      {drafts.map((draft) => (
        <DraftCard key={`${draft.id}-${draft.version}`} draft={draft} leadEmail={leadEmail} canEdit={canEdit} />
      ))}
      {drafts.length === 0 ? <p className="text-sm text-zinc-500">No drafts yet.</p> : null}
    </div>
  );
}

// ── Reminders ─────────────────────────────────────────────────────────────
export type ReminderView = { id: string; dueAt: string; note: string | null; status: string; ownerName: string };

function defaultDueValue(daysAhead: number) {
  const date = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  date.setHours(9, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T09:00`;
}

export function RemindersPanel({
  leadId,
  reminders,
  members,
  currentUserId,
  suggestDays,
  canEdit,
}: {
  leadId: string;
  reminders: ReminderView[];
  members: { userId: string; name: string }[];
  currentUserId: string;
  suggestDays: number;
  canEdit: boolean;
}) {
  const [due, setDue] = useState(() => defaultDueValue(suggestDays));
  const [note, setNote] = useState("");
  const [ownerId, setOwnerId] = useState(currentUserId);
  const { error, pending, run } = useAction();

  return (
    <div className="space-y-3">
      {canEdit ? (
        <div className="grid grid-cols-1 md:grid-cols-[180px_1fr_160px_auto] gap-2 items-center">
          <input type="datetime-local" className={inputClass} value={due} onChange={(e) => setDue(e.target.value)} aria-label="Remind at" />
          <input className={inputClass} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <select className={inputClass} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} aria-label="Remind who">
            {members.map((member) => (
              <option key={member.userId} value={member.userId}>{member.userId === currentUserId ? "Me" : member.name}</option>
            ))}
          </select>
          <button
            type="button"
            className={primary}
            disabled={pending || !due}
            // datetime-local is the viewer's local time; send it as an absolute instant.
            onClick={() => run(() => scheduleReminderAction(leadId, { dueAt: new Date(due).toISOString(), note, ownerId }), () => setNote(""))}
          >
            Schedule
          </button>
        </div>
      ) : null}
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
      <ul className="space-y-2 text-sm">
        {reminders.map((reminder) => (
          <li key={reminder.id} className="flex flex-wrap items-center gap-2">
            <span className={reminder.status === "SCHEDULED" || reminder.status === "SENT" ? "text-zinc-200" : "text-zinc-500 line-through"}>
              <LocalTime iso={reminder.dueAt} />
            </span>
            <span className="text-zinc-500">· {reminder.ownerName}</span>
            {reminder.note ? <span className="text-zinc-400">· {reminder.note}</span> : null}
            <span className="text-xs text-zinc-500 lowercase">({reminder.status})</span>
            {canEdit && reminder.status === "SCHEDULED" ? (
              <button type="button" className="text-xs underline text-zinc-400 hover:text-white" onClick={() => run(() => closeReminderAction(reminder.id, "CANCELLED"))}>Cancel</button>
            ) : null}
            {canEdit && (reminder.status === "SCHEDULED" || reminder.status === "SENT") ? (
              <button type="button" className="text-xs underline text-zinc-400 hover:text-white" onClick={() => run(() => closeReminderAction(reminder.id, "DONE"))}>Done</button>
            ) : null}
          </li>
        ))}
        {reminders.length === 0 ? <li className="text-zinc-500">No reminders.</li> : null}
      </ul>
    </div>
  );
}

// ── Notes ─────────────────────────────────────────────────────────────────
export function NoteForm({ leadId }: { leadId: string }) {
  const [text, setText] = useState("");
  const { error, pending, run } = useAction();
  return (
    <div className="space-y-2">
      <textarea className={inputClass} rows={2} placeholder="Add a note for the team (used as context for drafts)" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex items-center gap-3">
        <button type="button" className={secondary} disabled={pending || !text.trim()} onClick={() => run(() => addLeadNoteAction(leadId, text), () => setText(""))}>Add note</button>
        {error ? <span className="text-sm text-red-400">{error}</span> : null}
      </div>
    </div>
  );
}

// ── Stage ─────────────────────────────────────────────────────────────────
export function StageSelect({ leadId, stage, stages, canEdit }: { leadId: string; stage: string; stages: { value: string; label: string }[]; canEdit: boolean }) {
  const { error, pending, run } = useAction();
  return (
    <span className="inline-flex items-center gap-2">
      <select
        aria-label="Stage"
        disabled={!canEdit || pending}
        defaultValue={stage}
        onChange={(event) => run(() => moveLeadStageAction(leadId, event.target.value))}
        className="rounded-md bg-zinc-900 border border-zinc-700 px-2 py-1 text-sm text-white"
      >
        {stages.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
      {error ? <span className="text-xs text-red-400">{error}</span> : null}
    </span>
  );
}
