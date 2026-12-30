import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const KEY = 'nfk_test_key';
/** What a person's own connection gets, as opposed to the workspace API key above. */
export const PERSON_KEY = 'nfk_person_key';

export type Field = { id: string; name: string; label: string; type: string; required: boolean; options?: string[]; placeholder?: string; helpText?: string };
export type Tool = { slug: string; name: string; description: string; icon: string; version: number; fields: Field[] };
export type Run = { id: string; slug: string; key: string | null; inputs: Record<string, unknown>; status: string; result: unknown; error: string | null; waitingFor: string[] };

export const field = (name: string, type: string, more: Partial<Field> = {}): Field => ({ id: name, name, label: name[0].toUpperCase() + name.slice(1), type, required: false, ...more });
export const tool = (name: string, fields: Field[], more: Partial<Tool> = {}): Tool => ({
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  description: `${name} description`,
  icon: 'sparkles',
  version: 1,
  fields,
  ...more,
});

export const REWRITER = tool('Rewriter', [
  field('style', 'text'),
  field('paragraph', 'long_text', { required: true, helpText: 'Any language works.' }),
]);

type Answer = { status: number; body: unknown; headers?: Record<string, string> };
type Reaction = Answer | 'drop' | 'drop-after' | null;
type Hook = (req: http.IncomingMessage) => Reaction | Promise<Reaction>;

/** Behaves like the public API of NextFlow (src/app/api/public/apps), including its Idempotency-Key rules. */
export class FakeNextFlow {
  tools: Tool[] = [REWRITER];
  runs: Run[] = [];
  key = KEY;
  /** Connections of people that are still valid. */
  personKeys = [PERSON_KEY];
  /** What people wrote down in the address when they came to connect. */
  connecting: Record<string, string>[] = [];
  device = '';
  private codes = new Map<string, string>();
  requests: string[] = [];
  /** Ordinary web pages by path. 127.0.0.1 and localhost are two websites to Chrome. */
  pages: Record<string, string> = {};
  /** Pictures by path. Like on most websites, other websites may show them but not read them. */
  pictures: Record<string, { type: string; body: Buffer; headers?: Record<string, string> }> = {};
  /** What a new run looks like. The default is done at once. */
  nextRun: Partial<Run> = { status: 'success', result: { rewritten: 'Better text' } };
  /** Gets every request first: answer it, drop it, or do the work and drop the answer. */
  hook: Hook = () => null;
  private answers = new Map<string, { body: string; answer: Answer }>();
  private server = http.createServer((req, res) => void this.handle(req, res));

  async listen(port = 0) {
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    return this.port;
  }
  get port() {
    return (this.server.address() as AddressInfo).port;
  }
  /** The same server under another name, so another website. */
  get otherSite() {
    return `http://localhost:${this.port}`;
  }
  get url() {
    return `http://127.0.0.1:${this.port}`;
  }
  async close() {
    if (!this.server.listening) return;
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }
  posts() {
    return this.requests.filter((line) => line.startsWith('POST')).length;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const page = this.pages[req.url ?? ''];
    if (page !== undefined) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return void res.end(page);
    }
    const picture = this.pictures[req.url ?? ''];
    if (picture) {
      this.requests.push(`PICTURE ${req.url}`);
      res.writeHead(200, { 'Content-Type': picture.type, ...picture.headers });
      return void res.end(picture.body);
    }
    // The shipped extension has no access to this address (nobody can press
    // Allow in a test), so it is let in the way browsers let websites in.
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type, idempotency-key' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      return void res.end();
    }
    if (req.url?.startsWith('/connect/chrome?')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return void res.end(this.connectPage(new URL(req.url, this.url).searchParams));
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    this.requests.push(`${req.method} ${req.url}`);
    const early = await this.hook(req);
    if (early === 'drop') return void req.socket.destroy();
    const answer = early && early !== 'drop-after' ? early : this.answer(req, body);
    if (early === 'drop-after') return void req.socket.destroy();
    res.writeHead(answer.status, { 'Content-Type': 'application/json', ...cors, ...answer.headers });
    res.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
  }

  /** The page of the website where the person presses Connect. */
  private connectPage(asked: URLSearchParams) {
    this.connecting.push(Object.fromEntries(asked));
    const code = `code-${this.connecting.length}`;
    this.codes.set(code, asked.get('code_challenge')!);
    const back = (answer: Record<string, string>) => `${asked.get('redirect_uri')}?${new URLSearchParams(answer)}`;
    const state = asked.get('state')!;
    return `<!doctype html><title>Connect</title>
      <a id="connect" href="${back({ code, state })}">Connect</a>
      <a id="cancel" href="${back({ error: 'access_denied', state })}">Cancel</a>
      <a id="forged" href="${back({ code, state: 'something-else' })}">Forged</a>`;
  }

  private answer(req: http.IncomingMessage, body: string): Answer {
    const url = req.url ?? '';
    if (url === '/api/public/extension/token') {
      const { code, verifier, device } = JSON.parse(body);
      const challenge = this.codes.get(code);
      this.codes.delete(code);
      if (challenge !== createHash('sha256').update(verifier).digest('base64url')) return { status: 400, body: { error: 'This connection request is no longer valid. Press Connect again.' } };
      this.device = device;
      const key = `${PERSON_KEY}_${this.connecting.length}`;
      this.personKeys.push(key);
      return { status: 200, body: { key, workspace: 'Acme Ltd', account: 'ann@example.com' } };
    }
    const key = req.headers.authorization?.replace('Bearer ', '') ?? '';
    const isPerson = this.personKeys.includes(key);
    if (!isPerson && key !== this.key) return { status: 401, body: { error: 'Invalid or missing API key' } };
    if (url === '/api/public/extension/disconnect') {
      if (!isPerson) return { status: 403, body: { error: 'An API key is revoked in NextFlow, not from here.' } };
      this.personKeys = this.personKeys.filter((item) => item !== key);
      return { status: 200, body: { disconnected: true } };
    }
    if (url === '/api/public/apps') return { status: 200, body: { apps: this.tools } };

    const status = url.match(/^\/api\/public\/apps\/runs\/([^/]+)$/);
    if (status) {
      const run = this.runs.find((item) => item.id === status[1]);
      if (!run) return { status: 404, body: { error: 'Run not found' } };
      return { status: 200, body: { runId: run.id, status: run.status, result: run.status === 'success' ? run.result : null, error: run.error, waitingFor: run.waitingFor } };
    }

    const start = url.match(/^\/api\/public\/apps\/([^/]+)\/runs$/);
    if (start && req.method === 'POST') {
      const slug = decodeURIComponent(start[1]);
      const app = this.tools.find((item) => item.slug === slug);
      if (!app) return { status: 404, body: { error: 'App not found or API access is off' } };
      const key = (req.headers['idempotency-key'] as string | undefined) ?? null;
      const seen = key ? this.answers.get(`${slug} ${key}`) : undefined;
      if (seen) return seen.body === body ? seen.answer : { status: 422, body: { error: 'This Idempotency-Key was already used with a different request body.' } };
      const { inputs } = JSON.parse(body);
      const missing = app.fields.filter((item) => item.required && item.type !== 'checkbox' && !String(inputs[item.name] ?? '').trim());
      const refused = Object.fromEntries([...missing.map((item) => [item.name, 'This field is required.']), ...Object.entries(inputs).filter(([, value]) => value === 'REFUSE').map(([name]) => [name, 'NextFlow refused this.'])]);
      let answer: Answer;
      if (Object.keys(refused).length > 0) answer = { status: 422, body: { error: 'Some fields are invalid', fieldErrors: refused } };
      else {
        const run: Run = { id: `run_${this.runs.length + 1}`, slug, key, inputs, status: 'running', result: null, error: null, waitingFor: [], ...this.nextRun };
        this.runs.push(run);
        answer = { status: 202, body: { runId: run.id, statusUrl: '' } };
      }
      if (key) this.answers.set(`${slug} ${key}`, { body, answer });
      return answer;
    }
    return { status: 404, body: '<!doctype html><h1>Not found</h1>', headers: { 'Content-Type': 'text/html' } };
  }
}
