import type { Edge, Node } from '@xyflow/react';
import { requestJson } from '@/lib/requests';

export type Graph = { nodes: Node[]; edges: Edge[] };

/**
 * saved     nothing to save
 * unsaved   changed, will be saved in a moment
 * saving    being saved now
 * failed    could not be saved, and is tried again (error says why)
 * refused   the server said no; tried again after the next change
 * conflict  the workflow was changed somewhere else; the person has to choose
 */
export type SaveStatus = { state: 'saved' | 'unsaved' | 'saving' | 'failed' | 'refused' | 'conflict'; error?: string };

export const AUTOSAVE_DELAY_MS = 1_200;
const RETRY_MS = 3_000;
const SLOWEST_RETRY_MS = 30_000;
/** Browsers send at most 64 KB for a page that is closing. */
const KEEPALIVE_BYTES = 60_000;

// ── What counts as a change ───────────────────────────────────────────────
// Selecting a step, its measured size and the results of runs are not changes
// of the workflow. Steps are never changed in place, so their text is kept.
const RUN_DATA = new Set(['executionStatus', 'executionError', 'output', 'result']);
const texts = new WeakMap<object, string>();
function textOf(item: object, make: () => unknown) {
  let text = texts.get(item);
  if (text === undefined) texts.set(item, (text = JSON.stringify(make()) ?? ''));
  return text;
}
const dataText = (data: Record<string, unknown> = {}) => textOf(data, () => Object.entries(data).filter(([key]) => !RUN_DATA.has(key)));

/**
 * The workflow alone, as it is saved and sent to run. What runs left on the
 * steps stays here: the server keeps it with the run, and a picture from a Crop
 * step would travel twice more.
 */
export function plainGraph({ nodes, edges }: Graph): Graph {
  return {
    nodes: nodes.map(({ selected: _s, dragging: _d, resizing: _r, measured: _m, ...node }) => ({ ...node, data: Object.fromEntries(Object.entries(node.data ?? {}).filter(([key]) => !RUN_DATA.has(key))) })),
    edges: edges.map(({ selected: _s, ...edge }) => edge),
  };
}

export function graphKey({ nodes, edges }: Graph) {
  return [
    ...nodes.map((node) => textOf(node, () => [node.id, node.type, Math.round(node.position.x), Math.round(node.position.y)]) + dataText(node.data)),
    ...edges.map((edge) => textOf(edge, () => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle])),
  ].join('\n');
}

// ── Work that was not saved yet when the page went away ───────────────────
type Leftover = Graph & { revision: string; replaces: string[] };
const leftoverKey = (workflowId: string) => `nextflow:unsaved:${workflowId}`;

function keepLeftover(workflowId: string, leftover: Leftover | null) {
  try {
    if (leftover) sessionStorage.setItem(leftoverKey(workflowId), JSON.stringify(leftover));
    else sessionStorage.removeItem(leftoverKey(workflowId));
  } catch {
    // No room or no storage: then only the request and the browser's question are left.
  }
}

/** The unsaved work of this tab, when it still belongs on top of `revision`. */
export function takeLeftover(workflowId: string, revision: string): Leftover | null {
  let leftover: Leftover | null = null;
  try {
    leftover = JSON.parse(sessionStorage.getItem(leftoverKey(workflowId)) ?? 'null');
  } catch {
    // unreadable: nothing to bring back
  }
  // It arrived after all, or something else changed the workflow since.
  if (!leftover || leftover.revision === revision || !leftover.replaces.includes(revision)) {
    keepLeftover(workflowId, null);
    return null;
  }
  return leftover;
}

// ── Saving ────────────────────────────────────────────────────────────────
type Options = { workflowId: string; revision: string; saved: Graph; replaces?: string[]; onStatus: (status: SaveStatus) => void; onSaved: () => void };

/** Saves one open canvas: shortly after the last change, one save at a time, and never over somebody else's work. */
export class CanvasSaver {
  /** Revisions that are this canvas's own: the last one confirmed, then saves nobody confirmed (they may have arrived). */
  private replaces: string[];
  private savedKey: string;
  private graph: Graph;
  private status: SaveStatus = { state: 'saved' };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<boolean> | null = null;
  private attempts = 0;
  private missed = 0;
  private leftWith: string | null = null;

  constructor(private readonly options: Options) {
    this.replaces = options.replaces ?? [options.revision];
    this.graph = options.saved;
    this.savedKey = graphKey(options.saved);
  }

  /** Also when it was changed back after a save that nobody confirmed: that one may have arrived. */
  private get dirty() {
    return this.replaces.length > 1 || graphKey(this.graph) !== this.savedKey;
  }

  /** The version on the server that holds everything on the canvas, or null while something is not saved. */
  get savedRevision() {
    return this.dirty ? null : this.replaces[0];
  }

  private show(status: SaveStatus) {
    this.status = status;
    this.options.onStatus(status);
  }

  private schedule(ms: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), ms);
  }

  private cancel() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** The canvas as it is now. */
  change(graph: Graph) {
    if (graph.nodes === this.graph.nodes && graph.edges === this.graph.edges) return;
    const before = graphKey(this.graph);
    this.graph = graph;
    if (graphKey(graph) === before || this.status.state === 'conflict') return;
    if (this.dirty) {
      if (this.status.state !== 'failed') this.show({ state: 'unsaved' });
      this.schedule(AUTOSAVE_DELAY_MS);
    } else {
      this.cancel(); // changed back, by hand or with Undo
      this.show({ state: 'saved' });
    }
  }

  /** Saves what is not saved yet. True when everything is. */
  async save(): Promise<boolean> {
    this.cancel();
    while (this.running) await this.running;
    if (this.status.state === 'conflict') return false;
    if (!this.dirty) return true;
    this.running = this.send();
    try {
      return await this.running;
    } finally {
      this.running = null;
    }
  }

  /** Saves this version although the workflow was changed somewhere else. */
  async overwrite() {
    while (this.running) await this.running;
    this.running = this.send({ overwrite: true });
    try {
      return await this.running;
    } finally {
      this.running = null;
    }
  }

  private async send({ overwrite = false, leaving = false } = {}): Promise<boolean> {
    const attempt = ++this.attempts;
    const key = graphKey(this.graph);
    const revision = crypto.randomUUID();
    const { nodes, edges } = plainGraph(this.graph);
    const [confirmed, ...unanswered] = this.replaces;
    const replaces = [confirmed, ...unanswered.slice(-40)];
    this.replaces = [...replaces, revision]; // from now on it may be the saved one
    if (leaving) keepLeftover(this.options.workflowId, { nodes, edges, revision, replaces });
    const body = JSON.stringify({ nodes, edges, revision, ...(overwrite ? {} : { replaces }) });
    const keepalive = leaving && new Blob([body]).size < KEEPALIVE_BYTES;
    if (leaving) this.leftWith = keepalive ? key : null;
    else if (this.status.state !== 'failed') this.show({ state: 'saving' }); // the notice stays until it worked

    const answer = await requestJson<{ revision: string }>(`/api/workflows/${this.options.workflowId}/graph`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive,
    });
    if (attempt !== this.attempts) return false; // a newer save knows better

    if (answer.ok) {
      this.missed = 0;
      this.replaces = [revision];
      this.savedKey = key;
      keepLeftover(this.options.workflowId, null);
      this.options.onSaved();
      if (this.dirty) {
        this.show({ state: 'unsaved' });
        this.schedule(AUTOSAVE_DELAY_MS);
        return false;
      }
      this.show({ state: 'saved' });
      return true;
    }
    if (answer.status === 409) {
      this.cancel();
      this.show({ state: 'conflict' });
    } else if (answer.status === 0 || answer.status === 401 || answer.status === 408 || answer.status === 429 || answer.status >= 500) {
      this.show({ state: 'failed', error: answer.error });
      this.schedule(Math.min(RETRY_MS * 2 ** this.missed++, SLOWEST_RETRY_MS));
    } else {
      this.show({ state: 'refused', error: answer.error });
    }
    return false;
  }

  /** The connection is back, or the person looks at the page again. */
  wake() {
    if (this.status.state === 'failed') void this.save();
  }

  /**
   * The page may be going away: sends what is not saved in a way that outlives
   * it, and keeps a copy for when this tab opens the workflow again. True when
   * the browser should ask before leaving, because that is not certain to work.
   */
  leave(): boolean {
    if (!this.dirty) return false;
    if (this.status.state === 'conflict') return true;
    const troubled = this.status.state === 'failed' || this.status.state === 'refused';
    if (this.leftWith !== graphKey(this.graph)) {
      this.cancel();
      void this.send({ leaving: true });
    }
    return troubled || this.leftWith === null || navigator.onLine === false;
  }

  /** Forget unsaved changes: the page loads the newer version. */
  giveUp() {
    this.cancel();
    this.replaces = [this.replaces[0]];
    this.savedKey = graphKey(this.graph);
    keepLeftover(this.options.workflowId, null);
  }

  /** The canvas closed inside the app: the page lives on, so a normal save works. False when somebody else's change is in the way. */
  async close(): Promise<boolean> {
    if (!this.dirty || this.status.state === 'conflict') return true;
    // For when it is opened again before the save arrived.
    keepLeftover(this.options.workflowId, { ...plainGraph(this.graph), revision: '', replaces: this.replaces });
    await this.save();
    return (this.status as SaveStatus).state !== 'conflict';
  }
}
