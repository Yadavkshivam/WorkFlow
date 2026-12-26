'use client';

import { useRef, type ChangeEvent } from 'react';
import { useReactFlow, type Edge, type Node } from '@xyflow/react';
import { updateWorkflow } from '@/actions/workflow';
import { workflowTransferSchema } from '@/lib/workflow-schema';
import { buildWorkflowTransferPayload, sanitizeWorkflowGraph } from '@/lib/workflow-normalize';

// Accepts our export format, a bare {nodes, edges} object, or a [nodes, edges] tuple.
export function parseWorkflowFile(json: unknown): { nodes: Node[]; edges: Edge[] } {
  const parsed = workflowTransferSchema.safeParse(json);
  if (parsed.success) return { nodes: parsed.data.nodes as Node[], edges: parsed.data.edges as Edge[] };
  if (json && typeof json === 'object' && !Array.isArray(json) && Array.isArray((json as { nodes?: unknown }).nodes)) {
    const value = json as { nodes: Node[]; edges?: unknown };
    return { nodes: value.nodes, edges: Array.isArray(value.edges) ? (value.edges as Edge[]) : [] };
  }
  if (Array.isArray(json)) return { nodes: (json[0] as Node[]) || [], edges: (json[1] as Edge[]) || [] };
  throw new Error('Unrecognized workflow format. Ensure your JSON has "nodes" and "edges" properties.');
}

type Options = {
  workflowId: string;
  nodes: Node[];
  edges: Edge[];
  initializeWorkflow: (nodes: Node[], edges: Edge[]) => void;
  onSaved: () => void;
};

/** JSON export (download) and import (file picker, validated and saved). */
export function useWorkflowTransfer({ workflowId, nodes, edges, initializeWorkflow, onSaved }: Options) {
  const { fitView } = useReactFlow();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const exportJson = () => {
    const payload = buildWorkflowTransferPayload('Trial Task Workflow', nodes, edges);
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${workflowId}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const openFilePicker = () => fileInputRef.current?.click();

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const graph = parseWorkflowFile(JSON.parse(await file.text()));
      const sanitized = sanitizeWorkflowGraph(graph.nodes, graph.edges);
      initializeWorkflow(sanitized.nodes, sanitized.edges); // atomic update, history reset
      await updateWorkflow(workflowId, sanitized.nodes as Node[], sanitized.edges as Edge[]);
      onSaved();
      setTimeout(() => fitView({ padding: 0.2, duration: 800 }), 200);
    } catch (error) {
      console.error('Import Error:', error);
      alert(`Import failed: ${error instanceof Error ? error.message : 'Please provide a valid workflow JSON export.'}`);
    } finally {
      event.target.value = '';
    }
  };

  return { fileInputRef, exportJson, openFilePicker, importFile };
}
