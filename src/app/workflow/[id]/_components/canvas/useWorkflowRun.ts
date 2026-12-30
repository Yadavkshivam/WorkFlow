'use client';

import { useEffect, useState, type MutableRefObject } from 'react';
import { useRouter } from 'next/navigation';
import type { Edge, Node } from '@xyflow/react';
import { API_BASE, getExecutionNodeIds, getInitialRunnableNodeIds, withExecutionStatus, type RunScope } from './execution';

type Options = {
  workflowId: string;
  nodes: Node[];
  edges: Edge[];
  setNodes: (nodes: Node[]) => void;
  setEdges: (edges: Edge[]) => void;
  // Set before applying server state so autosave doesn't write it straight back.
  skipNextAutosaveRef: MutableRefObject<boolean>;
  onSaved: () => void;
};

const POLL_MS = 1200;

/** Starts canvas runs and polls a background run until it finishes. */
export function useWorkflowRun({ workflowId, nodes, edges, setNodes, setEdges, skipNextAutosaveRef, onSaved }: Options) {
  const router = useRouter();
  const [isExecuting, setIsExecuting] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);

  useEffect(() => {
    if (!activeRunId) return;
    const interval = window.setInterval(async () => {
      try {
        const response = await fetch(`${API_BASE}/api/execute?runId=${activeRunId}`, { cache: 'no-store' });
        if (!(response.headers.get('content-type') || '').includes('application/json')) {
          throw new Error('Run status endpoint returned a non-JSON response.');
        }
        const data = await response.json();
        if (!data.success) throw new Error(data.error || 'Failed to fetch run status');

        const workflowNodes = Array.isArray(data.workflow?.nodes) ? data.workflow.nodes : [];
        const workflowEdges = Array.isArray(data.workflow?.edges) ? data.workflow.edges : [];
        if (workflowNodes.length > 0) {
          skipNextAutosaveRef.current = true;
          setNodes(workflowNodes as Node[]);
          setEdges(workflowEdges as Edge[]);
        }
        if (data.run?.status !== 'running') {
          window.clearInterval(interval);
          setActiveRunId(null);
          setIsExecuting(false);
          router.refresh();
        }
      } catch (error) {
        console.error(error);
        window.clearInterval(interval);
        setActiveRunId(null);
        setIsExecuting(false);
      }
    }, POLL_MS);
    return () => window.clearInterval(interval);
  }, [activeRunId, router, setEdges, setNodes, skipNextAutosaveRef]);

  const runWorkflow = async (scope: RunScope, selectedNodeIds: string[]) => {
    const targetNodeIds = scope === 'full' ? [] : selectedNodeIds;
    let runStarted = false;
    try {
      setIsExecuting(true);
      const initialRunnable = getInitialRunnableNodeIds(nodes, edges, scope, targetNodeIds);
      setNodes(withExecutionStatus(nodes, initialRunnable, 'running'));

      const res = await fetch(`${API_BASE}/api/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodes, edges, workflowId, scope, targetNodeIds }),
      });
      const data = await res.json();

      if (data.success) {
        if (Array.isArray(data.nodes)) {
          // Finished inline: the response already has the final node states.
          setNodes(data.nodes as Node[]);
          setActiveRunId(null);
          onSaved();
          router.refresh();
          return;
        }
        runStarted = true;
        setActiveRunId(data.runId);
        router.refresh();
        return;
      }
      alert('Execution failed: ' + data.error);
      setNodes(withExecutionStatus(nodes, initialRunnable, 'idle'));
    } catch (error) {
      console.error(error);
      setNodes(withExecutionStatus(nodes, getExecutionNodeIds(nodes, scope, targetNodeIds), 'idle'));
      alert('Execution failed — check the console for details.');
    } finally {
      if (!runStarted) setIsExecuting(false);
    }
  };

  return { isExecuting, activeRunId, runWorkflow };
}
