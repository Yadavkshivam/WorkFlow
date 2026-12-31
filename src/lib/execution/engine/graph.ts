// Graph structure: node/handle aliases, edges, incoming values, branch gating.
import type { Edge, Node } from '@xyflow/react';
import type { RuntimeOutput } from './types';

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
  createLead: 'createLeadNode',
  createLeadNode: 'createLeadNode',
  calculate: 'calculateNode',
  calculateNode: 'calculateNode',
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

function appendInput(inputs: Record<string, unknown>, key: string, value: unknown) {
  const existing = inputs[key];

  if (existing === undefined) {
    inputs[key] = value;
    return;
  }

  inputs[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
}

export function flattenInputValues(value: unknown): unknown[] {
  return Array.isArray(value) ? value.flatMap(flattenInputValues) : [value];
}

/** The value on each connection into a step, in order; connections without one are left out. */
export function incomingValues(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>) {
  const values: { sourceHandle: string; targetHandle: string; value: unknown }[] = [];
  for (const edge of edges) {
    if (edge.target !== node.id) continue;
    const sourceOutput = outputs.get(edge.source);
    if (!sourceOutput) continue;
    // A branching step (condition, human review) only feeds the branch it took.
    if (!isEdgeActive(edge, sourceOutput)) continue;

    // A form field or output field may itself be called "image" or "prompt",
    // which are also old names of handles: its own name goes first.
    const own = (key: string) => Object.prototype.hasOwnProperty.call(sourceOutput, key);
    const alias = canonicalHandle(edge.sourceHandle);
    const sourceHandle = edge.sourceHandle && !own(alias) && own(edge.sourceHandle) ? edge.sourceHandle : alias;
    const targetHandle = canonicalHandle(edge.targetHandle);
    const value =
      sourceOutput[sourceHandle] ??
      sourceOutput.output ??
      sourceOutput.Response ??
      sourceOutput.result;

    values.push({ sourceHandle, targetHandle, value });
  }
  return values;
}

export function getIncomingInputs(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>) {
  const inputs: Record<string, unknown> = {};
  const valuesBySourceHandle: Record<string, unknown> = {};
  for (const { sourceHandle, targetHandle, value } of incomingValues(node, edges, outputs)) {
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
