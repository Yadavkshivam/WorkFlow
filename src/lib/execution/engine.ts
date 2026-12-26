import { Edge, Node } from '@xyflow/react';
import sharp from 'sharp';
import { executeGroq } from './groq';

export type RuntimeOutput = Record<string, unknown>;

export type NodeLog = {
  id: string;
  name: string;
  type: string;
  status: 'success' | 'failed' | 'running' | 'skipped' | 'waiting';
  duration?: number;
  output?: string;
  error?: string;
};

type ExecuteWorkflowOptions = {
  targetNodeIds?: string[];
};

const NODE_TYPE_ALIASES: Record<string, string> = {
  'request-inputs': 'requestInputs',
  requestInputs: 'requestInputs',
  gemini: 'groqNode',
  geminiNode: 'groqNode',
  groq: 'groqNode',
  groqNode: 'groqNode',
  'crop-image': 'cropImageNode',
  cropImageNode: 'cropImageNode',
  response: 'responseNode',
  responseNode: 'responseNode',
  template: 'templateNode',
  templateNode: 'templateNode',
  aiStructured: 'aiStructuredNode',
  aiStructuredNode: 'aiStructuredNode',
  condition: 'conditionNode',
  conditionNode: 'conditionNode',
  http: 'httpNode',
  httpNode: 'httpNode',
  extract: 'extractNode',
  extractNode: 'extractNode',
  humanReview: 'humanReviewNode',
  humanReviewNode: 'humanReviewNode',
  saveRecord: 'saveRecordNode',
  saveRecordNode: 'saveRecordNode',
};

const HANDLE_ALIASES: Record<string, string> = {
  prompt: 'Prompt',
  output: 'Response',
  image: 'Input Image',
  result: 'result',
  res_1: 'result',
};

export function canonicalNodeType(type?: string) {
  return NODE_TYPE_ALIASES[type ?? ''] ?? type ?? 'unknown';
}

export function canonicalHandle(handle?: string | null) {
  if (!handle) return 'output';
  return HANDLE_ALIASES[handle] ?? handle;
}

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
    return value.startsWith('data:image/') ? '[Image Output]' : value.slice(0, 240);
  }

  try {
    return JSON.stringify(value).slice(0, 240);
  } catch {
    return String(value);
  }
}

function appendInput(inputs: Record<string, unknown>, key: string, value: unknown) {
  const existing = inputs[key];

  if (existing === undefined) {
    inputs[key] = value;
    return;
  }

  inputs[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
}

function flattenInputValues(value: unknown): unknown[] {
  return Array.isArray(value) ? value.flatMap(flattenInputValues) : [value];
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function fieldsFromRequestNode(data: any) {
  const fields = Array.isArray(data?.fields)
    ? data.fields
    : Array.isArray(data?.variables)
      ? data.variables
      : [];

  return fields.reduce((acc: RuntimeOutput, field: any) => {
    const value = field?.value ?? '';
    if (field?.id) acc[field.id] = value;
    if (field?.name) acc[field.name] = value;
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

// format (optional) adjusts each filled-in value, e.g. to escape it for a URL.
export function interpolate(
  template: string,
  values: Record<string, unknown>,
  format?: (text: string, offset: number, template: string) => string
) {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, key: string, offset: number) => {
    const value = resolveReference(values, key);
    const text = Array.isArray(value) && value.every((item) => typeof item === 'string')
      ? value.join('\n')
      : typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value);
    return format ? format(text, offset, template) : text;
  });
}

// URLs: a value in the path or query is percent-encoded, so it cannot add
// query parameters or change the path. A value before that (the scheme and
// host, or a whole URL from an earlier step) is used as it is.
export function interpolateUrl(template: string, values: Record<string, unknown>) {
  return interpolate(template, values, (text, offset, source) =>
    /^\s*[a-z][a-z0-9+.-]*:\/\/[^/?#]+[/?#]/i.test(source.slice(0, offset)) ? encodeURIComponent(text) : text
  );
}

// Header lines: line breaks in a value would start a new header, so they become spaces.
export function interpolateHeaderLines(template: string, values: Record<string, unknown>) {
  return interpolate(template, values, (text) => text.replace(/[\r\n]+/g, ' '));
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

// Values every node can reference without an edge, e.g. {{inputs.resume}}.
export type VariableScope = { inputs: Record<string, unknown> };

export function buildVariableScope(nodes: Node[]): VariableScope {
  const inputs: Record<string, unknown> = {};
  for (const node of nodes) {
    if (canonicalNodeType(node.type) !== 'requestInputs') continue;
    const fields = Array.isArray((node.data as any)?.fields) ? (node.data as any).fields : [];
    for (const field of fields) {
      if (field?.name) inputs[String(field.name)] = field.value ?? '';
    }
  }
  return { inputs };
}

function templateValuesFor(valuesBySourceHandle: Record<string, unknown>, inputs: Record<string, unknown>, scope?: VariableScope) {
  return { ...valuesBySourceHandle, ...inputs, inputs: scope?.inputs ?? {} };
}

function contextValue(item: unknown) {
  if (typeof item === 'string') return /^data:[a-z]+\/[\w.+-]+;base64,/.test(item) ? null : item;
  if (item == null) return null;
  return typeof item === 'object' ? JSON.stringify(item) : String(item);
}

export function getIncomingInputs(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>) {
  const incomingEdges = edges.filter((edge) => edge.target === node.id);
  const inputs: Record<string, unknown> = {};
  const valuesBySourceHandle: Record<string, unknown> = {};

  for (const edge of incomingEdges) {
    const sourceOutput = outputs.get(edge.source);
    if (!sourceOutput) continue;
    // A branching step (condition, human review) only feeds the branch it took.
    if (!isEdgeActive(edge, sourceOutput)) continue;

    const sourceHandle = canonicalHandle(edge.sourceHandle);
    const targetHandle = canonicalHandle(edge.targetHandle);
    const value =
      sourceOutput[sourceHandle] ??
      sourceOutput.output ??
      sourceOutput.Response ??
      sourceOutput.result;

    appendInput(inputs, targetHandle, value);
    valuesBySourceHandle[sourceHandle] = value;
  }

  return { inputs, valuesBySourceHandle };
}

// Steps that choose a branch put the handle they took in __branch.
export function isEdgeActive(edge: Edge, sourceOutput: RuntimeOutput | undefined) {
  if (!sourceOutput) return false;
  const branch = sourceOutput.__branch;
  return typeof branch !== 'string' || canonicalHandle(edge.sourceHandle) === branch;
}

export function createGraph(edges: Edge[]) {
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();

  for (const edge of edges) {
    parents.set(edge.target, [...(parents.get(edge.target) ?? []), edge.source]);
    children.set(edge.source, [...(children.get(edge.source) ?? []), edge.target]);
  }

  return { parents, children };
}

export function collectExecutionSet(nodes: Node[], edges: Edge[], targetNodeIds?: string[]) {
  if (!targetNodeIds || targetNodeIds.length === 0) {
    return new Set(nodes.map((node) => node.id));
  }

  const nodeIds = new Set(nodes.map((node) => node.id));
  return new Set(targetNodeIds.filter((id) => nodeIds.has(id)));
}

async function executeCropImage(node: Node, inputImage: unknown) {
  if (!inputImage || typeof inputImage !== 'string' || !inputImage.startsWith('data:image/')) {
    throw new Error("Crop Image node requires a valid Base64 image connected to the 'Input Image' handle.");
  }


  const detectedMime = inputImage.split(';')[0].split(':')[1] || '';
  if (detectedMime === 'image/heic' || detectedMime === 'image/heif') {
    throw new Error('HEIC/HEIF images are not supported by the crop engine. Convert to JPEG or PNG first.');
  }

  const rawBuffer = Buffer.from(inputImage.split(',')[1] ?? '', 'base64');
  let normalised: Buffer;

  try {
    normalised = await sharp(rawBuffer).jpeg({ quality: 92 }).toBuffer();
  } catch (error: any) {
    throw new Error(`Cannot read the uploaded image. Make sure it is a JPEG or PNG file. (${error.message})`);
  }

  const image = sharp(normalised);
  const metadata = await image.metadata();
  const fullWidth = metadata.width || 1;
  const fullHeight = metadata.height || 1;

  const data = node.data as any;
  const x = Number(data?.x ?? data?.params?.x ?? 0);
  const y = Number(data?.y ?? data?.params?.y ?? 0);
  const width = Number(data?.width ?? data?.params?.width ?? 100);
  const height = Number(data?.height ?? data?.params?.height ?? 100);

  const left = Math.min(Math.max(0, Math.floor((x / 100) * fullWidth)), fullWidth - 1);
  const top = Math.min(Math.max(0, Math.floor((y / 100) * fullHeight)), fullHeight - 1);
  const extW = Math.floor((width / 100) * fullWidth);
  const extH = Math.floor((height / 100) * fullHeight);
  const safeWidth = Math.min(Math.max(1, extW), fullWidth - left);
  const safeHeight = Math.min(Math.max(1, extH), fullHeight - top);

  const croppedBuffer = await image
    .extract({ left, top, width: safeWidth, height: safeHeight })
    .toBuffer();

  return `data:image/jpeg;base64,${croppedBuffer.toString('base64')}`;
}

export function buildGroqPayload(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>, scope?: VariableScope) {
  const type = canonicalNodeType(node.type);
  const { inputs, valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  if (type !== 'groqNode') {
    throw new Error(`Unsupported Groq payload node type: ${node.type}`);
  }

  const connectedPrompt = flattenInputValues(inputs.Prompt).find((value): value is string => typeof value === 'string');
  const manualPrompt = String(node.data?.prompt || 'Summarize the inputs.');
  const connectedSystemPrompt = flattenInputValues(inputs['System Prompt']).find(
    (value): value is string => typeof value === 'string'
  );
  const systemPrompt = String(connectedSystemPrompt ?? node.data?.systemPrompt ?? '');
  const templateValues = templateValuesFor(valuesBySourceHandle, inputs, scope);
  const prompt = typeof connectedPrompt === 'string' && !manualPrompt.includes('{{')
    ? connectedPrompt
    : interpolate(manualPrompt, templateValues);

  const visionImages = Object.values(inputs).flatMap(flattenInputValues).filter(
    (value): value is string => typeof value === 'string' && value.startsWith('data:image/')
  );

  const contextLines = Object.entries(inputs)
    .flatMap(([key, value]) =>
      flattenInputValues(value)
        .map(contextValue)
        .filter((item): item is string => item !== null)
        .map((item) => `${key}: ${item}`)
    );

  const finalPrompt = [
    systemPrompt ? `System: ${systemPrompt}` : '',
    `Instruction: ${prompt}`,
    contextLines.length > 0 ? `Context:\n${contextLines.join('\n')}` : '',
  ].filter(Boolean).join('\n\n');

  return {
    prompt: finalPrompt,
    systemPrompt,
    visionImages,
  };
}

export function buildCropPayload(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>) {
  const type = canonicalNodeType(node.type);
  if (type !== 'cropImageNode') {
    throw new Error(`Unsupported Crop payload node type: ${node.type}`);
  }

  const { inputs } = getIncomingInputs(node, edges, outputs);
  const inputImage = inputs['Input Image'];

  if (!inputImage || typeof inputImage !== 'string' || !inputImage.startsWith('data:image/')) {
    throw new Error("Crop Image node requires a valid Base64 image connected to the 'Input Image' handle.");
  }

  const data = node.data as any;
  return {
    imageUrl: inputImage,
    x: Number(data?.x ?? data?.params?.x ?? 0),
    y: Number(data?.y ?? data?.params?.y ?? 0),
    width: Number(data?.width ?? data?.params?.width ?? 100),
    height: Number(data?.height ?? data?.params?.height ?? 100),
  };
}

// ── Node registry ─────────────────────────────────────────────────────────
// Each node type registers one executor. New node types (for example business
// nodes that call module services) are added with registerNodeExecutor instead
// of new branches in the engine.
export type NodeExecutionContext = {
  node: Node;
  edges: Edge[];
  outputs: Map<string, RuntimeOutput>;
  inputs: Record<string, unknown>;
  scope?: VariableScope;
  runtime?: RuntimeContext;
};

// Who is running the workflow and how. Business nodes (save record, HTTP) use it.
export type RuntimeContext = {
  workspaceId?: string;
  workflowId?: string;
  runId?: string;
  appId?: string | null;
  // "test" runs (app test cases) approve reviews automatically and skip side effects.
  mode?: 'normal' | 'test';
  decisions?: Record<string, ReviewDecision>;
};

export type ReviewDecision = { approved: boolean; value: unknown };

export type NodeExecutor = (context: NodeExecutionContext) => Promise<RuntimeOutput> | RuntimeOutput;

const NODE_EXECUTORS = new Map<string, NodeExecutor>();

export function registerNodeExecutor(type: string, executor: NodeExecutor) {
  if (NODE_EXECUTORS.has(type)) throw new Error(`Node type ${type} is already registered.`);
  NODE_EXECUTORS.set(type, executor);
}

export function registeredNodeTypes() {
  return [...NODE_EXECUTORS.keys()];
}

registerNodeExecutor('requestInputs', ({ node }) => fieldsFromRequestNode(node.data));

registerNodeExecutor('cropImageNode', async ({ node, inputs }) => {
  const image = await executeCropImage(node, inputs['Input Image']);
  return { output: image, 'Output Image': image, Response: image, result: image };
});

registerNodeExecutor('groqNode', async ({ node, edges, outputs, scope }) => {
  const payload = buildGroqPayload(node, edges, outputs, scope);
  const response = await executeGroq(payload.prompt, payload.visionImages);
  return { output: response, Response: response, result: response };
});

registerNodeExecutor('responseNode', ({ inputs }) => {
  const result =
    inputs.result ??
    inputs.Response ??
    inputs.output ??
    Object.values(inputs).at(-1) ??
    'No input received';
  return { output: result, result, Response: result };
});

// Template: fills {{references}} in a text with connected values and form inputs.
registerNodeExecutor('templateNode', ({ node, edges, outputs, inputs, scope }) => {
  const { valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  const text = interpolate(String((node.data as any)?.template ?? ''), templateValuesFor(valuesBySourceHandle, inputs, scope));
  return { output: text, Text: text, Response: text, result: text };
});

export type StructuredOutputField = { name: string; type: 'text' | 'number' | 'boolean' | 'list'; description?: string };

const RESERVED_OUTPUT_NAMES = new Set(['output', 'result', 'Response', 'Result', 'Text', 'inputs']);

export function structuredFieldsFromNode(data: unknown): StructuredOutputField[] {
  const raw = Array.isArray((data as any)?.fields) ? (data as any).fields : [];
  const seen = new Set<string>();
  const fields: StructuredOutputField[] = [];
  for (const field of raw) {
    const name = String(field?.name ?? '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(name) || seen.has(name) || RESERVED_OUTPUT_NAMES.has(name)) continue;
    seen.add(name);
    const type = ['text', 'number', 'boolean', 'list'].includes(field?.type) ? field.type : 'text';
    const description = typeof field?.description === 'string' ? field.description.trim().slice(0, 300) : '';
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
    String((node.data as any)?.instruction || 'Fill in the fields from the data.'),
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

// AI steps count against the workspace's monthly AI quota, like the canvas
// assistant and invoice extraction: checked before the call, counted after it.
async function withAiQuota<T>(runtime: RuntimeContext | undefined, call: () => Promise<T>): Promise<T> {
  const workspaceId = runtime?.workspaceId;
  if (!workspaceId) return call();
  const { assertWithinQuota } = await import('@/modules/billing/quota');
  await assertWithinQuota(workspaceId, 'aiCalls');
  const result = await call();
  const { incrementUsage } = await import('@/lib/usage');
  await incrementUsage(workspaceId, { aiCalls: 1 });
  return result;
}

// AI structured output: returns an object with the builder's fields. The whole
// object is on the "Result" handle and each field on a handle of its own name.
registerNodeExecutor('aiStructuredNode', async ({ node, edges, outputs, scope, runtime }) => {
  const request = buildStructuredRequest(node, edges, outputs, scope);
  const result = await withAiQuota(runtime, async () => {
    const { getStructuredAI } = await import('@/integrations/ai/structured-ai');
    return getStructuredAI().generate(request);
  });
  return { ...result, output: result, Result: result, result, Response: result };
});

function firstInput(inputs: Record<string, unknown>) {
  const value = inputs.Input ?? inputs.result ?? inputs.Response ?? inputs.output ?? Object.values(inputs)[0];
  return Array.isArray(value) && value.length === 1 ? value[0] : value;
}

export const CONDITION_OPERATORS = [
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'greater_than',
  'less_than',
  'is_empty',
  'is_not_empty',
  'is_true',
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

function asComparable(value: unknown) {
  if (typeof value === 'string') return value.trim();
  if (value == null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function evaluateCondition(left: unknown, operator: string, right: unknown): boolean {
  const a = asComparable(left);
  const b = asComparable(right);
  switch (operator as ConditionOperator) {
    case 'equals':
      return a.toLowerCase() === b.toLowerCase();
    case 'not_equals':
      return a.toLowerCase() !== b.toLowerCase();
    case 'contains':
      return Array.isArray(left) ? left.map(asComparable).some((item) => item.toLowerCase() === b.toLowerCase()) : a.toLowerCase().includes(b.toLowerCase());
    case 'not_contains':
      return !evaluateCondition(left, 'contains', right);
    case 'greater_than':
    case 'less_than': {
      const x = Number(a);
      const y = Number(b);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Condition needs two numbers to compare; got "${a}" and "${b}".`);
      return operator === 'greater_than' ? x > y : x < y;
    }
    case 'is_empty':
      return Array.isArray(left) ? left.length === 0 : a === '' || a === 'null';
    case 'is_not_empty':
      return !evaluateCondition(left, 'is_empty', right);
    case 'is_true':
      return left === true || ['true', 'yes', '1'].includes(a.toLowerCase());
    default:
      throw new Error(`Unknown condition operator "${operator}".`);
  }
}

// Condition: compares a value and continues on the True or False handle only.
// The connected Input value passes through unchanged.
registerNodeExecutor('conditionNode', ({ node, edges, outputs, inputs, scope }) => {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const { valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  const values = templateValuesFor(valuesBySourceHandle, inputs, scope);
  const passthrough = firstInput(inputs);
  const leftTemplate = String(data.left ?? '').trim();
  // A bare {{reference}} keeps its type (numbers, lists); other text is interpolated.
  const bare = leftTemplate.match(/^\{\{\s*([^}]+?)\s*\}\}$/);
  const left = leftTemplate === '' ? passthrough : bare ? resolveReference(values, bare[1]) : interpolate(leftTemplate, values);
  const right = interpolate(String(data.right ?? ''), values);
  const matched = evaluateCondition(left, String(data.operator ?? 'equals'), right);
  const branch = matched ? 'True' : 'False';
  return { __branch: branch, [branch]: passthrough, output: passthrough, result: passthrough, Response: passthrough, matched };
});

// HTTP request: calls an outside API. Private and local addresses are refused.
registerNodeExecutor('httpNode', async ({ node, edges, outputs, inputs, scope, runtime }) => {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const { valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  const values = templateValuesFor(valuesBySourceHandle, inputs, scope);
  const method = String(data.method ?? 'GET').toUpperCase();
  const request = {
    method,
    url: interpolateUrl(String(data.url ?? ''), values).trim(),
    headers: /^\s*\{/.test(String(data.headers ?? '')) ? interpolateJson(String(data.headers ?? ''), values) : interpolateHeaderLines(String(data.headers ?? ''), values),
    body:
      method === 'GET' || method === 'DELETE'
        ? ''
        : /^\s*[[{]/.test(String(data.body ?? ''))
          ? interpolateJson(String(data.body ?? ''), values)
          : interpolate(String(data.body ?? ''), values),
  };
  if (runtime?.mode === 'test' && method !== 'GET') {
    const skipped = { status: 0, body: `Skipped ${method} in a test run.` };
    return { output: skipped.body, Response: skipped.body, Status: 0, result: skipped };
  }
  const { performHttpRequest } = await import('./http-node');
  const response = await performHttpRequest(request);
  return { output: response.body, Response: response.body, Status: response.status, result: response.body };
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
    instruction: (node.data as any)?.instruction
      ? request.instruction
      : 'Extract these fields from the attached document. Leave a text field empty and a number 0 when the value is not in the document.',
    attachments,
  };
}

registerNodeExecutor('extractNode', async ({ node, edges, outputs, scope, runtime }) => {
  const request = buildExtractRequest(node, edges, outputs, scope);
  const result = await withAiQuota(runtime, async () => {
    const { getStructuredAI } = await import('@/integrations/ai/structured-ai');
    return getStructuredAI().generate(request);
  });
  return { ...result, output: result, Result: result, result, Response: result };
});

// Human review is handled by runGraph: the run pauses until a person decides.
registerNodeExecutor('humanReviewNode', () => {
  throw new Error('Human review steps can only run as part of a full run.');
});

// Save record: keeps the connected value in the workflow's record store.
registerNodeExecutor('saveRecordNode', async ({ node, inputs, runtime }) => {
  const value = firstInput(inputs);
  if (value === undefined) throw new Error('Save record needs a value: connect a step to its Input.');
  const record = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : { value };
  if (runtime?.mode === 'test' || !runtime?.workspaceId || !runtime.workflowId) {
    return { output: record, result: record, Response: record, recordId: null };
  }
  const { saveAppRecord } = await import('@/modules/apps/records');
  const recordId = await saveAppRecord({
    workspaceId: runtime.workspaceId,
    workflowId: runtime.workflowId,
    runId: runtime.runId ?? null,
    nodeId: node.id,
    collection: String((node.data as any)?.collection || 'records').slice(0, 60),
    data: record,
  });
  return { output: record, result: record, Response: record, recordId };
});

export async function executeLocalNode(
  node: Node,
  edges: Edge[],
  outputs: Map<string, RuntimeOutput>,
  scope?: VariableScope,
  runtime?: RuntimeContext
) {
  const executor = NODE_EXECUTORS.get(canonicalNodeType(node.type));
  if (!executor) throw new Error(`Unsupported node type: ${node.type}`);
  const { inputs } = getIncomingInputs(node, edges, outputs);
  return executor({ node, edges, outputs, inputs, scope, runtime });
}

export function buildExecutionPlan(nodes: Node[], edges: Edge[], options: ExecuteWorkflowOptions = {}) {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const executionSet = collectExecutionSet(nodes, edges, options.targetNodeIds);
  const remainingDependencies = new Map<string, number>();
  const runnableChildren = new Map<string, string[]>();

  for (const nodeId of executionSet) {
    runnableChildren.set(nodeId, []);
    remainingDependencies.set(nodeId, 0);
  }

  for (const edge of edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) {
      throw new Error(`Invalid edge ${edge.id}: source or target node is missing.`);
    }

    if (!executionSet.has(edge.source) || !executionSet.has(edge.target)) {
      continue;
    }

    runnableChildren.get(edge.source)?.push(edge.target);
    remainingDependencies.set(edge.target, (remainingDependencies.get(edge.target) ?? 0) + 1);
  }

  let ready = [...remainingDependencies.entries()]
    .filter(([, degree]) => degree === 0)
    .map(([id]) => id);
  const waves: string[][] = [];
  let completed = 0;

  while (ready.length > 0) {
    const currentWave = ready;
    ready = [];
    waves.push(currentWave);

    for (const nodeId of currentWave) {
      completed += 1;
      for (const childId of runnableChildren.get(nodeId) ?? []) {
        const nextDegree = (remainingDependencies.get(childId) ?? 0) - 1;
        remainingDependencies.set(childId, nextDegree);
        if (nextDegree === 0) ready.push(childId);
      }
    }
  }

  if (completed !== executionSet.size) {
    throw new Error('Cycle detected in workflow graph.');
  }

  return {
    nodeById,
    executionSet,
    runnableChildren,
    waves,
  };
}

export type RunState = {
  outputs: Record<string, RuntimeOutput>;
  skipped: string[];
  // The steps a "Run selected" run was limited to, so a resume keeps that limit.
  targetNodeIds?: string[];
};

export type WaitingReview = { nodeId: string; title: string; instructions: string; value: unknown };

export type GraphRunResult = {
  status: 'success' | 'failed' | 'waiting';
  state: RunState;
  details: NodeLog[];
  waiting: WaitingReview[];
  logs: string[];
  error?: string;
  failedNodeId?: string;
};

export type RunGraphOptions = ExecuteWorkflowOptions & {
  // Outputs of steps that already finished (resume after review, retry after failure).
  initial?: RunState;
  runtime?: RuntimeContext;
  onProgress?: (details: NodeLog[], state: RunState) => Promise<void>;
};

function nodeName(node: Node) {
  return String(node.data?.label ?? node.type ?? node.id);
}

// The one run loop used by the canvas, published apps and Trigger.dev. Runs
// wave by wave; skips steps on branches not taken; pauses at human review;
// never re-runs a step whose output is in `initial` (no repeated side effects).
export async function runGraph(nodes: Node[], edges: Edge[], options: RunGraphOptions = {}): Promise<GraphRunResult> {
  const targetNodeIds = options.targetNodeIds?.length ? options.targetNodeIds : options.initial?.targetNodeIds;
  const { nodeById, executionSet, waves } = buildExecutionPlan(nodes, edges, { targetNodeIds });
  const scope = buildVariableScope(nodes);
  const runtime = options.runtime ?? {};
  // Steps that depend on a branch: branching steps, skipped steps and anything downstream of them.
  const gated = new Set<string>();
  const outputs = new Map<string, RuntimeOutput>(Object.entries(options.initial?.outputs ?? {}));
  const skipped = new Set<string>(options.initial?.skipped ?? []);
  const details = new Map<string, NodeLog>();
  const waiting: WaitingReview[] = [];
  const logs: string[] = [];

  const state = (): RunState => ({
    outputs: Object.fromEntries(outputs),
    skipped: [...skipped],
    ...(targetNodeIds?.length ? { targetNodeIds } : {}),
  });
  const progress = async () => {
    if (options.onProgress) await options.onProgress([...details.values()], state());
  };
  const log = (node: Node, patch: Partial<NodeLog>) => {
    details.set(node.id, { id: node.id, name: nodeName(node), type: canonicalNodeType(node.type), status: 'running', ...details.get(node.id), ...patch } as NodeLog);
  };

  for (const wave of waves) {
    logs.push(`Executing wave: ${wave.join(', ')}`);
    const toRun: Node[] = [];

    for (const nodeId of wave) {
      const node = nodeById.get(nodeId);
      if (!node) throw new Error(`Missing node ${nodeId}`);
      const incoming = edges.filter((edge) => edge.target === nodeId && executionSet.has(edge.source));
      const live = (edge: Edge) => !skipped.has(edge.source) && isEdgeActive(edge, outputs.get(edge.source));
      const gatedIncoming = incoming.filter((edge) => gated.has(edge.source) || skipped.has(edge.source));
      if (gatedIncoming.length > 0) gated.add(nodeId);

      const output = outputs.get(nodeId);
      if (output) {
        if (typeof output.__branch === 'string') gated.add(nodeId);
        log(node, { status: 'success', output: preview(output.output ?? output.Response ?? output.result) });
        continue;
      }
      if (skipped.has(nodeId)) {
        gated.add(nodeId);
        log(node, { status: 'skipped' });
        continue;
      }
      // A step behind a branch runs only if at least one of its branch inputs
      // was taken (so a step merging both branches still runs). Plain inputs
      // (e.g. from the form) cannot make it run on a branch that was not taken.
      const blocked = gatedIncoming.length > 0
        ? !gatedIncoming.some(live)
        : incoming.length > 0 && !incoming.some(live);
      if (blocked) {
        skipped.add(nodeId);
        gated.add(nodeId);
        log(node, { status: 'skipped' });
        logs.push(`Skipped node: ${canonicalNodeType(node.type)} (${node.id}), its branch was not taken`);
        continue;
      }
      log(node, { status: 'running' });
      toRun.push(node);
    }

    await progress();

    const results = await Promise.all(
      toRun.map(async (node) => {
        const type = canonicalNodeType(node.type);
        const startedAt = Date.now();
        logs.push(`Executing node: ${type} (${node.id})`);
        try {
          if (type === 'humanReviewNode') {
            const { inputs, valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
            const value = firstInput(inputs) ?? null;
            const values = templateValuesFor(valuesBySourceHandle, inputs, scope);
            const decision = runtime.decisions?.[node.id] ?? (runtime.mode === 'test' ? { approved: true, value } : undefined);
            if (!decision) {
              const data = (node.data ?? {}) as Record<string, unknown>;
              waiting.push({
                nodeId: node.id,
                title: interpolate(String(data.title || 'Review this step'), values),
                instructions: interpolate(String(data.instructions || ''), values),
                value,
              });
              log(node, { status: 'waiting', duration: Date.now() - startedAt });
              return { ok: true as const };
            }
            const branch = decision.approved ? 'Approved' : 'Rejected';
            const output = { __branch: branch, [branch]: decision.value, output: decision.value, result: decision.value, Response: decision.value };
            outputs.set(node.id, output);
            gated.add(node.id);
            log(node, { status: 'success', duration: Date.now() - startedAt, output: `${branch}: ${preview(decision.value)}` });
            return { ok: true as const };
          }

          const output = asOutput(await executeLocalNode(node, edges, outputs, scope, runtime));
          outputs.set(node.id, output);
          if (typeof output.__branch === 'string') gated.add(node.id);
          log(node, { status: 'success', duration: Date.now() - startedAt, output: preview(output.output ?? output.Response ?? output.result) });
          logs.push(`Completed node: ${node.id} (${Date.now() - startedAt}ms)`);
          return { ok: true as const };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          log(node, { status: 'failed', duration: Date.now() - startedAt, error: message });
          return { ok: false as const, nodeId: node.id, message };
        }
      })
    );

    const failed = results.find((result) => !result.ok);
    if (failed && !failed.ok) {
      await progress();
      return { status: 'failed', state: state(), details: [...details.values()], waiting, logs, error: failed.message, failedNodeId: failed.nodeId };
    }
    if (waiting.length > 0) {
      await progress();
      return { status: 'waiting', state: state(), details: [...details.values()], waiting, logs };
    }
    await progress();
  }

  return { status: 'success', state: state(), details: [...details.values()], waiting, logs };
}

export async function executeWorkflow(nodes: Node[], edges: Edge[], options: RunGraphOptions = {}) {
  const result = await runGraph(nodes, edges, options);
  if (result.status === 'failed') {
    throw new Error(`Execution failed at node ${result.failedNodeId}: ${result.error}`);
  }
  const outputs = new Map(Object.entries(result.state.outputs));
  return {
    success: true,
    status: result.status,
    executedNodeIds: [...buildExecutionPlan(nodes, edges, options).executionSet],
    outputs: Object.fromEntries([...outputs.entries()].map(([id, output]) => [id, output.output ?? output.Response ?? output.result])),
    nodeDetails: result.details,
    waiting: result.waiting,
    logs: result.logs,
  };
}
