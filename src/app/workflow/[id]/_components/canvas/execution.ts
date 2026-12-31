import type { Edge, Node } from '@xyflow/react';

export type RunScope = 'full' | 'single' | 'partial';

// Base URL of the run API when it is hosted separately (default: same origin).
export const API_BASE = process.env.NEXT_PUBLIC_API_URL || '';

export function getExecutionNodeIds(nodes: Node[], scope: RunScope, targetNodeIds: string[]) {
  if (scope === 'full' || targetNodeIds.length === 0) {
    return new Set(nodes.map((node) => node.id));
  }
  const nodeIds = new Set(nodes.map((node) => node.id));
  return new Set(targetNodeIds.filter((id) => nodeIds.has(id)));
}

// Nodes with no pending inputs inside the run: they start running first.
export function getInitialRunnableNodeIds(nodes: Node[], edges: Edge[], scope: RunScope, targetNodeIds: string[]) {
  const executionSet = getExecutionNodeIds(nodes, scope, targetNodeIds);
  const dependencyCounts = new Map<string, number>();
  for (const nodeId of executionSet) dependencyCounts.set(nodeId, 0);
  for (const edge of edges) {
    if (!executionSet.has(edge.source) || !executionSet.has(edge.target)) continue;
    dependencyCounts.set(edge.target, (dependencyCounts.get(edge.target) ?? 0) + 1);
  }
  return new Set([...dependencyCounts.entries()].filter(([, count]) => count === 0).map(([nodeId]) => nodeId));
}

export function withExecutionStatus(nodes: Node[], activeIds: Set<string>, status: 'running' | 'idle') {
  return nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      executionStatus: activeIds.has(node.id) ? status : node.data?.executionStatus === 'running' ? 'idle' : node.data?.executionStatus,
      executionError: activeIds.has(node.id) && status === 'running' ? undefined : node.data?.executionError,
    },
  }));
}

/**
 * Puts the status and results of a run on the steps that are on the canvas now.
 * Only those: the run works on a copy of the workflow, and taking over that
 * copy would undo what was changed since it started.
 */
export function withRunResults(nodes: Node[], runNodes: Node[]) {
  const byId = new Map(runNodes.map((node) => [node.id, node.data ?? {}]));
  return nodes.map((node) => {
    const run = byId.get(node.id);
    if (!run) return node;
    const { executionStatus, executionError } = run;
    // A step the run doesn't touch keeps what it shows.
    const { output, result } = executionStatus === 'idle' && run.output === undefined ? node.data ?? {} : run;
    return { ...node, data: { ...node.data, output, result, executionStatus, executionError } };
  });
}
