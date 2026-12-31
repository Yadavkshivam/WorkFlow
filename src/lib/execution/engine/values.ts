// Turning node outputs into values: previews, {{reference}} templates, form inputs.
import type { Node } from '@xyflow/react';
import { canonicalNodeType } from './graph';
import type { RuntimeOutput, VariableScope } from './types';
import { asRecord, dataFields } from '../node-data';
import { cut } from '@/lib/text';

export function asOutput(value: unknown): RuntimeOutput {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as RuntimeOutput;
  }

  return {
    output: value,
    Response: value,
    result: value,
  };
}

// Full per-node outputs as stored on WorkflowRun.outputs.
export function serializeOutputs(outputs: Map<string, RuntimeOutput>) {
  return Object.fromEntries(
    [...outputs.entries()].map(([id, output]) => [
      id,
      output.output ?? output.Response ?? output.result ?? null,
    ])
  );
}

export function preview(value: unknown) {
  if (typeof value === 'string') {
    return value.startsWith('data:image/') ? '[Image Output]' : cut(value, 240);
  }

  try {
    return cut(JSON.stringify(value), 240);
  } catch {
    return String(value);
  }
}

export function fieldsFromRequestNode(data: unknown) {
  const fields = Array.isArray(asRecord(data).fields) ? dataFields(data) : dataFields(data, 'variables');

  return fields.reduce<RuntimeOutput>((acc, field) => {
    const value = field.value ?? '';
    if (field.id) acc[String(field.id)] = value;
    if (field.name) acc[String(field.name)] = value;
    return acc;
  }, {});
}

// Looks a {{reference}} up: an exact key first ("text_field", "System Prompt"),
// then a dotted path into objects ("inputs.resume", "Result.score").
export function resolveReference(values: Record<string, unknown>, reference: string): unknown {
  const key = reference.trim();
  if (Object.prototype.hasOwnProperty.call(values, key)) return values[key];

  let current: unknown = values;
  for (const part of key.split('.')) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part.trim()];
  }
  return current;
}

// `encode` (optional) transforms each substituted value, given its offset in
// the template: used to keep caller data from changing a URL or headers.
export function interpolate(template: string, values: Record<string, unknown>, encode?: (text: string, offset: number) => string) {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, key: string, offset: number) => {
    const value = resolveReference(values, key);
    const text =
      Array.isArray(value) && value.every((item) => typeof item === 'string')
        ? value.join('\n')
        : typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value);
    return encode ? encode(text, offset) : text;
  });
}

// Form, API and MCP callers supply these values, so they must not change the
// request's shape: a value in a header stays on one line, and a value in the
// URL is URL-encoded. Only a reference at the very start is left as it is, so
// "{{base_url}}/users/{{id}}" still works with a whole URL in base_url.
const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ');

export function interpolateUrl(template: string, values: Record<string, unknown>) {
  return interpolate(template, values, (text, offset) => (offset === 0 ? oneLine(text) : encodeURIComponent(text)));
}

// Header lines: line breaks in a value would start a new header, so they become spaces.
export function interpolateHeaderLines(template: string, values: Record<string, unknown>) {
  return interpolate(template, values, oneLine);
}

// For JSON templates (HTTP bodies): a reference inside a JSON string is
// escaped; a bare reference becomes a JSON value ({"tags": {{inputs.tags}}}).
export function interpolateJson(template: string, values: Record<string, unknown>) {
  let result = '';
  let inString = false;
  let last = 0;
  const pattern = /\{\{\s*([^}]+?)\s*\}\}/g;
  const scan = (text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === '\\') i += 1;
      else if (text[i] === '"') inString = !inString;
    }
  };
  for (let match = pattern.exec(template); match; match = pattern.exec(template)) {
    const literal = template.slice(last, match.index);
    scan(literal);
    result += literal;
    const value = resolveReference(values, match[1]);
    if (inString) {
      const text = typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value);
      result += JSON.stringify(text).slice(1, -1);
    } else {
      result += JSON.stringify(value ?? null);
    }
    last = match.index + match[0].length;
  }
  return result + template.slice(last);
}


export function buildVariableScope(nodes: Node[]): VariableScope {
  const inputs: Record<string, unknown> = {};
  for (const node of nodes) {
    if (canonicalNodeType(node.type) !== 'requestInputs') continue;
    for (const field of dataFields(node.data)) {
      if (field.name) inputs[String(field.name)] = field.value ?? '';
    }
  }
  return { inputs };
}

export function templateValuesFor(valuesBySourceHandle: Record<string, unknown>, inputs: Record<string, unknown>, scope?: VariableScope) {
  return { ...valuesBySourceHandle, ...inputs, inputs: scope?.inputs ?? {} };
}

export function contextValue(item: unknown) {
  if (typeof item === 'string') return /^data:[a-z]+\/[\w.+-]+;base64,/.test(item) ? null : item;
  if (item == null) return null;
  return typeof item === 'object' ? JSON.stringify(item) : String(item);
}

// The value on a step's main input (single-item lists are unwrapped).
export function firstInput(inputs: Record<string, unknown>) {
  const value = inputs.Input ?? inputs.result ?? inputs.Response ?? inputs.output ?? Object.values(inputs)[0];
  return Array.isArray(value) && value.length === 1 ? value[0] : value;
}
