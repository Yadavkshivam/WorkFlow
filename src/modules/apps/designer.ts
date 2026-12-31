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
// replaced by placeholders with a number of their own, and put back after: also
// when the model moved them to another step, but only for the same server, so
// that no key is ever sent to another one.
type HiddenValues = Map<string, { value: string; nodeId: string; server: string }>;

const PLACEHOLDER = /\[hidden-\d+\]/g;
const serverOf = (url: unknown) => String(url ?? '').match(/^\s*(?:https?:\/\/)?(?:[^@/?#]*@)?([^/?#]*)/i)![1].toLowerCase();

const TOKEN = /(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}/g;

function hideIn(text: unknown, keep: (value: string) => string, mode: 'url' | 'body') {
  if (typeof text !== 'string' || !text) return text;
  const hide = (value: string) => keep(value); // replace() gives more arguments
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
      const data = (node.data ?? {}) as Record<string, unknown>;
      const keep = (value: string) => {
        const placeholder = `[hidden-${hidden.size + 1}]`;
        hidden.set(placeholder, { value, nodeId: node.id, server: serverOf(data.url) });
        return placeholder;
      };
      return {
        ...node,
        data: { ...data, headers: redactHeaders(data.headers), url: hideIn(data.url, keep, 'url'), body: hideIn(data.body, keep, 'body') },
      };
    }
    return node;
  });
}

// Puts back URL and body values the model kept as placeholders. One that can't
// be put back would be saved as the address: then nothing is changed at all.
function restoreHidden(nodes: Node[], hidden: HiddenValues) {
  const warnings: string[] = [];
  const restored = nodes.map((node) => {
    if (node.type !== 'httpNode') return node;
    const data = (node.data ?? {}) as Record<string, unknown>;
    const server = serverOf(data.url);
    const used = new Set<string>();
    const put = (value: unknown) =>
      typeof value === 'string'
        ? value.replace(PLACEHOLDER, (placeholder) => {
            const kept = hidden.get(placeholder);
            if (!kept || kept.server !== server) {
              throw new InputError('The AI mixed up a web address in this workflow, so nothing was changed. Say it in other words, or change that step in the advanced editor.');
            }
            used.add(placeholder);
            return kept.value;
          })
        : value;
    const next = { ...node, data: { ...data, url: put(data.url), body: put(data.body) } };
    if ([...hidden].some(([placeholder, { nodeId }]) => nodeId === node.id && !used.has(placeholder))) {
      warnings.push(`The address or text that "${String(data.label ?? 'HTTP')}" sends was changed. Check it before you use it.`);
    }
    return next;
  });
  return { nodes: restored, warnings };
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
  const restored = modify ? restoreHidden(restoreHeaders(built.nodes, input.nodes), hidden) : { nodes: built.nodes, warnings: [] };
  const publishProblems = checkWorkflowForPublish(built.nodes, built.edges).errors.map((error) => `Before publishing: ${error}`);

  return {
    nodes: restored.nodes,
    edges: built.edges,
    summary: built.summary,
    name: built.name,
    warnings: [...new Set([...built.warnings, ...restored.warnings, ...publishProblems])],
  };
}
