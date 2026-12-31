// The fields an "AI structured output" or "Extract from file" step returns.
// Kept free of server code: the canvas uses it too.
import type { StructuredOutputField } from './types';
import { dataFields } from '../node-data';
import { cut } from '@/lib/text';

const FIELD_TYPES: StructuredOutputField['type'][] = ['text', 'number', 'boolean', 'list'];
const RESERVED_OUTPUT_NAMES = new Set(['output', 'result', 'Response', 'Result', 'Text', 'inputs']);

export function structuredFieldsFromNode(data: unknown): StructuredOutputField[] {
  const raw = dataFields(data);
  const seen = new Set<string>();
  const fields: StructuredOutputField[] = [];
  for (const field of raw) {
    const name = String(field.name ?? '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(name) || seen.has(name) || RESERVED_OUTPUT_NAMES.has(name)) continue;
    seen.add(name);
    const type = FIELD_TYPES.find((option) => option === field.type) ?? 'text';
    const description = typeof field.description === 'string' ? cut(field.description.trim(), 300) : '';
    fields.push(description ? { name, type, description } : { name, type });
  }
  return fields.slice(0, 20);
}
