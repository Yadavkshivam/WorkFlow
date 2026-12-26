// Talks to the NextFlow public API with a workspace API key (nfk_...).
// The key and server address live in chrome.storage.local on this computer only.

export async function getSettings() {
  const { baseUrl = '', apiKey = '' } = await chrome.storage.local.get(['baseUrl', 'apiKey']);
  return { baseUrl, apiKey };
}

export async function saveSettings(baseUrl, apiKey) {
  await chrome.storage.local.set({ baseUrl, apiKey });
}

// "https://app.example.com/anything" -> "https://app.example.com"
export function normalizeBaseUrl(value) {
  const url = new URL(String(value).trim());
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Use an http or https address.');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol === 'http:' && !local) throw new Error('Use https (plain http is only allowed for localhost).');
  return url.origin;
}

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request(path, { method = 'GET', body, settings } = {}) {
  const { baseUrl, apiKey } = settings ?? (await getSettings());
  if (!baseUrl || !apiKey) throw new ApiError('Add your NextFlow address and API key in the settings.', 0);
  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(`Could not reach ${baseUrl}. Check the address and that the extension may access it.`, 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      response.status === 401
        ? 'The API key was not accepted. Check it in the settings.'
        : response.status === 429
          ? 'Too many requests. Wait a minute and try again.'
          : data.error || `NextFlow answered ${response.status}.`;
    throw new ApiError(message, response.status, data);
  }
  return data;
}

export async function listApps(settings) {
  return (await request('/api/public/apps', { settings })).apps ?? [];
}

export async function startRun(slug, inputs) {
  return request(`/api/public/apps/${encodeURIComponent(slug)}/runs`, { method: 'POST', body: { inputs } });
}

export async function getRun(runId) {
  return request(`/api/public/apps/runs/${encodeURIComponent(runId)}`);
}

// Checks the run until it finishes, pauses for review or the wait runs out.
export async function waitForRun(runId, { onUpdate, timeoutMs = 5 * 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let delay = 1000;
  for (;;) {
    const run = await getRun(runId);
    onUpdate?.(run);
    if (run.status !== 'running' || Date.now() > deadline) return run;
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 1.5, 5000);
  }
}
