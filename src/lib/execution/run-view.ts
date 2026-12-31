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

const PICTURE = /^data:image\/[\w.+-]+;base64,/;
/** Up to here a picture is handed on as it is. */
const SMALL_PICTURE = 200_000;
const PREVIEW_SIDE = 800;

async function small(value: unknown, keepPictures: boolean): Promise<unknown> {
  if (typeof value === 'string') {
    if (value.length <= SMALL_PICTURE || !PICTURE.test(value)) return value;
    if (!keepPictures) return null;
    try {
      const { default: sharp } = await import('sharp');
      const preview = await sharp(Buffer.from(value.slice(value.indexOf(',') + 1), 'base64'), { limitInputPixels: 50_000_000 }).resize(PREVIEW_SIDE, PREVIEW_SIDE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer();
      return `data:image/jpeg;base64,${preview.toString('base64')}`;
    } catch {
      return null;
    }
  }
  if (Array.isArray(value)) return Promise.all(value.map((item) => small(item, keepPictures)));
  if (value && typeof value === 'object') return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await small(item, keepPictures)])));
  return value;
}

/**
 * How each step of a run stands, for the canvas that asks every second. Not the
 * steps themselves: the canvas has them, they can hold keys and photos, and an
 * answer over 4.5 MB doesn't get through Vercel. Pictures come once the run is
 * over, and small; the full ones stay with the run.
 */
export async function runProgress(nodes: unknown, nodeDetails: unknown, outputs: unknown, { over }: { over: boolean }) {
  return Promise.all(
    overlayRunOnNodes(nodes, nodeDetails, outputs).map(async (node) => {
      const { id, type, data } = asRecord(node);
      const { output, executionStatus, executionError } = asRecord(data);
      const shown = await small(output, over);
      return { id, type, data: { output: shown, result: shown, executionStatus, executionError } };
    })
  );
}
