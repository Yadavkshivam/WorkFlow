// One executor per node type. Node files register themselves (see nodes/index.ts);
// new node types are added with registerNodeExecutor, not new engine branches.
import type { Edge, Node } from '@xyflow/react';
import { canonicalNodeType, getIncomingInputs } from './graph';
import type { NodeExecutor, RuntimeContext, RuntimeOutput, VariableScope } from './types';

const NODE_EXECUTORS = new Map<string, NodeExecutor>();

export function registerNodeExecutor(type: string, executor: NodeExecutor) {
  if (NODE_EXECUTORS.has(type)) throw new Error(`Node type ${type} is already registered.`);
  NODE_EXECUTORS.set(type, executor);
}

export function registeredNodeTypes() {
  return [...NODE_EXECUTORS.keys()];
}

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
