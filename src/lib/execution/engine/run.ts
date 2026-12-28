// The run loop: execution plan (waves), branch skipping, human review pauses.
import type { Edge, Node } from '@xyflow/react';
import './nodes';
import { canonicalNodeType, collectExecutionSet, getIncomingInputs, isEdgeActive } from './graph';
import { executeLocalNode } from './registry';
import type { ExecuteWorkflowOptions, NodeLog, RuntimeContext, RuntimeOutput } from './types';
import { asOutput, buildVariableScope, firstInput, interpolate, preview, templateValuesFor } from './values';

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
  // Saves after each finished step, not only after its whole wave, so a run
  // killed mid-wave keeps the steps that already ran and a retry doesn't
  // repeat them (an HTTP POST, a saved record). Saves are chained so an older
  // snapshot never lands after a newer one.
  let saving: Promise<void> = Promise.resolve();
  const saveSoon = () => {
    saving = saving.then(progress, progress);
    return saving;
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
          // A failed save must not fail the step; the wave's own save follows.
          if (toRun.length > 1) await saveSoon().catch(() => {});
          return { ok: true as const };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          log(node, { status: 'failed', duration: Date.now() - startedAt, error: message });
          return { ok: false as const, nodeId: node.id, message };
        }
      })
    );

    await saving.catch(() => {});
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
