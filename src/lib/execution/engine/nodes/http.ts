import { registerNodeExecutor } from '../registry';
import { getIncomingInputs } from '../graph';
import { interpolateHeaderLines, interpolateJson, interpolateUrl, templateValuesFor, interpolate } from '../values';

// HTTP request: calls an outside API. Private and local addresses are refused.
registerNodeExecutor('httpNode', async ({ node, edges, outputs, inputs, scope, runtime }) => {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const { valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  const values = templateValuesFor(valuesBySourceHandle, inputs, scope);
  const method = String(data.method ?? 'GET').toUpperCase();
  const request = {
    method,
    url: interpolateUrl(String(data.url ?? ''), values).trim(),
    headers: /^\s*\{/.test(String(data.headers ?? '')) ? interpolateJson(String(data.headers ?? ''), values) : interpolateHeaderLines(String(data.headers ?? ''), values),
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
