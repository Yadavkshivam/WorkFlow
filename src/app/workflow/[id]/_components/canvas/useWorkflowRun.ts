'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Node } from '@xyflow/react';
import { pollUntilDone, requestJson, sendJson } from '@/lib/requests';
import { useWorkflowStore } from '@/store/workflowStore';
import { plainGraph } from './canvasSaver';
import { API_BASE, getExecutionNodeIds, getInitialRunnableNodeIds, withExecutionStatus, withRunResults, type RunScope } from './execution';

type RunAnswer = { success: boolean; run?: { status: string }; workflow?: { nodes?: Node[] } };

/** Status and results of a run (/api/execute). */
export const loadCanvasRun = (runId: string, signal?: AbortSignal) =>
  requestJson<RunAnswer>(`${API_BASE}/api/execute?runId=${encodeURIComponent(runId)}`, { cache: 'no-store', timeoutMs: 20_000, signal });
export const runEnded = (answer: RunAnswer) => answer.run?.status !== 'running';

const canvasNodes = () => useWorkflowStore.getState().nodes;

/**
 * Starts canvas runs and shows how they go, also of the one that was going
 * when the page opened (`activeRun`). Lost requests don't end the waiting.
 */
export function useWorkflowRun({ workflowId, activeRun = null, ready }: { workflowId: string; activeRun?: string | null; ready: boolean }) {
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const [activeRunId, setActiveRunId] = useState(activeRun);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!activeRunId || !ready) return;
    const stop = new AbortController();
    void pollUntilDone((signal) => loadCanvasRun(activeRunId, signal), {
      isDone: runEnded,
      onUpdate: ({ workflow }) => useWorkflowStore.getState().setNodes(withRunResults(canvasNodes(), workflow?.nodes ?? [])),
      onTrouble: (error) => setNotice(error && `${error} The run goes on, and its result appears here.`),
      signal: stop.signal,
    }).then((answer) => {
      if (!answer) return;
      setNotice(answer.ok ? null : answer.error);
      if (!answer.ok) useWorkflowStore.getState().setNodes(withExecutionStatus(canvasNodes(), new Set(), 'idle'));
      setActiveRunId(null);
      router.refresh(); // the history
    });
    return () => stop.abort();
  }, [activeRunId, ready, router]);

  const runWorkflow = useCallback(async (scope: RunScope, selectedNodeIds: string[]) => {
    const { nodes, edges, setNodes } = useWorkflowStore.getState();
    const targetNodeIds = scope === 'full' ? [] : selectedNodeIds;
    setStarting(true);
    setNotice(null);
    setNodes(withExecutionStatus(nodes, getInitialRunnableNodeIds(nodes, edges, scope, targetNodeIds), 'running'));
    const answer = await sendJson<{ runId: string }>(`${API_BASE}/api/execute`, { ...plainGraph({ nodes, edges }), workflowId, scope, targetNodeIds }, { timeoutMs: 180_000 });
    setStarting(false);
    if (answer.ok) {
      setActiveRunId(answer.data.runId);
      router.refresh();
      return;
    }
    setNodes(withExecutionStatus(canvasNodes(), getExecutionNodeIds(nodes, scope, targetNodeIds), 'idle'));
    setNotice(`The run could not be started. ${answer.error}`);
  }, [router, workflowId]);

  return { isExecuting: starting || activeRunId !== null, notice, runWorkflow };
}
