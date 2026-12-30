// Types shared by the engine, node executors and callers.
import type { Edge, Node } from '@xyflow/react';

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

export type ExecuteWorkflowOptions = {
  targetNodeIds?: string[];
};

// Values every node can reference without an edge, e.g. {{inputs.resume}}.
export type VariableScope = { inputs: Record<string, unknown> };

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

export type StructuredOutputField = { name: string; type: 'text' | 'number' | 'boolean' | 'list'; description?: string };
