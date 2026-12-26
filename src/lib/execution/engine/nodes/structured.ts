// AI structured output and extract-from-file: fill builder-defined fields.
import type { Edge, Node } from '@xyflow/react';
import { registerNodeExecutor } from '../registry';
import { flattenInputValues, getIncomingInputs } from '../graph';
import { contextValue, interpolate, templateValuesFor } from '../values';
import type { RuntimeContext, RuntimeOutput, StructuredOutputField, VariableScope } from '../types';
import { dataFields, dataText } from '../../node-data';
import type { StructuredAI } from '@/integrations/ai/structured-ai';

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
    const description = typeof field.description === 'string' ? field.description.trim().slice(0, 300) : '';
    fields.push(description ? { name, type, description } : { name, type });
  }
  return fields.slice(0, 20);
}

export function buildStructuredRequest(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>, scope?: VariableScope) {
  const { inputs, valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  const fields = structuredFieldsFromNode(node.data);
  if (fields.length === 0) {
    throw new Error('AI structured output node needs at least one output field (letters, numbers and _ only).');
  }
  const instruction = interpolate(
    dataText(node.data, 'instruction', 'Fill in the fields from the data.'),
    templateValuesFor(valuesBySourceHandle, inputs, scope)
  );
  const context = Object.entries(inputs)
    .flatMap(([key, value]) =>
      flattenInputValues(value)
        .map(contextValue)
        .filter((item): item is string => item !== null)
        .map((item) => `${key}: ${item}`)
    )
    .join('\n')
    .slice(0, 150_000);
  return { instruction, context, fields };
}

// Every AI step counts against the workspace's monthly AI quota, like invoice
// extraction and lead scoring: checked before the call, counted (with tokens)
// after it. Runs without a workspace (unit tests, local previews) are not metered.
async function generateMetered(request: Parameters<StructuredAI['generate']>[0], runtime?: RuntimeContext) {
  const { getStructuredAI } = await import('@/integrations/ai/structured-ai');
  const workspaceId = runtime?.workspaceId;
  if (!workspaceId) return (await getStructuredAI().generate(request)).values;
  const [{ assertWithinQuota }, { incrementUsage }] = await Promise.all([import('@/modules/billing/quota'), import('@/lib/usage')]);
  await assertWithinQuota(workspaceId, 'aiCalls');
  const { values, tokens } = await getStructuredAI().generate(request);
  await incrementUsage(workspaceId, { aiCalls: 1, tokens });
  return values;
}

// AI structured output: returns an object with the builder's fields. The whole
// object is on the "Result" handle and each field on a handle of its own name.
registerNodeExecutor('aiStructuredNode', async ({ node, edges, outputs, scope, runtime }) => {
  const request = buildStructuredRequest(node, edges, outputs, scope);
  const result = await generateMetered(request, runtime);
  return { ...result, output: result, Result: result, result, Response: result };
});

function attachmentsFrom(value: unknown) {
  return flattenInputValues(value)
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.match(/^data:(application\/pdf|image\/(?:png|jpeg|webp|gif));base64,(.+)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => ({ mediaType: match[1], data: match[2] }));
}

// Extract from file: reads a PDF, image or text and fills the builder's fields.
export function buildExtractRequest(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>, scope?: VariableScope) {
  const request = buildStructuredRequest(node, edges, outputs, scope);
  const { inputs } = getIncomingInputs(node, edges, outputs);
  const attachments = Object.values(inputs).flatMap(attachmentsFrom).slice(0, 5);
  if (attachments.length === 0 && !request.context.trim()) {
    throw new Error('Extract from file needs a file: connect a file or image input to it.');
  }
  return {
    ...request,
    instruction: dataText(node.data, 'instruction')
      ? request.instruction
      : 'Extract these fields from the attached document. Leave a text field empty and a number 0 when the value is not in the document.',
    attachments,
  };
}

registerNodeExecutor('extractNode', async ({ node, edges, outputs, scope, runtime }) => {
  const request = buildExtractRequest(node, edges, outputs, scope);
  const result = await generateMetered(request, runtime);
  return { ...result, output: result, Result: result, result, Response: result };
});
