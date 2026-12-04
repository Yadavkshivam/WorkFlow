import { Edge, Node } from '@xyflow/react';
import sharp from 'sharp';
import { executeGroq } from './groq';

export type RuntimeOutput = Record<string, unknown>;

export type NodeLog = {
  id: string;
  name: string;
  type: string;
  status: 'success' | 'failed' | 'running';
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

export function interpolate(template: string, values: Record<string, unknown>) {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, key: string) => {
    const value = values[key.trim()];
    return typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value);
  });
}

export function getIncomingInputs(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>) {
  const incomingEdges = edges.filter((edge) => edge.target === node.id);
  const inputs: Record<string, unknown> = {};
  const valuesBySourceHandle: Record<string, unknown> = {};

  for (const edge of incomingEdges) {
    const sourceOutput = outputs.get(edge.source);
    if (!sourceOutput) continue;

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

export function buildGroqPayload(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>) {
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
  const templateValues = { ...valuesBySourceHandle, ...inputs };
  const prompt = typeof connectedPrompt === 'string' && !manualPrompt.includes('{{')
    ? connectedPrompt
    : interpolate(manualPrompt, templateValues);

  const visionImages = Object.values(inputs).flatMap(flattenInputValues).filter(
    (value): value is string => typeof value === 'string' && value.startsWith('data:image/')
  );

  const contextLines = Object.entries(inputs)
    .flatMap(([key, value]) =>
      flattenInputValues(value)
        .filter((item): item is string => typeof item === 'string' && !item.startsWith('data:image/'))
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
};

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

registerNodeExecutor('groqNode', async ({ node, edges, outputs }) => {
  const payload = buildGroqPayload(node, edges, outputs);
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

export async function executeLocalNode(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>) {
  const executor = NODE_EXECUTORS.get(canonicalNodeType(node.type));
  if (!executor) throw new Error(`Unsupported node type: ${node.type}`);
  const { inputs } = getIncomingInputs(node, edges, outputs);
  return executor({ node, edges, outputs, inputs });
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

export async function executeWorkflow(nodes: Node[], edges: Edge[], options: ExecuteWorkflowOptions = {}) {
  const { nodeById, executionSet, runnableChildren } = buildExecutionPlan(nodes, edges, options);
  const remainingDependencies = new Map<string, number>();
  const outputs = new Map<string, RuntimeOutput>();
  const logs: string[] = [];
  const nodeDetails: NodeLog[] = [];

  for (const nodeId of executionSet) {
    remainingDependencies.set(nodeId, 0);
  }
  for (const [sourceId, children] of runnableChildren.entries()) {
    void sourceId;
    for (const childId of children) {
      remainingDependencies.set(childId, (remainingDependencies.get(childId) ?? 0) + 1);
    }
  }

  let ready = [...remainingDependencies.entries()]
    .filter(([, degree]) => degree === 0)
    .map(([id]) => id);
  let completed = 0;

  while (ready.length > 0) {
    const currentWave = ready;
    ready = [];
    logs.push(`Executing wave: ${currentWave.join(', ')}`);

    const results = await Promise.all(
      currentWave.map(async (nodeId) => {
        const node = nodeById.get(nodeId);
        if (!node) throw new Error(`Missing node ${nodeId}`);

        const startedAt = Date.now();
        logs.push(`Executing node: ${canonicalNodeType(node.type)} (${node.id})`);

        try {
          const output = asOutput(await executeLocalNode(node, edges, outputs));
          const duration = Date.now() - startedAt;
          outputs.set(node.id, output);
          nodeDetails.push({
            id: node.id,
            name: String(node.data?.label ?? node.type ?? node.id),
            type: canonicalNodeType(node.type),
            status: 'success',
            duration,
            output: preview(output.output ?? output.Response ?? output.result),
          });
          logs.push(`Completed node: ${node.id} (${duration}ms)`);
          return { nodeId, ok: true as const };
        } catch (error: any) {
          const duration = Date.now() - startedAt;
          nodeDetails.push({
            id: node.id,
            name: String(node.data?.label ?? node.type ?? node.id),
            type: canonicalNodeType(node.type),
            status: 'failed',
            duration,
            error: error.message,
          });
          return { nodeId, ok: false as const, error };
        }
      })
    );

    const failed = results.find((result) => !result.ok);
    if (failed && !failed.ok) {
      throw new Error(`Execution failed at node ${failed.nodeId}: ${failed.error.message}`);
    }

    for (const result of results) {
      completed += 1;

      for (const childId of runnableChildren.get(result.nodeId) ?? []) {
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
    success: true,
    executedNodeIds: [...executionSet],
    outputs: Object.fromEntries(
      [...outputs.entries()].map(([id, output]) => [
        id,
        output.output ?? output.Response ?? output.result,
      ])
    ),
    nodeDetails,
    logs,
  };
}
