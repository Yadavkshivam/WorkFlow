import { registerNodeExecutor } from '../registry';
import { getIncomingInputs } from '../graph';
import { interpolate, interpolateJson, templateValuesFor } from '../values';

// Form, API and MCP callers supply these values, so they must not change the
// request's shape: a value in a header stays on one line, and a value in the
// URL is URL-encoded. Only a reference at the very start is left as it is, so
// "{{base_url}}/users/{{id}}" still works with a whole URL in base_url.
const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ');

export function interpolateUrl(template: string, values: Record<string, unknown>) {
  return interpolate(template, values, (text, offset) => (offset === 0 ? oneLine(text) : encodeURIComponent(text)));
}

// HTTP request: calls an outside API. Private and local addresses are refused.
registerNodeExecutor('httpNode', async ({ node, edges, outputs, inputs, scope, runtime }) => {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const { valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  const values = templateValuesFor(valuesBySourceHandle, inputs, scope);
  const method = String(data.method ?? 'GET').toUpperCase();
  const request = {
    method,
    url: interpolateUrl(String(data.url ?? ''), values).trim(),
    headers: /^\s*\{/.test(String(data.headers ?? '')) ? interpolateJson(String(data.headers ?? ''), values) : interpolate(String(data.headers ?? ''), values, oneLine),
    body:
      method === 'GET' || method === 'DELETE'
        ? ''
        : /^\s*[[{]/.test(String(data.body ?? ''))
          ? interpolateJson(String(data.body ?? ''), values)
          : interpolate(String(data.body ?? ''), values),
  };
  if (runtime?.mode === 'test' && method !== 'GET') {
    const skipped = { status: 0, body: `Skipped ${method} in a test run.` };
    return { output: skipped.body, Response: skipped.body, Status: 0, result: skipped };
  }
  const { performHttpRequest } = await import('../../http-node');
  const response = await performHttpRequest(request);
  return { output: response.body, Response: response.body, Status: response.status, result: response.body };
});
