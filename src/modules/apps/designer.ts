import 'server-only';
import type { Edge, Node } from '@xyflow/react';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { InputError } from '@/lib/errors';
import { rateLimit } from '@/lib/rate-limit';
import { incrementUsage } from '@/lib/usage';
import { assertWithinQuota } from '@/modules/billing/quota';
import { DEFAULT_INPUTS_ID, graphToSpec, specToGraph } from './assistant-spec';
import { checkWorkflowForPublish } from './graph';
import { getWorkflowAssistant } from '@/integrations/ai/workflow-assistant';
import { dataFields, nodeData } from '@/lib/execution/node-data';

// Turns a plain-language request into a workflow graph. Shared by the canvas
// assistant and the guided "Create" screen, so both build the same workflows
// and hide the same secrets from the model.

export type DesignResult = {
  nodes: Node[];
  edges: Edge[];
  summary: string;
  name: string;
  warnings: string[];
};

export type DesignInput = {
  name: string;
  request: string;
  mode: 'create' | 'modify';
  nodes: Node[];
  edges: Edge[];
  history?: string[];
  /** The person sees only the form and the result, never the canvas. */
  guided?: boolean;
  /** What the last practice run took in and returned, for "that's wrong" requests. */
  lastRun?: string;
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

// Query values and token-like text in an HTTP step's URL and body are
// replaced by numbered placeholders, kept here per node, and put back after.
type HiddenValues = Map<string, Map<string, string>>;

const TOKEN = /(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}/g;

function hideIn(text: unknown, store: Map<string, string>, mode: 'url' | 'body') {
  if (typeof text !== 'string' || !text) return text;
  const hide = (value: string) => {
    const placeholder = `[hidden-${store.size + 1}]`;
    store.set(placeholder, value);
    return placeholder;
  };
  // Up to the "?" of an address comes its path, which is the key of many webhooks.
  let inPath = mode === 'url';
  const hideInUrl = (part: string, first: boolean) => {
    let [, server, rest] = first ? part.match(/^(\s*(?:https?:\/\/)?[^/?#]*)([\s\S]*)$/i)! : ['', '', part];
    server = server.replace(/^(\s*https?:\/\/)([^@]+)@/i, (_match, scheme: string, login: string) => `${scheme}${hide(login)}@`);
    if (inPath) {
      const end = rest.search(/[?#]/);
      const path = end < 0 ? rest : rest.slice(0, end);
      if (end >= 0) inPath = false;
      rest = path.replace(/[^/]+/g, hide) + rest.slice(path.length);
    }
    return server + rest.replace(/([?&][^=&#]+=)([^&#]+)/g, (_match, key: string, value: string) => `${key}${hide(value)}`);
  };
  // {{references}} stay readable so the model can still change them.
  return text
    .split(/(\{\{[^}]*\}\})/)
    .map((part, index) => {
      if (part.startsWith('{{')) return part;
      if (mode === 'url') return hideInUrl(part, index === 0);
      return part.replace(TOKEN, (value) => hide(value));
    })
    .join('');
}

// Values typed on the canvas (test inputs, images, HTTP header values, the path
// and query values of addresses, keys in bodies) never go to the model.
function forModel(nodes: Node[], hidden: HiddenValues) {
  return nodes.map((node) => {
    if (node.type === 'requestInputs') {
      return { ...node, data: { ...node.data, fields: dataFields(node.data).map((field) => ({ ...field, value: '' })) } };
    }
    if (node.type === 'httpNode') {
      const store = new Map<string, string>();
      hidden.set(node.id, store);
      const data = (node.data ?? {}) as Record<string, unknown>;
      return {
        ...node,
        data: { ...data, headers: redactHeaders(data.headers), url: hideIn(data.url, store, 'url'), body: hideIn(data.body, store, 'body') },
      };
    }
    return node;
  });
}

// Puts back URL and body values the model kept as placeholders.
function restoreHidden(nodes: Node[], hidden: HiddenValues) {
  return nodes.map((node) => {
    const store = hidden.get(node.id);
    if (node.type !== 'httpNode' || !store || store.size === 0) return node;
    const data = (node.data ?? {}) as Record<string, unknown>;
    const put = (value: unknown) =>
      typeof value === 'string' ? value.replace(/\[hidden-\d+\]/g, (placeholder) => store.get(placeholder) ?? placeholder) : value;
    return { ...node, data: { ...data, url: put(data.url), body: put(data.body) } };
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

// Nothing is saved here; the caller decides what to do with the graph.
export async function designWorkflow(ctx: WorkspaceContext, input: DesignInput): Promise<DesignResult> {
  const limit = await rateLimit('workflow-assistant', `${ctx.workspace.id}:${ctx.userId}`, 20, 600);
  if (!limit.allowed) throw new InputError(`Too many assistant requests. Try again in ${Math.ceil(limit.resetSeconds / 60)} minutes.`);
  await assertWithinQuota(ctx.workspace.id, 'aiCalls');

  const modify = input.mode === 'modify';
  const hidden: HiddenValues = new Map();
  const current = modify ? graphToSpec(forModel(input.nodes, hidden), input.edges, input.name) : null;

  const { spec, tokens } = await getWorkflowAssistant().design({
    request: input.request,
    current,
    history: input.history ?? [],
    guided: input.guided,
    lastRun: input.lastRun,
  });
  await incrementUsage(ctx.workspace.id, { aiCalls: 1, tokens });

  // "Start over" keeps only the form and result nodes (their ids and places).
  const base = modify ? input.nodes : input.nodes.filter((node) => node.type === 'requestInputs' || node.type === 'responseNode');
  const built = specToGraph(spec, base, modify ? input.edges : []);
  if (!built.nodes.some((node) => node.id === DEFAULT_INPUTS_ID || node.type === 'requestInputs')) {
    throw new InputError('The assistant did not produce a form. Try describing the inputs.');
  }
  const publishProblems = checkWorkflowForPublish(built.nodes, built.edges).errors.map((error) => `Before publishing: ${error}`);

  return {
    nodes: modify ? restoreHidden(restoreHeaders(built.nodes, input.nodes), hidden) : built.nodes,
    edges: built.edges,
    summary: built.summary,
    name: built.name,
    warnings: [...new Set([...built.warnings, ...publishProblems])],
  };
}
