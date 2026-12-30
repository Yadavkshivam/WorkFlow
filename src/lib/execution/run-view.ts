import type { NodeLog } from './engine';
import { asRecord } from './node-data';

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

    const record = node as Record<string, unknown>;
    const nodeId = String(record.id);
    const detail = detailById.get(nodeId);
    const currentData = asRecord(record.data);
    const output = outputsById[nodeId] ?? currentData.output;

    return {
      ...record,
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
