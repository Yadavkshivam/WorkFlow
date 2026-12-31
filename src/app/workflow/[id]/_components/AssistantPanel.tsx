'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useReactFlow, type Edge, type Node } from '@xyflow/react';
import { AlertTriangle, Loader2, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { assistWorkflow } from '@/actions/assistant';
import { renameWorkflow } from '@/actions/workflow';
import { attempt } from '@/lib/requests';
import { useWorkflowStore } from '@/store/workflowStore';
import { plainGraph } from './canvas/canvasSaver';
import { isEmptyCanvas } from '@/modules/apps/assistant-spec';

type Message =
  | { role: 'user'; text: string }
  // undoSnapshot is the history entry pushed when the change was applied; the
  // change can be undone only while it is still the newest history entry.
  | { role: 'assistant'; text: string; warnings: string[]; changes: string; request: string; undoSnapshot: unknown; undone: boolean }
  | { role: 'error'; text: string };

const SUGGESTIONS = [
  'Screen a resume against a job description, score the fit and list strengths and gaps',
  'Read an uploaded invoice PDF, extract vendor, number, date and total, have someone check it, then save it',
  'Triage a support ticket: classify it, rate urgency, draft a reply, and send urgent ones to a person for review',
];

const STEP_TYPES = new Set(['requestInputs', 'responseNode']);

// What the user can change on the canvas, ignoring selection and drag state.
function graphKey(nodes: Node[], edges: Edge[]) {
  return JSON.stringify([
    nodes.map(({ selected: _selected, dragging: _dragging, measured: _measured, ...node }) => node),
    edges.map(({ selected: _selected, ...edge }) => edge),
  ]);
}

function describeChanges(before: Node[], after: Node[]) {
  const steps = (nodes: Node[]) => new Map(nodes.filter((node) => !STEP_TYPES.has(String(node.type))).map((node) => [node.id, node]));
  const old = steps(before);
  const next = steps(after);
  const added = [...next.keys()].filter((id) => !old.has(id)).length;
  const removed = [...old.keys()].filter((id) => !next.has(id)).length;
  const changed = [...next.keys()].filter((id) => old.has(id) && JSON.stringify(old.get(id)!.data) !== JSON.stringify(next.get(id)!.data)).length;
  const fields = (nodes: Node[]) => ((nodes.find((node) => node.type === 'requestInputs')?.data as any)?.fields ?? []).length;
  const parts = [
    added && `${added} step${added === 1 ? '' : 's'} added`,
    changed && `${changed} changed`,
    removed && `${removed} removed`,
    fields(after) !== fields(before) && `${fields(after)} form input${fields(after) === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Only connections or settings changed';
}

// Chat-style panel: describe a workflow and it is built on the canvas, or ask
// for changes to the one on the canvas. Every change can be undone, and the
// canvas stays fully editable by hand in between.
export function AssistantPanel({
  workflowId,
  workflowName,
  disabled,
  onClose,
}: {
  workflowId: string;
  workflowName: string;
  disabled?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { fitView } = useReactFlow();
  const nodes = useWorkflowStore((state) => state.nodes);
  const edges = useWorkflowStore((state) => state.edges);
  const lastSnapshot = useWorkflowStore((state) => state.past.at(-1));
  const [messages, setMessages] = useState<Message[]>([]);
  const [request, setRequest] = useState('');
  const [startOver, setStartOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const empty = isEmptyCanvas(nodes);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  const send = async (text = request) => {
    const trimmed = text.trim();
    if (trimmed.length < 3 || busy || disabled) return;
    const mode = empty || startOver ? 'create' : 'modify';
    // Only requests that were applied (and not undone) are "already applied".
    const history = messages
      .filter((message): message is Extract<Message, { role: 'assistant' }> => message.role === 'assistant' && !message.undone)
      .map((message) => message.request)
      .slice(-5);
    setMessages((current) => [...current, { role: 'user', text: trimmed }]);
    setRequest('');
    setBusy(true);
    try {
      const { nodes: before, edges: beforeEdges } = useWorkflowStore.getState();
      const beforeKey = graphKey(before, beforeEdges);
      const question = { request: trimmed, mode, ...(plainGraph({ nodes: before, edges: beforeEdges }) as any), history: mode === 'modify' ? history : [] } as Parameters<typeof assistWorkflow>[1];
      const result = await attempt(() => assistWorkflow(workflowId, question), question);
      if (!result.ok) {
        setMessages((current) => [...current, { role: 'error', text: result.error }]);
        return;
      }
      // Edits made (or a run started) while the assistant worked would be
      // overwritten by its result, so it is not applied over them.
      const latest = useWorkflowStore.getState();
      if (graphKey(latest.nodes, latest.edges) !== beforeKey) {
        setMessages((current) => [
          ...current,
          { role: 'error', text: 'The canvas changed while I was working, so I did not apply this change. Send the request again.' },
        ]);
        return;
      }
      const { nodes: nextNodes, edges: nextEdges, summary, warnings, name } = result.data;
      const changes = describeChanges(before, nextNodes as Node[]);
      useWorkflowStore.getState().replaceGraph(nextNodes as Node[], nextEdges as Edge[]);
      const undoSnapshot = useWorkflowStore.getState().past.at(-1);
      setMessages((current) => [
        ...current,
        { role: 'assistant', text: summary || 'Done.', warnings, changes, request: trimmed, undoSnapshot, undone: false },
      ]);
      setStartOver(false);
      window.setTimeout(() => fitView({ padding: 0.2, duration: 600 }), 50);

      if (mode === 'create' && workflowName === 'Untitled Workflow' && name && name !== 'Untitled Workflow') {
        // The change is already applied; a failed rename only keeps the old name.
        try {
          await renameWorkflow(workflowId, name);
          router.refresh();
        } catch (error) {
          console.error('Renaming the workflow failed', error);
        }
      }
    } catch {
      setMessages((current) => [...current, { role: 'error', text: 'The assistant could not be reached. Check your connection and try again.' }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute left-4 top-20 bottom-24 z-20 flex w-96 max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <span className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
          <Sparkles className="h-4 w-4 text-pink-500" /> AI Assistant
        </span>
        <button onClick={onClose} className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Close assistant">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
        {messages.length === 0 && (
          <div className="space-y-3">
            <p className="text-zinc-600 dark:text-zinc-400">
              {empty
                ? 'Describe the problem you want to solve. I will build the form, the steps and the connections on the canvas. You can then edit anything by hand or ask me for changes.'
                : 'Ask for a change to this workflow, e.g. "add a human review before saving" or "also return a priority from 1 to 5". Every change can be undone.'}
            </p>
            {empty && (
              <div className="space-y-2">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    disabled={busy || disabled}
                    onClick={() => send(suggestion)}
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-left text-xs text-zinc-700 hover:border-pink-400 hover:bg-pink-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-pink-500/10"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {messages.map((message, index) =>
          message.role === 'user' ? (
            <div key={index} className="ml-8 rounded-xl bg-pink-600 px-3 py-2 text-white whitespace-pre-wrap">{message.text}</div>
          ) : message.role === 'error' ? (
            <div key={index} role="alert" className="mr-8 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">{message.text}</div>
          ) : (
            <div key={index} className="mr-8 space-y-2 rounded-xl bg-zinc-100 px-3 py-2 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
              <p className="whitespace-pre-wrap">{message.text}</p>
              <p className="text-xs text-zinc-500">{message.changes}</p>
              {message.warnings.length > 0 && (
                <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-300">
                  {message.warnings.map((warning) => (
                    <li key={warning} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{warning}</li>
                  ))}
                </ul>
              )}
              {!message.undone && message.undoSnapshot !== undefined && message.undoSnapshot === lastSnapshot && (
                <button
                  type="button"
                  onClick={() => {
                    useWorkflowStore.getState().undo();
                    setMessages((current) => current.map((item, i) => (i === index && item.role === 'assistant' ? { ...item, undone: true, changes: `${item.changes} (undone)` } : item)));
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-pink-600 hover:underline dark:text-pink-400"
                >
                  <RotateCcw className="h-3 w-3" /> Undo this change
                </button>
              )}
            </div>
          )
        )}

        {busy && (
          <div className="mr-8 flex items-center gap-2 rounded-xl bg-zinc-100 px-3 py-2 text-zinc-500 dark:bg-zinc-800">
            <Loader2 className="h-4 w-4 animate-spin" /> {empty || startOver ? 'Designing your workflow…' : 'Updating the workflow…'}
          </div>
        )}
      </div>

      <div className="space-y-2 border-t border-zinc-200 p-3 dark:border-zinc-800">
        {!empty && (
          <label className="flex items-center gap-2 text-xs text-zinc-500">
            <input type="checkbox" checked={startOver} onChange={(event) => setStartOver(event.target.checked)} />
            Start over (replace the steps instead of changing them)
          </label>
        )}
        <div className="flex items-end gap-2">
          <textarea
            className="max-h-40 min-h-[44px] flex-1 resize-y rounded-lg border border-zinc-300 bg-white p-2 text-sm text-zinc-900 focus:border-pink-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
            placeholder={empty || startOver ? 'Describe the problem to solve…' : 'Describe a change…'}
            value={request}
            maxLength={4000}
            disabled={busy || disabled}
            onChange={(event) => setRequest(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <button
            type="button"
            onClick={() => send()}
            disabled={busy || disabled || request.trim().length < 3}
            className="rounded-lg bg-pink-600 p-2.5 text-white hover:bg-pink-500 disabled:opacity-50"
            aria-label="Send"
            title="Send (⌘/Ctrl + Enter)"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
        {disabled && <p className="text-xs text-zinc-500">Wait for the run to finish.</p>}
      </div>
    </div>
  );
}
