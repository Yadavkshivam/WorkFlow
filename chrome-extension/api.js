// Talks to the NextFlow public API with the key of this connection, or a
// workspace API key (nfk_...).
// Every failure is an ApiError that says, in plain words, what is wrong, and
// whether asking again later can help (`retry`).

const GET_TIMEOUT_MS = 30_000;
// Longer than the 60 seconds the server may take to start a run.
const POST_TIMEOUT_MS = 90_000;
// The server refuses larger requests.
export const MAX_REQUEST_BYTES = 6_000_000;

export class ApiError extends Error {
  // kind: offline | unreachable | not-nextflow | auth | gone | limit | busy | server | invalid
  constructor(message, { kind, retry = false, retryAfterMs, fieldErrors } = {}) {
    super(message);
    Object.assign(this, { kind, retry, retryAfterMs, fieldErrors });
  }
}

// "https://app.example.com/anything" -> "https://app.example.com"
// "app.example.com" is fine too.
export function normalizeBaseUrl(value) {
  const text = String(value).trim();
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `${/^(localhost|127\.0\.0\.1)\b/.test(text) ? 'http' : 'https'}://${text}`);
    if (url.hostname.includes('%')) throw new Error('not a host name'); // Chrome accepts spaces
  } catch {
    throw new Error('Enter the full address, e.g. https://nextflow.example.com');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Use an http or https address.');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol === 'http:' && !local) throw new Error('Use https (plain http is only allowed for localhost).');
  return url.origin;
}

function errorFor(response, data, { baseUrl, person }) {
  const { status } = response;
  const said = typeof data?.error === 'string' ? data.error : '';
  // NextFlow's own error means the work was not done. Anything else (a gateway
  // that gave up waiting, say) leaves that open.
  if (status >= 500) return new ApiError('NextFlow is having a problem right now.', { kind: said ? 'server' : 'unreachable', retry: true });
  // Without NextFlow's own error text the answer came from something in
  // between: a Wi-Fi sign-in page, a proxy, or simply another website.
  if (!said) return new ApiError(`${baseUrl} answered, but not like NextFlow does. Check the address in the settings.`, { kind: 'not-nextflow', retry: true });
  if (status === 401 && person) return new ApiError('This Chrome is not connected to NextFlow any more. Connect again.', { kind: 'auth' });
  if (status === 401) return new ApiError('NextFlow did not accept the API key. It may have been revoked. Add a new one in the settings.', { kind: 'auth' });
  // A start with the same Idempotency-Key is still being worked on.
  if (status === 409) return new ApiError('NextFlow is still starting it.', { kind: 'busy', retry: true });
  if (status === 429) {
    const seconds = Number(response.headers.get('Retry-After'));
    return new ApiError('Too many requests in a short time.', { kind: 'busy', retry: true, retryAfterMs: seconds > 0 ? seconds * 1000 : 15_000 });
  }
  if (status === 402) return new ApiError(`Limit reached. ${said}`, { kind: 'limit' });
  if (status === 404) return new ApiError(said, { kind: 'gone' });
  if (status === 413) return new ApiError('The files are too big together. Use smaller ones.', { kind: 'invalid' });
  return new ApiError(said, { kind: 'invalid', fieldErrors: data.fieldErrors });
}

async function request(settings, path, { method = 'GET', headers, body, timeout = method === 'GET' ? GET_TIMEOUT_MS : POST_TIMEOUT_MS } = {}) {
  const { baseUrl, apiKey } = settings;
  let response;
  let data;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), ...headers },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(timeout),
    });
    data = JSON.parse(await response.text());
  } catch (error) {
    // An answer that isn't JSON is judged below, by its status.
    if (!(error instanceof SyntaxError)) {
      if (!navigator.onLine) throw new ApiError('There is no internet connection.', { kind: 'offline', retry: true });
      throw new ApiError(`Could not reach ${baseUrl}. Check your connection, and the address in the settings.`, { kind: 'unreachable', retry: true });
    }
  }
  if (!response.ok || !data || typeof data !== 'object') throw errorFor(response, data, settings);
  return data;
}

const notNextFlow = (settings) => errorFor({ status: 200 }, null, settings);
const json = (value) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });

// The last step of connecting: { key, workspace, account }.
export async function exchangeCode(baseUrl, proof) {
  const settings = { baseUrl };
  const connection = await request(settings, '/api/public/extension/token', json(proof));
  if (typeof connection.key !== 'string') throw notNextFlow(settings);
  return connection;
}

// Makes NextFlow forget this connection.
export const endConnection = (settings) => request(settings, '/api/public/extension/disconnect', { ...json({}), timeout: 10_000 });

export async function listApps(settings) {
  const { apps } = await request(settings, '/api/public/apps');
  if (!Array.isArray(apps)) throw notNextFlow(settings);
  return apps;
}

// `body` is the exact text to send. Repeating a start needs the same key and
// the same text, letter for letter, to be recognised as a repeat.
export async function startRun(settings, slug, { key, body }) {
  const { runId } = await request(settings, `/api/public/apps/${encodeURIComponent(slug)}/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body,
  });
  if (typeof runId !== 'string') throw notNextFlow(settings);
  return runId;
}

export async function getRun(settings, runId) {
  const run = await request(settings, `/api/public/apps/runs/${encodeURIComponent(runId)}`);
  if (typeof run.status !== 'string') throw notNextFlow(settings);
  return run;
}
