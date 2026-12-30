// Typed access to React Flow node data, which is free-form JSON from the
// canvas (and from imported files), so every read is defensive.

export type NodeData = Record<string, unknown>;
/** One entry of a node's "fields" list (form inputs, structured outputs). */
export type RawField = Record<string, unknown>;

export function nodeData(node: { data?: unknown } | null | undefined): NodeData {
  const data = node?.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as NodeData) : {};
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** data.fields as a list of objects (non-objects dropped). */
export function dataFields(data: unknown, key: 'fields' | 'variables' = 'fields'): RawField[] {
  const list = asRecord(data)[key];
  return Array.isArray(list) ? list.filter((item): item is RawField => Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : [];
}

/** A string setting, or the fallback when missing/empty. */
export function dataText(data: unknown, key: string, fallback = ''): string {
  const value = asRecord(data)[key];
  return value === undefined || value === null || value === '' ? fallback : String(value);
}

/** A number setting that may also live under data.params (older exports). */
export function dataNumber(data: unknown, key: string, fallback: number): number {
  const record = asRecord(data);
  const value = record[key] ?? asRecord(record.params)[key];
  const number = Number(value ?? fallback);
  return Number.isFinite(number) ? number : fallback;
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
