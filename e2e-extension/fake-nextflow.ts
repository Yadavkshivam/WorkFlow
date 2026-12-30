import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const KEY = 'nfk_test_key';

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
  requests: string[] = [];
  /** Ordinary web pages by path. 127.0.0.1 and localhost are two websites to Chrome. */
  pages: Record<string, string> = {};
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
    // The shipped extension has no access to this address (nobody can press
    // Allow in a test), so it is let in the way browsers let websites in.
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type, idempotency-key' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      return void res.end();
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

  private answer(req: http.IncomingMessage, body: string): Answer {
    if (req.headers.authorization !== `Bearer ${this.key}`) return { status: 401, body: { error: 'Invalid or missing API key' } };
    const url = req.url ?? '';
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
