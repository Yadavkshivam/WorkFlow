import { z } from 'zod';
import type { Edge, Node } from '@xyflow/react';
import { INPUT_FIELD_TYPES, cleanOptions, storedFieldType, canonicalFieldType, type InputFieldType } from './fields';
import { dataFields, nodeData, type RawField } from '@/lib/execution/node-data';
import { MAX_CALCULATIONS, MAX_FORMULA_LENGTH, calculationsFromData, tidyCalculations } from '@/lib/calculate';
import { cut } from '@/lib/text';

// The canvas AI assistant writes a compact "workflow spec" instead of raw
// React Flow JSON. The spec is easy for a model to get right; specToGraph
// turns it into nodes and edges (fixing handles and laying it out), and
// graphToSpec turns the current canvas back into a spec for edits.

export const ASSISTANT_STEP_TYPES = [
  'aiStructuredNode',
  'extractNode',
  'templateNode',
  'groqNode',
  'calculateNode',
  'conditionNode',
  'httpNode',
  'humanReviewNode',
  'saveRecordNode',
] as const;
export type AssistantStepType = (typeof ASSISTANT_STEP_TYPES)[number];

const CONDITION_OPERATORS = ['equals', 'not_equals', 'contains', 'not_contains', 'greater_than', 'less_than', 'is_empty', 'is_not_empty', 'is_true'] as const;
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

// No length limits in the schema: structured outputs ignore them. specToGraph clamps.
// No nullable fields (no unions) and no length limits: unused text fields are
// "" and specToGraph clamps lengths, which keeps the schema simple for
// structured outputs.
export const workflowSpecSchema = z.object({
  name: z.string().describe('Short name for the workflow, e.g. "Invoice Checker"'),
  summary: z.string().describe('Two or three sentences for the user: what the workflow does and what you changed'),
  inputs: z.array(
    z.object({
      name: z.string().describe('Variable name: letters, numbers and _ only, e.g. job_description'),
      label: z.string(),
      type: z.enum(INPUT_FIELD_TYPES),
      required: z.boolean(),
      options: z.array(z.string()).describe('Choices for a dropdown; empty for other types'),
      helpText: z.string(),
    })
  ),
  steps: z.array(
    z.object({
      id: z.string().describe('Short unique id, e.g. "score"; keep ids of existing steps unchanged'),
      type: z.enum(ASSISTANT_STEP_TYPES),
      label: z.string().describe('Short name shown on the canvas'),
      instruction: z.string().describe('aiStructuredNode / extractNode: what to do'),
      outputFields: z
        .array(z.object({ name: z.string(), type: z.enum(['text', 'number', 'boolean', 'list']), description: z.string() }))
        .describe('aiStructuredNode / extractNode: the fields to return; empty for other types'),
      template: z.string().describe('templateNode: text with {{references}}'),
      prompt: z.string().describe('groqNode: the prompt'),
      systemPrompt: z.string().describe('groqNode: system prompt'),
      calculations: z
        .array(z.object({ name: z.string(), formula: z.string(), description: z.string() }))
        .describe('calculateNode: formulas in order; empty for other types'),
      conditionLeft: z.string().describe('conditionNode: value to test, e.g. {{Input.urgency}}'),
      conditionOperator: z.enum(CONDITION_OPERATORS).describe('conditionNode only; use "equals" for other types'),
      conditionRight: z.string(),
      httpMethod: z.enum(HTTP_METHODS).describe('httpNode only; use "GET" for other types'),
      httpUrl: z.string(),
      httpHeaders: z.string().describe('"Name: value" lines'),
      httpBody: z.string().describe('JSON body with {{references}}'),
      reviewTitle: z.string(),
      reviewInstructions: z.string(),
      collection: z.string().describe('saveRecordNode: collection name'),
    })
  ),
  connections: z.array(
    z.object({
      from: z.string().describe('"inputs" for the form, or a step id'),
      fromHandle: z
        .string()
        .describe('From "inputs": the input name. Condition: True or False. Human review: Approved or Rejected. AI structured / extract / calculate: Result or a field name. Template: Text. Others: their output'),
      to: z.string().describe('A step id, or "result" for the final Response'),
    })
  ),
});

export type WorkflowSpec = z.infer<typeof workflowSpecSchema>;
type SpecStep = WorkflowSpec['steps'][number];

export const DEFAULT_INPUTS_ID = 'request-inputs';
export const DEFAULT_RESPONSE_ID = 'response';

const EDGE_STYLE = { animated: true, style: { stroke: 'purple', strokeWidth: 2 } };
const SOURCE_HANDLE: Partial<Record<AssistantStepType, string>> = {
  templateNode: 'Text',
  groqNode: 'Response',
  httpNode: 'Response',
  saveRecordNode: 'Record',
};
const TARGET_HANDLE: Record<AssistantStepType, string> = {
  aiStructuredNode: 'Input',
  extractNode: 'File',
  templateNode: 'Input',
  groqNode: 'Prompt',
  calculateNode: 'Input',
  conditionNode: 'Input',
  httpNode: 'Input',
  humanReviewNode: 'Input',
  saveRecordNode: 'Input',
};

const clamp = (value: string | null | undefined, max: number) => cut((value ?? '').trim(), max);
const varName = (value: string) => value.trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1').slice(0, 60);
const stepId = (value: string) => value.trim().replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 60);

function stepData(step: SpecStep, previous?: Record<string, unknown>): Record<string, unknown> {
  const outputFields = (step.outputFields ?? [])
    .map((field, index) => ({
      id: `f${index + 1}`,
      name: varName(field.name),
      type: field.type,
      description: clamp(field.description, 300),
    }))
    .filter((field) => field.name)
    .slice(0, 20);
  const base = { ...(previous ?? {}), label: clamp(step.label, 60) || undefined };
  switch (step.type) {
    case 'aiStructuredNode':
    case 'extractNode':
      return { ...base, instruction: clamp(step.instruction, 4_000), fields: outputFields.length ? outputFields : [{ id: 'f1', name: 'answer', type: 'text', description: '' }] };
    case 'templateNode':
      return { ...base, template: clamp(step.template, 8_000) };
    case 'groqNode':
      return { ...base, prompt: clamp(step.prompt, 4_000), systemPrompt: clamp(step.systemPrompt, 4_000) };
    case 'calculateNode':
      return {
        ...base,
        calculations: tidyCalculations(step.calculations ?? [], varName)
          .filter((item) => item.name || item.formula.trim())
          .slice(0, MAX_CALCULATIONS + 1)
          // One character over the limit keeps a too long formula an error instead of cutting it short.
          .map((item, index) => ({ id: `c${index + 1}`, name: item.name, formula: clamp(item.formula, MAX_FORMULA_LENGTH + 1), description: clamp(item.description, 300) })),
      };
    case 'conditionNode':
      return { ...base, left: clamp(step.conditionLeft, 500), operator: step.conditionOperator ?? 'equals', right: clamp(step.conditionRight, 500) };
    case 'httpNode':
      return { ...base, method: step.httpMethod ?? 'GET', url: clamp(step.httpUrl, 2_000), headers: clamp(step.httpHeaders, 4_000), body: clamp(step.httpBody, 8_000) };
    case 'humanReviewNode':
      return { ...base, title: clamp(step.reviewTitle, 200) || 'Review this step', instructions: clamp(step.reviewInstructions, 2_000) };
    case 'saveRecordNode':
      return { ...base, collection: varName(step.collection ?? '') || 'records' };
  }
}

function normalizeSourceHandle(step: SpecStep | undefined, handle: string, inputNames: Set<string>, fromInputs: boolean): string | null {
  const raw = handle.trim();
  if (fromInputs) {
    const name = varName(raw);
    return inputNames.has(name) ? name : null;
  }
  if (!step) return null;
  const lower = raw.toLowerCase();
  switch (step.type) {
    case 'conditionNode':
      return ['true', 'yes', 'match'].includes(lower) ? 'True' : ['false', 'no', 'else'].includes(lower) ? 'False' : null;
    case 'humanReviewNode':
      // Negative wording must never fall through to the Approved branch.
      return /^(reject|den(y|ied)|declin|refus|no$|false$)/.test(lower) ? 'Rejected' : 'Approved';
    case 'aiStructuredNode':
    case 'extractNode': {
      const field = (step.outputFields ?? []).find((item) => varName(item.name) === varName(raw));
      return field ? varName(field.name) : 'Result';
    }
    case 'calculateNode': {
      const calculations = step.calculations ?? [];
      const index = calculations.findIndex((item) => varName(item.name) === varName(raw));
      return index < 0 ? 'Result' : tidyCalculations(calculations, varName)[index].name;
    }
    default:
      return SOURCE_HANDLE[step.type] ?? 'output';
  }
}

export type BuiltGraph = { nodes: Node[]; edges: Edge[]; warnings: string[]; name: string; summary: string };

// Spec → canvas. Keeps positions (and unknown data) of nodes that already
// existed so edits don't scramble a layout the user arranged by hand.
export function specToGraph(spec: WorkflowSpec, previousNodes: Node[] = [], previousEdges: Edge[] = []): BuiltGraph {
  const warnings: string[] = [];
  const previousById = new Map(previousNodes.map((node) => [node.id, node]));
  // Reuse the ids the canvas already has for its form and result nodes.
  const INPUTS_ID = previousNodes.find((node) => node.type === 'requestInputs')?.id ?? DEFAULT_INPUTS_ID;
  const RESPONSE_ID = previousNodes.find((node) => node.type === 'responseNode')?.id ?? DEFAULT_RESPONSE_ID;
  const previousFields = new Map<string, RawField>(dataFields(previousById.get(INPUTS_ID)?.data).map((field) => [String(field.name), field]));

  // Inputs
  const seenInputs = new Set<string>();
  const fields = spec.inputs
    .map((input) => {
      const name = varName(input.name);
      if (!name || seenInputs.has(name)) return null;
      seenInputs.add(name);
      const type: InputFieldType = canonicalFieldType(input.type);
      const old = previousFields.get(name);
      // Start from the existing field so settings the spec does not carry
      // (placeholder, ...) survive an edit.
      const field: Record<string, unknown> = {
        ...(old ?? {}),
        id: old?.id ?? name,
        name,
        label: clamp(input.label, 100) || name,
        type: storedFieldType(type),
        required: Boolean(input.required),
        value: old && canonicalFieldType(old.type) === type ? old.value ?? '' : type === 'checkbox' ? false : '',
      };
      const helpText = clamp(input.helpText, 300);
      if (helpText) field.helpText = helpText;
      else delete field.helpText;
      if (type === 'dropdown') {
        field.options = cleanOptions(input.options);
        if ((field.options as string[]).length === 0) field.options = ['Option 1', 'Option 2'];
      } else {
        delete field.options;
      }
      return field;
    })
    .filter((field): field is Record<string, unknown> => field !== null)
    .slice(0, 30);
  const inputNames = new Set(fields.map((field) => String(field.name)));

  // Steps
  const steps = new Map<string, SpecStep>();
  for (const step of spec.steps.slice(0, 40)) {
    let id = stepId(step.id) || `step-${steps.size + 1}`;
    if ([INPUTS_ID, RESPONSE_ID, DEFAULT_INPUTS_ID, DEFAULT_RESPONSE_ID, 'inputs', 'result'].includes(id)) id = `${id}-step`;
    while (steps.has(id)) id = `${id}-2`;
    steps.set(id, { ...step, id });
  }
  const idFor = (raw: string) => {
    const cleaned = stepId(raw);
    if (steps.has(cleaned)) return cleaned;
    return [...steps.values()].find((step) => stepId(step.id) === cleaned || step.label.trim().toLowerCase() === raw.trim().toLowerCase())?.id ?? null;
  };

  // The spec does not carry target handles, so an existing connection keeps
  // the handle it used (e.g. Groq's System Prompt) instead of the default.
  const previousTargetHandles = new Map<string, string[]>();
  for (const edge of previousEdges) {
    if (!edge.targetHandle) continue;
    const key = `${edge.source}:${edge.sourceHandle ?? ''}->${edge.target}`;
    previousTargetHandles.set(key, [...(previousTargetHandles.get(key) ?? []), edge.targetHandle]);
  }

  // Connections
  const edges: Edge[] = [];
  const edgeKeys = new Set<string>();
  for (const connection of spec.connections.slice(0, 120)) {
    const fromInputs = ['inputs', 'form', DEFAULT_INPUTS_ID, INPUTS_ID.toLowerCase()].includes(connection.from.trim().toLowerCase());
    const source = fromInputs ? INPUTS_ID : idFor(connection.from);
    const toResult = ['result', 'response', 'output', DEFAULT_RESPONSE_ID, RESPONSE_ID.toLowerCase()].includes(connection.to.trim().toLowerCase());
    const target = toResult ? RESPONSE_ID : idFor(connection.to);
    if (!source || !target || source === target) {
      warnings.push(`Skipped a connection from "${connection.from}" to "${connection.to}": that step does not exist.`);
      continue;
    }
    const sourceStep = fromInputs ? undefined : steps.get(source);
    const sourceHandle = normalizeSourceHandle(sourceStep, connection.fromHandle, inputNames, fromInputs);
    if (!sourceHandle) {
      warnings.push(`Skipped a connection from "${connection.from}": it has no output called "${connection.fromHandle}".`);
      continue;
    }
    let targetHandle = toResult ? 'result' : TARGET_HANDLE[steps.get(target)!.type];
    // An image from the form goes to Groq's vision handle.
    if (steps.get(target)?.type === 'groqNode' && fromInputs) {
      const field = fields.find((item) => item.name === sourceHandle);
      if (field && canonicalFieldType(field.type) === 'image') targetHandle = 'Image (Vision)';
    }
    if (!toResult && previousById.get(target)?.type === steps.get(target)!.type) {
      const kept = previousTargetHandles.get(`${source}:${sourceHandle}->${target}`);
      if (kept?.length) targetHandle = kept.shift()!;
    }
    const key = `${source}:${sourceHandle}->${target}:${targetHandle}`;
    if (edgeKeys.has(key)) continue;
    edgeKeys.add(key);
    edges.push({ id: `e-${source}-${sourceHandle}-${target}`.replace(/[^A-Za-z0-9_-]/g, '_'), source, sourceHandle, target, targetHandle, ...EDGE_STYLE });
  }

  // Layout: column = longest path from the form; keep earlier positions.
  const depth = new Map<string, number>([[INPUTS_ID, 0]]);
  const allIds = [INPUTS_ID, ...steps.keys(), RESPONSE_ID];
  for (let pass = 0; pass < allIds.length; pass += 1) {
    let changed = false;
    for (const edge of edges) {
      const next = (depth.get(edge.source) ?? 0) + 1;
      if (edge.target !== RESPONSE_ID && next > (depth.get(edge.target) ?? 0) && next < allIds.length) {
        depth.set(edge.target, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const id of steps.keys()) if (!depth.has(id)) depth.set(id, 1);
  const lastColumn = Math.max(1, ...[...steps.keys()].map((id) => depth.get(id) ?? 1)) + 1;
  depth.set(RESPONSE_ID, lastColumn);
  const columns = new Map<number, string[]>();
  for (const id of allIds) columns.set(depth.get(id)!, [...(columns.get(depth.get(id)!) ?? []), id]);
  const position = (id: string) => {
    const old = previousById.get(id)?.position;
    if (old) return old;
    const column = depth.get(id)!;
    const members = columns.get(column)!;
    const index = members.indexOf(id);
    return { x: 80 + column * 420, y: 260 + (index - (members.length - 1) / 2) * 300 };
  };

  const nodes: Node[] = [
    {
      ...(previousById.get(INPUTS_ID) ?? {}),
      id: INPUTS_ID,
      type: 'requestInputs',
      position: position(INPUTS_ID),
      deletable: false,
      data: { ...((previousById.get(INPUTS_ID)?.data as object) ?? {}), fields },
    },
    ...[...steps.values()].map((step) => {
      const previous = previousById.get(step.id);
      const sameType = previous?.type === step.type;
      return {
        id: step.id,
        type: step.type,
        position: position(step.id),
        data: stepData(step, sameType ? (previous!.data as Record<string, unknown>) : undefined),
      } as Node;
    }),
    {
      ...(previousById.get(RESPONSE_ID) ?? {}),
      id: RESPONSE_ID,
      type: 'responseNode',
      position: position(RESPONSE_ID),
      deletable: false,
      data: { ...((previousById.get(RESPONSE_ID)?.data as object) ?? {}) },
    },
  ];

  // A new step can land where the Response already is: move the Response past it.
  const added = nodes.filter((node) => steps.has(node.id) && !previousById.has(node.id));
  const response = nodes[nodes.length - 1];
  if (added.some((node) => node.position.x > response.position.x - 380)) {
    response.position = { ...response.position, x: Math.max(...nodes.slice(0, -1).map((node) => node.position.x)) + 420 };
  }

  // Steps the spec cannot describe (e.g. Crop Image) are kept with their connections.
  const kept = previousNodes.filter(
    (node) => node.type !== 'requestInputs' && node.type !== 'responseNode' && !(ASSISTANT_STEP_TYPES as readonly string[]).includes(String(node.type)) && !steps.has(node.id)
  );
  if (kept.length) {
    nodes.push(...kept);
    const ids = new Set(nodes.map((node) => node.id));
    edges.push(...previousEdges.filter((edge) => (kept.some((node) => node.id === edge.source || node.id === edge.target)) && ids.has(edge.source) && ids.has(edge.target)));
  }

  if (!edges.some((edge) => edge.target === RESPONSE_ID)) warnings.push('Nothing is connected to the Response yet, so runs will have no result.');
  return { nodes, edges, warnings, name: clamp(spec.name, 60) || 'Untitled Workflow', summary: clamp(spec.summary, 1_000) };
}

// Canvas → spec, so the assistant can change the current workflow.
export function graphToSpec(nodes: Node[], edges: Edge[], name = ''): WorkflowSpec {
  const inputNode = nodes.find((node) => node.type === 'requestInputs');
  const inputs = dataFields(inputNode?.data).map((field) => ({
    name: String(field.name ?? ''),
    label: String(field.label ?? field.name ?? ''),
    type: canonicalFieldType(typeof field.type === 'string' ? field.type : undefined),
    required: field.required === true,
    options: Array.isArray(field.options) ? field.options.map(String) : [],
    helpText: field.helpText ? String(field.helpText) : '',
  }));
  const steps = nodes
    .filter((node) => (ASSISTANT_STEP_TYPES as readonly string[]).includes(String(node.type)))
    .map((node) => {
      const data = nodeData(node);
      const text = (value: unknown) => (typeof value === 'string' ? value : '');
      return {
        id: node.id,
        type: node.type as AssistantStepType,
        label: String(data.label ?? node.type),
        instruction: text(data.instruction),
        outputFields: Array.isArray(data.fields) && (node.type === 'aiStructuredNode' || node.type === 'extractNode')
          ? dataFields(data).map((field) => ({ name: String(field.name ?? ''), type: String(field.type ?? 'text'), description: String(field.description ?? '') }))
          : [],
        template: text(data.template),
        prompt: text(data.prompt),
        systemPrompt: text(data.systemPrompt),
        calculations: node.type === 'calculateNode' ? calculationsFromData(data).map((item) => ({ ...item, description: item.description ?? '' })) : [],
        conditionLeft: text(data.left),
        conditionOperator: node.type === 'conditionNode' ? (data.operator ?? 'equals') : 'equals',
        conditionRight: text(data.right),
        httpMethod: node.type === 'httpNode' ? (data.method ?? 'GET') : 'GET',
        httpUrl: text(data.url),
        httpHeaders: text(data.headers),
        httpBody: text(data.body),
        reviewTitle: text(data.title),
        reviewInstructions: text(data.instructions),
        collection: text(data.collection),
      } as SpecStep;
    });
  const stepIds = new Set(steps.map((step) => step.id));
  const connections = edges
    .filter((edge) => (edge.source === inputNode?.id || stepIds.has(edge.source)) && (nodes.find((node) => node.id === edge.target)?.type === 'responseNode' || stepIds.has(edge.target)))
    .map((edge) => ({
      from: edge.source === inputNode?.id ? 'inputs' : edge.source,
      fromHandle: String(edge.sourceHandle ?? 'output'),
      to: stepIds.has(edge.target) ? edge.target : 'result',
    }));
  return { name, summary: '', inputs, steps, connections };
}

// True when the canvas has nothing beyond the empty Request Inputs and Response.
export function isEmptyCanvas(nodes: Node[]) {
  const extra = nodes.filter((node) => node.type !== 'requestInputs' && node.type !== 'responseNode');
  const fields = dataFields(nodes.find((node) => node.type === 'requestInputs')?.data);
  return extra.length === 0 && fields.length === 0;
}

export type { InputFieldType };
