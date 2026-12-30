import type { Edge, Node } from '@xyflow/react';
import { buildExecutionPlan, canonicalNodeType, registeredNodeTypes } from '@/lib/execution/engine';
import { normalizeWorkflowGraph } from '@/lib/workflow-normalize';
import { fieldDefinitionErrors, toPublishedField, type InputValues, type PublishedField } from './fields';
import { asRecord, dataFields } from '@/lib/execution/node-data';
import { calculateNodeProblems } from '@/lib/calculate/graph';

// Data the canvas puts on nodes for display only; never part of a published version.
const TRANSIENT_DATA_KEYS = ['executionStatus', 'executionError', 'output', 'result'];

export type PublishCheck = {
  errors: string[];
  fields: PublishedField[];
  nodes: Node[];
  edges: Edge[];
};

// Checks a saved workflow can be published and returns the frozen snapshot:
// clean nodes (no run results, no test values) and the input schema.
export function checkWorkflowForPublish(rawNodes: unknown, rawEdges: unknown): PublishCheck {
  const errors: string[] = [];
  const { nodes, edges } = normalizeWorkflowGraph(
    (Array.isArray(rawNodes) ? rawNodes : []) as Node[],
    (Array.isArray(rawEdges) ? rawEdges : []) as Edge[]
  );

  const inputNodes = nodes.filter((node) => canonicalNodeType(node.type) === 'requestInputs');
  const responseNodes = nodes.filter((node) => canonicalNodeType(node.type) === 'responseNode');

  if (inputNodes.length === 0) errors.push('Add a Request Inputs node: its fields become the form people fill in.');
  if (inputNodes.length > 1) errors.push('Use one Request Inputs node; a published app has one form.');
  if (responseNodes.length === 0) errors.push('Add a Response node: it is what people see as the result.');
  else if (!responseNodes.some((node) => edges.some((edge) => edge.target === node.id))) {
    errors.push('Connect a step to the Response node so the app has a result to show.');
  }

  const known = new Set(registeredNodeTypes());
  for (const node of nodes) {
    if (!known.has(canonicalNodeType(node.type))) errors.push(`Step type "${node.type}" is not supported in published apps.`);
  }

  const fields: PublishedField[] = dataFields(inputNodes[0]?.data).map((field, index) => toPublishedField(field, index));
  errors.push(...fieldDefinitionErrors(fields));

  if (inputNodes[0]) {
    const names = new Set(fields.map((field) => field.name));
    for (const edge of edges) {
      if (edge.source === inputNodes[0].id && edge.sourceHandle && !names.has(edge.sourceHandle)) {
        errors.push(`A connection leaves from input "${edge.sourceHandle}", which no longer exists. Reconnect it.`);
      }
    }
  }

  for (const node of nodes) {
    if (canonicalNodeType(node.type) !== 'calculateNode') continue;
    errors.push(...calculateNodeProblems(node, nodes, edges).map((problem) => `${String(node.data?.label || 'Calculate')}: ${problem}`));
  }

  try {
    buildExecutionPlan(nodes, edges);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : 'The workflow graph is not valid.');
  }

  const snapshotNodes = nodes.map((node) => {
    const data = { ...((node.data ?? {}) as Record<string, unknown>) };
    for (const key of TRANSIENT_DATA_KEYS) delete data[key];
    if (canonicalNodeType(node.type) === 'requestInputs' && Array.isArray(data.fields)) {
      data.fields = dataFields(data).map((field) => ({ ...field, value: '' }));
    }
    const { selected: _selected, dragging: _dragging, measured: _measured, ...rest } = node as Node & { measured?: unknown };
    void _selected; void _dragging; void _measured;
    return { ...rest, data };
  });

  const snapshotEdges = edges.map((edge) => {
    const { selected: _selected, ...rest } = edge;
    void _selected;
    return rest;
  });

  return { errors: [...new Set(errors)], fields, nodes: snapshotNodes, edges: snapshotEdges };
}

// Puts a run's validated form values into the version's Request Inputs node.
export function injectInputs(nodes: Node[], values: InputValues): Node[] {
  return nodes.map((node) => {
    if (canonicalNodeType(node.type) !== 'requestInputs') return node;
    const data = (node.data ?? {}) as Record<string, unknown>;
    const fields = dataFields(data);
    return {
      ...node,
      data: {
        ...data,
        // Look values up by the same cleaned name validateInputs used (trimmed, at most 60 characters).
        fields: fields.map((field, index) => ({ ...field, value: values[toPublishedField(field, index).name] ?? '' })),
      },
    };
  });
}

export function parseInputSchema(value: unknown): PublishedField[] {
  return Array.isArray(value) ? value.map((field, index) => toPublishedField(field, index)) : [];
}

// The value(s) the Response node(s) produced in a run.
export function resultFromRun(definition: unknown, outputs: unknown): unknown {
  const definitionNodes = asRecord(definition).nodes;
  const nodes = Array.isArray(definitionNodes) ? (definitionNodes as Node[]) : [];
  const values = outputs && typeof outputs === 'object' ? (outputs as Record<string, unknown>) : {};
  const responses = nodes.filter((node) => canonicalNodeType(node.type) === 'responseNode');
  if (responses.length === 1) return values[responses[0].id] ?? null;
  if (responses.length === 0) return null;
  return Object.fromEntries(responses.map((node) => [String(node.data?.label ?? node.id), values[node.id] ?? null]));
}
