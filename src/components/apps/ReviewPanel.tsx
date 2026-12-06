'use client';

import { useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { OutputView } from './OutputView';

export type PendingReview = { id: string; title: string; instructions: string | null; value: unknown };

// Shows what a paused step received and lets a person approve (optionally
// after editing) or reject it. The run continues as soon as they decide.
export function ReviewPanel({ review, canDecide, onDecided }: { review: PendingReview; canDecide: boolean; onDecided?: () => void }) {
  const isText = typeof review.value === 'string';
  const initial = isText ? (review.value as string) : JSON.stringify(review.value ?? null, null, 2);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initial);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (approved: boolean) => {
    setError(null);
    let value: unknown = undefined;
    if (editing && draft !== initial) {
      if (isText) value = draft;
      else {
        try {
          value = JSON.parse(draft);
        } catch {
          setError('The edited value is not valid JSON.');
          return;
        }
      }
    }
    setBusy(approved ? 'approve' : 'reject');
    try {
      const response = await fetch(`/api/apps/reviews/${review.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved, ...(value !== undefined ? { value } : {}), ...(note.trim() ? { note: note.trim() } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? 'The decision could not be saved.');
        return;
      }
      onDecided?.();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
      <div>
        <p className="text-sm font-semibold text-amber-200">{review.title}</p>
        {review.instructions && <p className="mt-1 text-sm text-zinc-400 whitespace-pre-wrap">{review.instructions}</p>}
      </div>

      {editing ? (
        <textarea
          className="w-full rounded-lg border border-zinc-700 bg-zinc-950 p-3 font-mono text-xs text-zinc-200 focus:border-amber-500 focus:outline-none"
          rows={Math.min(16, Math.max(4, draft.split('\n').length + 1))}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3"><OutputView value={review.value} /></div>
      )}

      {canDecide ? (
        <>
          <input
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
            placeholder="Note (optional)"
            value={note}
            maxLength={1000}
            onChange={(event) => setNote(event.target.value)}
          />
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy !== null} onClick={() => decide(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60">
              {busy === 'approve' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {editing && draft !== initial ? 'Approve with edits' : 'Approve'}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => decide(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 px-4 py-2 text-sm font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-60">
              {busy === 'reject' ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
              Reject
            </button>
            <button type="button" onClick={() => { setEditing(!editing); setDraft(initial); }} className="ml-auto text-xs text-zinc-400 hover:text-white">
              {editing ? 'Cancel edit' : 'Edit before approving'}
            </button>
          </div>
        </>
      ) : (
        <p className="text-xs text-zinc-500">Waiting for an operator or admin to decide.</p>
      )}
    </div>
  );
}
