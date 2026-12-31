import type { Edge, Node } from '@xyflow/react';
import { canonicalHandle, canonicalNodeType } from '@/lib/execution/engine/graph';
import { structuredFieldsFromNode } from '@/lib/execution/engine/structured-fields';
import { dataFields } from '@/lib/execution/node-data';
import { calculationProblems, calculationsFromData } from '.';

// What is wrong with the Calculate steps of a workflow, before it runs. Shared
// by the check before publishing and the canvas.

/** The names a step gives to the next one, or null when that is only known while running. */
function namesFrom(nodes: Map<string, Node>, edges: Edge[], edge: Edge, seen: Set<string>): Set<string> | null {
  const source = nodes.get(edge.source);
  const handle = canonicalHandle(edge.sourceHandle);
  switch (canonicalNodeType(source?.type)) {
    case 'requestInputs':
      return new Set([edge.sourceHandle ?? handle]);
    case 'templateNode':
    case 'groqNode':
      return new Set([handle]);
    case 'aiStructuredNode':
    case 'extractNode': {
      const names = structuredFieldsFromNode(source!.data).map((field) => field.name);
      const one = names.find((name) => name === edge.sourceHandle);
      return new Set(one ? [one] : names);
    }
    case 'calculateNode': {
      const names = calculationsFromData(source!.data).map((item) => item.name);
      if (names.includes(handle)) return new Set([handle]);
      const before = connectedNames(nodes, edges, edge.source, seen);
      return before && new Set([...before, ...names]);
    }
    // These hand on what they were given; the fields keep their names when it was a whole object.
    case 'conditionNode':
    case 'humanReviewNode':
    case 'saveRecordNode': {
      const given = edges.filter((item) => item.target === edge.source);
      return given.length === 1 && given[0].sourceHandle === 'Result' ? connectedNames(nodes, edges, edge.source, seen) : null;
    }
    default:
      return null;
  }
}

function connectedNames(nodes: Map<string, Node>, edges: Edge[], nodeId: string, seen = new Set<string>()): Set<string> | null {
  if (seen.has(nodeId)) return null;
  const names = new Set<string>();
  for (const edge of edges.filter((item) => item.target === nodeId)) {
    const from = namesFrom(nodes, edges, edge, new Set([...seen, nodeId]));
    if (!from) return null;
    for (const name of from) names.add(name);
  }
  return names;
}

export function calculateNodeProblems(node: Node, nodes: Node[], edges: Edge[]) {
  const byId = new Map(nodes.map((item) => [item.id, item]));
  const form = nodes.find((item) => canonicalNodeType(item.type) === 'requestInputs');
  return calculationProblems(calculationsFromData(node.data), {
    connected: connectedNames(byId, edges, node.id),
    inputs: new Set(dataFields(form?.data).map((field) => String(field.name ?? '').trim())),
  });
}
