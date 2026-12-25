'use server';

import type { Edge, Node } from '@xyflow/react';
import { z } from 'zod';
import { db } from '@/lib/db';
import { requireWorkspace } from '@/lib/auth/workspace';
import { actionError } from '@/lib/action-result';
import { InputError, NotFoundError } from '@/lib/errors';
import { rateLimit } from '@/lib/rate-limit';
import { incrementUsage } from '@/lib/usage';
import { assertWithinQuota } from '@/modules/billing/quota';
import { workflowEdgeSchema, workflowNodeSchema } from '@/lib/workflow-schema';
import { DEFAULT_INPUTS_ID, graphToSpec, specToGraph } from '@/modules/apps/assistant-spec';
import { checkWorkflowForPublish } from '@/modules/apps/graph';
import { getWorkflowAssistant } from '@/integrations/ai/workflow-assistant';
import { ExtractionError } from '@/integrations/ai/invoice-extractor';
import { dataFields, nodeData } from '@/lib/execution/node-data';

const assistSchema = z.object({
  request: z.string().trim().min(3, 'Describe what the workflow should do.').max(4_000, 'Keep the request under 4,000 characters.'),
  mode: z.enum(['create', 'modify']),
  nodes: z.array(workflowNodeSchema).max(200),
  edges: z.array(workflowEdgeSchema).max(500),
  history: z.array(z.string().max(4_000)).max(10).default([]),
});

export type AssistResult = {
  nodes: Node[];
  edges: Edge[];
  summary: string;
  name: string;
  warnings: string[];
};

const HIDDEN = '[hidden]';

// "Name: value" header lines with every value replaced, so API keys and
// tokens in HTTP steps are not sent to the model.
function redactHeaders(headers: unknown) {
  if (typeof headers !== 'string') return headers;
  return headers
    .split('\n')
    .map((line) => {
      const colon = line.indexOf(':');
      return colon > 0 ? `${line.slice(0, colon).trim()}: ${HIDDEN}` : line;
    })
    .join('\n');
}

// Values typed on the canvas (test inputs, images, HTTP header values) never go to the model.
function forModel(nodes: Node[]) {
  return nodes.map((node) => {
    if (node.type === 'requestInputs') {
      return { ...node, data: { ...node.data, fields: dataFields(node.data).map((field) => ({ ...field, value: '' })) } };
    }
    if (node.type === 'httpNode') return { ...node, data: { ...node.data, headers: redactHeaders(nodeData(node).headers) } };
    return node;
  });
}

// Puts the real header values back where the model kept a hidden one.
function restoreHeaders(nodes: Node[], previous: Node[]) {
  return nodes.map((node) => {
    const headers = nodeData(node).headers;
    const before = previous.find((item) => item.id === node.id && item.type === 'httpNode');
    if (node.type !== 'httpNode' || typeof headers !== 'string' || !before) return node;
    const values = new Map<string, string>();
    for (const line of String(nodeData(before).headers ?? '').split('\n')) {
      const colon = line.indexOf(':');
      if (colon > 0) values.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
    const restored = headers
      .split('\n')
      .map((line) => {
        const colon = line.indexOf(':');
        if (colon <= 0 || line.slice(colon + 1).trim() !== HIDDEN) return line;
        const name = line.slice(0, colon).trim();
        const value = values.get(name.toLowerCase());
        return value === undefined ? line : `${name}: ${value}`;
      })
      .join('\n');
    return { ...node, data: { ...node.data, headers: restored } };
  });
}

// Designs a workflow (or changes the current one) from a plain-language
// request. Nothing is saved here: the canvas shows the result and the user
// applies it, after which the normal autosave stores it.
export async function assistWorkflow(workflowId: string, input: z.input<typeof assistSchema>) {
  try {
    const { userId, workspace } = await requireWorkspace('OPERATOR');
    const parsed = assistSchema.parse(input);

    const workflow = await db.workflow.findFirst({ where: { id: workflowId, workspaceId: workspace.id }, select: { id: true, name: true } });
    if (!workflow) throw new NotFoundError('Workflow not found.');

    const limit = await rateLimit('workflow-assistant', `${workspace.id}:${userId}`, 20, 600);
    if (!limit.allowed) throw new InputError(`Too many assistant requests. Try again in ${Math.ceil(limit.resetSeconds / 60)} minutes.`);
    await assertWithinQuota(workspace.id, 'aiCalls');

    const currentNodes = parsed.nodes as Node[];
    const currentEdges = parsed.edges as Edge[];
    const current = parsed.mode === 'modify' ? graphToSpec(forModel(currentNodes), currentEdges, workflow.name) : null;

    const { spec, tokens } = await getWorkflowAssistant().design({ request: parsed.request, current, history: parsed.history });
    await incrementUsage(workspace.id, { aiCalls: 1, tokens });

    // "Start over" keeps only the form and result nodes (their ids and places).
    const base = parsed.mode === 'modify' ? currentNodes : currentNodes.filter((node) => node.type === 'requestInputs' || node.type === 'responseNode');
    const built = specToGraph(spec, base, parsed.mode === 'modify' ? currentEdges : []);
    if (!built.nodes.some((node) => node.id === DEFAULT_INPUTS_ID || node.type === 'requestInputs')) {
      throw new InputError('The assistant did not produce a form. Try describing the inputs.');
    }
    const publishProblems = checkWorkflowForPublish(built.nodes, built.edges).errors.map((error) => `Before publishing: ${error}`);

    const result: AssistResult = {
      nodes: parsed.mode === 'modify' ? restoreHeaders(built.nodes, currentNodes) : built.nodes,
      edges: built.edges,
      summary: built.summary,
      name: built.name,
      warnings: [...new Set([...built.warnings, ...publishProblems])],
    };
    return { ok: true as const, data: result };
  } catch (error) {
    // AI errors carry user-safe messages (bad key, busy, refused).
    if (error instanceof ExtractionError) return { ok: false as const, error: error.message };
    return actionError(error, 'Workflow assistant failed');
  }
}
