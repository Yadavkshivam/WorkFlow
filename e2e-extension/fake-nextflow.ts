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

/** A draft as the server keeps it. `before` is what Undo goes back to. */
export type Draft = { revision?: number; id: string; name: string; summary: string; steps: { id: string; label: string; does: string }[]; fields: Field[]; problems: string[]; before: Partial<Draft> | null; slug: string | null };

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
  drafts: Draft[] = [];
  /** What was sent to describe, change and publish. */
  asked: Record<string, any>[] = [];
  /** What the AI makes of a request. */
  design: (request: string, draft: Draft | null) => Partial<Draft> = () => ({});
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

  private once(req: http.IncomingMessage, body: string, work: () => Answer): Answer {
    const key = req.headers['idempotency-key'] && `${req.url} ${req.headers['idempotency-key']}`;
    const seen = key && this.answers.get(key);
    if (seen) return seen.body === body ? seen.answer : { status: 422, body: { error: 'This Idempotency-Key was already used with a different request body.' } };
    const answer = work();
    if (key) this.answers.set(key, { body, answer });
    return answer;
  }

  /** Behaves like /api/public/builder: the guided Create screen. */
  private builder(req: http.IncomingMessage, body: string, isPerson: boolean): Answer {
    if (!isPerson) return { status: 403, body: { error: 'An API key can only run tools.' } };
    const [, , , , id, action] = (req.url ?? '').split('/');
    const input = body ? JSON.parse(body) : {};
    const view = (draft: Draft) => ({
      workflowId: draft.id, name: draft.name, steps: draft.steps, fields: draft.fields, problems: draft.problems,
      published: draft.slug ? { slug: draft.slug, name: this.tools.find((item) => item.slug === draft.slug)?.name ?? draft.name, apiEnabled: false } : null,
      canUndo: draft.before !== null, summary: draft.summary, revision: `r${draft.revision ?? 0}`,
    });
    const changed = (draft: Draft) => (input.revision === `r${draft.revision ?? 0}` ? null : input.revision ? { status: 422, body: { error: 'This tool was changed somewhere else in the meantime.', changed: true } } : { status: 422, body: { error: 'Some fields are invalid.' } });
    if (id === 'runs') {
      const run = this.runs.find((item) => item.id === action);
      return run ? { status: 200, body: { runId: run.id, status: run.status, result: run.result, error: run.error } } : { status: 404, body: { error: 'Run not found' } };
    }
    if (!id) {
      this.asked.push(input);
      let draft = this.drafts.find((item) => item.id === input.workflowId) ?? null;
      if (input.workflowId && !draft) return { status: 404, body: { error: 'Workflow not found.' } };
      const made = this.design(input.request, draft);
      if (draft) Object.assign(draft, { before: { steps: draft.steps, fields: draft.fields, problems: draft.problems, summary: draft.summary }, revision: (draft.revision ?? 0) + 1 }, made);
      else {
        draft = {
          id: `wf-${this.drafts.length + 1}`, name: 'Profit Checker', summary: 'Adds up your notes.', problems: [], before: null, slug: null,
          steps: [{ id: 'read', label: 'Read the numbers', does: 'AI reads the file or photo' }], fields: [field('note', 'text', { required: true })], ...made,
        };
        this.drafts.push(draft);
      }
      return { status: 200, body: { summary: draft.summary, view: view(draft) } };
    }
    const draft = this.drafts.find((item) => item.id === id);
    if (!draft) return { status: 404, body: { error: 'Workflow not found.' } };
    if (!action) return { status: 200, body: { view: view(draft) } };
    if (action === 'undo') {
      const no = changed(draft);
      if (no) return no;
      if (!draft.before) return { status: 422, body: { error: 'There is nothing to undo any more.' } };
      Object.assign(draft, draft.before, { before: null, revision: (draft.revision ?? 0) + 1 });
      return { status: 200, body: { view: view(draft) } };
    }
    if (action === 'runs') {
      const missing = draft.fields.filter((item) => item.required && !String(input.inputs[item.name] ?? '').trim());
      if (missing.length > 0 || Object.values(input.inputs).includes('REFUSE')) return { status: 422, body: { error: 'Some fields need attention.', fieldErrors: { [(missing[0] ?? draft.fields[0]).name]: 'NextFlow refused this.' } } };
      const run: Run = { id: `try_${this.runs.length + 1}`, slug: `draft ${id}`, key: null, inputs: input.inputs, status: 'running', result: null, error: null, waitingFor: [], ...this.nextRun };
      this.runs.push(run);
      return { status: 202, body: { runId: run.id } };
    }
    // publish
    this.asked.push(input);
    const no = changed(draft);
    if (no) return no;
    const old = this.tools.find((item) => item.slug === draft.slug);
    const gone = old?.fields.filter((item) => !draft.fields.some((now) => now.name === item.name)) ?? [];
    if (gone.length > 0 && !input.acknowledgeBreaking) return { status: 200, body: { breaking: gone.map((item) => `Input "${item.name}" was removed or renamed.`) } };
    const published = tool(input.name, draft.fields, { description: input.description || old?.description, ...(old ? { slug: old.slug, version: old.version + 1 } : {}) });
    this.tools = old ? this.tools.map((item) => (item === old ? published : item)) : [...this.tools, published];
    draft.slug = published.slug;
    return { status: 200, body: { view: view(draft) } };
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
    if (url.startsWith('/api/public/builder')) return this.once(req, body, () => this.builder(req, body, isPerson));
    if (url === '/api/public/apps') {
      const improvable = this.tools.map((item) => ({ ...item, workflowId: this.drafts.find((draft) => draft.slug === item.slug)?.id ?? `wf-${item.slug}` }));
      return { status: 200, body: { apps: isPerson ? improvable : this.tools } };
    }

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
