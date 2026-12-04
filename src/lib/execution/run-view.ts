import type { NodeLog } from './engine';

// Overlays a run's outputs and per-node status onto a graph for display.
// Used for live polling and for showing the latest results when the canvas
// loads; the result is never saved back as the workflow definition.
export function overlayRunOnNodes(nodes: unknown, nodeDetails: unknown, runOutputs: unknown) {
  const workflowNodes = Array.isArray(nodes) ? nodes : [];
  const details = Array.isArray(nodeDetails) ? nodeDetails : [];
  const outputsById = runOutputs && typeof runOutputs === 'object' && !Array.isArray(runOutputs)
    ? (runOutputs as Record<string, unknown>)
    : {};
  const detailById = new Map(
    details
      .filter((detail): detail is NodeLog => Boolean(detail && typeof detail === 'object' && 'id' in detail))
      .map((detail) => [detail.id, detail])
  );

  return workflowNodes.map((node) => {
    if (!node || typeof node !== 'object' || !('id' in node)) return node;

    const nodeId = String((node as any).id);
    const detail = detailById.get(nodeId);
    const currentData = ((node as any).data ?? {}) as Record<string, unknown>;
    const output = outputsById[nodeId] ?? currentData.output;

    return {
      ...(node as any),
      data: {
        ...currentData,
        output,
        result: output ?? currentData.result,
        executionStatus: detail?.status ?? 'idle',
        executionError: detail?.error,
      },
    };
  });
}
