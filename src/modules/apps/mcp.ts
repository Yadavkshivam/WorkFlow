import 'server-only';
import { db } from '@/lib/db';
import { rateLimit } from '@/lib/rate-limit';
import type { PublishedField } from './fields';
import { parseInputSchema } from './graph';
import { getAppRun, startAppRunAs } from './service';
import { asRecord } from '@/lib/execution/node-data';

// A minimal MCP server (JSON-RPC over Streamable HTTP, JSON responses only).
// Every app with "Expose to AI" turned on becomes a tool; get_app_run fetches
// the result of a run that took longer than the wait below.

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const WAIT_MS = 40_000;

type JsonRpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: { protocolVersion?: unknown; name?: unknown; arguments?: unknown } };

export type McpAuth = { workspaceId: string; actorId: string; keyId: string };

// wait: false returns a started run's id at once (used for batches, so one
// request cannot hold many long waits open).
export type McpOptions = { wait?: boolean };

export function toolName(slug: string) {
  return `run_${slug.replace(/[^A-Za-z0-9_]/g, '_')}`.slice(0, 64);
}

export function jsonSchemaForFields(fields: PublishedField[]) {
  const properties: Record<string, unknown> = {};
  for (const field of fields) {
    const description = [field.label, field.helpText].filter(Boolean).join('. ');
    switch (field.type) {
      case 'number':
        properties[field.name] = { type: 'number', description };
        break;
      case 'checkbox':
        properties[field.name] = { type: 'boolean', description };
        break;
      case 'list':
        properties[field.name] = { type: 'array', items: { type: 'string' }, description };
        break;
      case 'dropdown':
        properties[field.name] = { type: 'string', enum: field.options ?? [], description };
        break;
      case 'date':
        properties[field.name] = { type: 'string', format: 'date', description: `${description} (YYYY-MM-DD)` };
        break;
      case 'image':
        properties[field.name] = { type: 'string', description: `${description} (image as a data: URL)` };
        break;
      case 'file':
        properties[field.name] = { type: 'string', description: `${description} (text, or a PDF as a data: URL)` };
        break;
      default:
        properties[field.name] = { type: 'string', description };
    }
  }
  return {
    type: 'object',
    properties,
    required: fields.filter((field) => field.required && field.type !== 'checkbox').map((field) => field.name),
    additionalProperties: false,
  };
}

async function mcpApps(workspaceId: string) {
  const apps = await db.workflowApp.findMany({
    where: { workspaceId, isActive: true, mcpEnabled: true, currentVersionId: { not: null } },
    orderBy: { sidebarOrder: 'asc' },
    select: { id: true, slug: true, name: true, description: true, currentVersion: { select: { inputSchema: true } } },
  });
  return apps.map((app) => ({ ...app, tool: toolName(app.slug), fields: parseInputSchema(app.currentVersion?.inputSchema) }));
}

const textResult = (value: unknown, isError = false) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

async function waitForRun(workspaceId: string, runId: string) {
  const deadline = Date.now() + WAIT_MS;
  let run = await getAppRun(workspaceId, runId);
  let delay = 500;
  while (run && run.status === 'running' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 4_000);
    run = await getAppRun(workspaceId, runId);
  }
  return run;
}

function runSummary(run: NonNullable<Awaited<ReturnType<typeof getAppRun>>>) {
  if (run.status === 'success') return { run_id: run.id, status: 'success', result: run.result };
  if (run.status === 'waiting') {
    return {
      run_id: run.id,
      status: 'waiting_for_review',
      message: 'A person must approve a step in NextFlow before this run continues. Call get_app_run later with this run_id.',
      reviews: run.reviews.map((review) => review.title),
    };
  }
  if (run.status === 'failed') return { run_id: run.id, status: 'failed', error: run.error };
  return { run_id: run.id, status: 'running', message: 'Still running. Call get_app_run with this run_id in a little while.' };
}

async function callTool(auth: McpAuth, name: string, args: unknown, options: McpOptions) {
  const { workspaceId, actorId } = auth;
  if (name === 'get_app_run') {
    const runIdArg = asRecord(args).run_id;
    const runId = typeof runIdArg === 'string' ? runIdArg : '';
    // Only runs of apps exposed to AI: a form or API-only app's runs stay private.
    const run = runId ? await getAppRun(workspaceId, runId, { exposedVia: 'mcpEnabled' }) : null;
    return run ? textResult(runSummary(run)) : textResult('Run not found.', true);
  }

  const app = (await mcpApps(workspaceId)).find((item) => item.tool === name);
  if (!app) return textResult(`Unknown tool "${name}".`, true);

  // Every run counts against the key's limit, also inside a batch.
  const limit = await rateLimit('mcp-run', auth.keyId, 30, 60);
  if (!limit.allowed) return textResult(`Too many runs. Try again in ${limit.resetSeconds} seconds.`, true);

  const outcome = await startAppRunAs({ workspaceId, actorId, appId: app.id, submitted: args ?? {}, source: 'mcp', require: 'mcpEnabled' });
  if (!outcome.ok) return textResult({ error: 'Some inputs are not valid.', fieldErrors: outcome.fieldErrors }, true);

  if (options.wait === false) {
    return textResult({ run_id: outcome.runId, status: 'running', message: 'Started. Call get_app_run with this run_id for the result.' });
  }
  const run = await waitForRun(workspaceId, outcome.runId);
  if (!run) return textResult('The run could not be found.', true);
  return textResult(runSummary(run), run.status === 'failed');
}

// Returns the JSON-RPC response, or null for notifications (HTTP 202).
export async function handleMcpMessage(message: JsonRpcRequest, auth: McpAuth, options: McpOptions = {}) {
  const id = message.id ?? null;
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  const fail = (code: number, text: string) => ({ jsonrpc: '2.0', id, error: { code, message: text } });

  if (message.id === undefined || message.id === null) return null; // notification

  switch (message.method) {
    case 'initialize': {
      const requested = message.params?.protocolVersion;
      return reply({
        protocolVersion: typeof requested === 'string' && PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'nextflow-apps', version: '1.0.0' },
        instructions: 'Each tool runs a NextFlow app (a published workflow) and returns its result. Some apps pause for human review; use get_app_run to check on them later.',
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list': {
      const apps = await mcpApps(auth.workspaceId);
      return reply({
        tools: [
          ...apps.map((app) => ({
            name: app.tool,
            title: app.name,
            description: app.description || `Runs the NextFlow app "${app.name}".`,
            inputSchema: jsonSchemaForFields(app.fields),
          })),
          {
            name: 'get_app_run',
            title: 'Get app run',
            description: 'Returns the status and result of an app run started earlier.',
            inputSchema: { type: 'object', properties: { run_id: { type: 'string' } }, required: ['run_id'], additionalProperties: false },
          },
        ],
      });
    }
    case 'tools/call': {
      const name = String(message.params?.name ?? '');
      try {
        return reply(await callTool(auth, name, message.params?.arguments, options));
      } catch (error) {
        console.error('MCP tool call failed', error);
        return fail(-32603, 'The tool call failed. Try again later.');
      }
    }
    default:
      return fail(-32601, `Method not found: ${message.method}`);
  }
}
