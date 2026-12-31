'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle, Clock, Loader2, Pause, Pencil, Play, Plus, RotateCcw, Sparkles, XCircle } from 'lucide-react';
import type { PublishedField } from '@/modules/apps/fields';
import { humanize } from '@/modules/apps/fields';
import type { AppRunDetail, AppRunSummary } from '@/modules/apps/service';
import { AppForm, initialFormValues, type FormValues } from './AppForm';
import { AppIcon } from './AppIcon';
import { OutputView } from './OutputView';
import { ReviewPanel } from './ReviewPanel';
import { RecordsTab } from './RecordsTab';
import { TestsTab } from './TestsTab';
import { ConnectTab } from './ConnectTab';
import { pollUntilDone, requestJson, sendJson } from '@/lib/requests';

type AppInfo = {
  id: string;
  name: string;
  description: string | null;
  icon: string;
  layout: string;
  version: number;
  workflowId: string;
};

/** How often the history is asked about runs nobody is looking at. */
const HISTORY_MS = 3_000;

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; className: string; icon: typeof Clock }> = {
    success: { label: 'Done', className: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20', icon: CheckCircle2 },
    failed: { label: 'Failed', className: 'text-red-300 bg-red-500/10 border-red-500/20', icon: XCircle },
    running: { label: 'Running', className: 'text-sky-300 bg-sky-500/10 border-sky-500/20', icon: Loader2 },
    partial: { label: 'Running', className: 'text-sky-300 bg-sky-500/10 border-sky-500/20', icon: Loader2 },
    waiting: { label: 'Needs review', className: 'text-amber-300 bg-amber-500/10 border-amber-500/20', icon: Pause },
  };
  const cfg = map[status] ?? { label: status, className: 'text-zinc-300 bg-zinc-500/10 border-zinc-500/20', icon: Clock };
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${cfg.className}`}>
      <Icon className={`h-3 w-3 ${cfg.icon === Loader2 ? 'animate-spin' : ''}`} />
      {cfg.label}
    </span>
  );
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function isActive(status: string) {
  return status === 'running' || status === 'partial';
}

function Steps({ steps }: { steps: AppRunDetail['steps'] }) {
  if (steps.length === 0) return <p className="text-sm text-zinc-500">Starting…</p>;
  return (
    <ol className="space-y-1.5">
      {steps.map((step) => (
        <li key={step.id} className="flex items-center gap-2 text-sm">
          {step.status === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          ) : step.status === 'failed' ? (
            <XCircle className="h-4 w-4 text-red-400" />
          ) : step.status === 'running' ? (
            <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
          ) : step.status === 'waiting' ? (
            <Pause className="h-4 w-4 text-amber-400" />
          ) : (
            <Circle className="h-4 w-4 text-zinc-600" />
          )}
          <span className={step.status === 'skipped' ? 'text-zinc-600 line-through' : 'text-zinc-300'}>{step.name}</span>
          {typeof step.duration === 'number' && <span className="text-xs text-zinc-600">{(step.duration / 1000).toFixed(1)}s</span>}
        </li>
      ))}
    </ol>
  );
}

function RunDetail({
  run,
  showInputs,
  canRun,
  onChanged,
}: {
  run: AppRunDetail;
  showInputs: boolean;
  canRun: boolean;
  onChanged: () => void;
}) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const inputs = Object.entries(run.inputs ?? {});
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
        <StatusBadge status={run.status} />
        <span suppressHydrationWarning>{formatTime(run.startedAt)}</span>
        {run.version !== null && <span>Version {run.version}</span>}
        {typeof run.duration === 'number' && <span>{(run.duration / 1000).toFixed(1)}s</span>}
        {run.source !== 'app' && <span>via {run.source}</span>}
      </div>

      {(isActive(run.status) || run.status === 'waiting') && <Steps steps={run.steps} />}

      {run.status === 'waiting' &&
        run.reviews.map((review) => <ReviewPanel key={review.id} review={review} canDecide={canRun} onDecided={onChanged} />)}

      {run.status === 'failed' && (
        <div className="space-y-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          <p>{run.error ?? 'The run failed.'}</p>
          {canRun && (
            <button
              type="button"
              disabled={retrying}
              onClick={async () => {
                setRetrying(true);
                setRetryError(null);
                const answer = await sendJson(`/api/apps/runs/${run.id}/retry`, {});
                setRetrying(false);
                if (!answer.ok) setRetryError(answer.error);
                if (answer.ok || answer.status === 409) onChanged(); // 409: somebody else was faster
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-400/40 px-3 py-1.5 text-xs font-semibold text-red-100 hover:bg-red-500/20 disabled:opacity-60"
            >
              {retrying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
              Retry from the failed step
            </button>
          )}
          {retryError && <p role="alert" className="text-xs text-red-300">{retryError}</p>}
        </div>
      )}

      {run.status === 'success' &&
        (run.result === null && run.steps.some((step) => step.status === 'skipped') ? (
          <p className="text-sm text-zinc-400">No result: the run ended on a branch without a Response (for example, a rejected review).</p>
        ) : (
          <OutputView value={run.result} />
        ))}

      {showInputs && inputs.length > 0 && (
        <details className="rounded-lg border border-zinc-800 p-3">
          <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-zinc-400">Inputs</summary>
          <dl className="mt-3 space-y-2 text-sm">
            {inputs.map(([key, value]) => (
              <div key={key} className="grid gap-1 sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-3">
                <dt className="text-zinc-500">{humanize(key)}</dt>
                <dd className="whitespace-pre-wrap break-words text-zinc-300">
                  {Array.isArray(value) ? value.join(', ') : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value ?? '—') || '—'}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  );
}

function History({
  runs,
  selectedId,
  onSelect,
  compact,
}: {
  runs: AppRunSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  compact?: boolean;
}) {
  if (runs.length === 0) return <p className="text-sm text-zinc-500">No runs yet.</p>;
  return (
    <ul className="divide-y divide-zinc-800">
      {runs.map((run) => (
        <li key={run.id}>
          <button
            type="button"
            onClick={() => onSelect(run.id)}
            className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-zinc-800/60 ${
              selectedId === run.id ? 'bg-zinc-800' : ''
            }`}
          >
            <span className="flex min-w-0 items-center gap-3">
              <StatusBadge status={run.status} />
              <span suppressHydrationWarning className="truncate text-zinc-300">{formatTime(run.startedAt)}</span>
            </span>
            {!compact && (
              <span className="shrink-0 text-xs text-zinc-500">
                {run.version !== null ? `v${run.version}` : ''}
                {typeof run.duration === 'number' ? ` · ${(run.duration / 1000).toFixed(1)}s` : ''}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function AppRunner({
  app,
  fields,
  initialRuns,
  canRun,
  canEdit,
  canAdmin = false,
  createHref,
}: {
  app: AppInfo;
  fields: PublishedField[];
  initialRuns: AppRunSummary[];
  canRun: boolean;
  canEdit: boolean;
  canAdmin?: boolean;
  createHref?: string;
}) {
  const [tab, setTab] = useState<'use' | 'records' | 'tests' | 'connect'>('use');
  const [values, setValues] = useState<FormValues>(() => initialFormValues(fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [runs, setRuns] = useState(initialRuns);
  const [detail, setDetail] = useState<AppRunDetail | null>(null);
  const [pollId, setPollId] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(app.layout !== 'list_detail' || initialRuns.length === 0);
  const selectedRef = useRef<string | null>(null);

  const loadRuns = useCallback(async (signal?: AbortSignal) => {
    const answer = await requestJson<{ runs: AppRunSummary[] }>(`/api/apps/${app.id}/runs`, { cache: 'no-store', timeoutMs: 20_000, signal });
    if (answer.ok) setRuns(answer.data.runs);
    return answer;
  }, [app.id]);

  const loadRun = useCallback(async (runId: string, signal?: AbortSignal) => {
    const answer = await requestJson<{ run: AppRunDetail }>(`/api/apps/runs/${runId}`, { cache: 'no-store', timeoutMs: 20_000, signal });
    if (answer.ok && selectedRef.current === runId) setDetail(answer.data.run);
    return answer;
  }, []);

  /** Shows a run, and keeps asking about it while it is going. */
  const selectRun = async (runId: string) => {
    selectedRef.current = runId;
    setShowForm(false);
    setTrouble(null);
    const answer = await loadRun(runId);
    if (selectedRef.current !== runId) return;
    if (!answer.ok) setTrouble(answer.error);
    setPollId(answer.ok && isActive(answer.data.run.status) ? runId : null);
  };

  useEffect(() => {
    if (!pollId) return;
    const stop = new AbortController();
    void pollUntilDone((signal) => loadRun(pollId, signal), { isDone: ({ run }) => !isActive(run.status), onTrouble: setTrouble, signal: stop.signal }).then((answer) => {
      if (!answer) return;
      if (!answer.ok) setTrouble(answer.error);
      setPollId(null);
      void loadRuns();
    });
    return () => stop.abort();
  }, [pollId, loadRun, loadRuns]);

  // Runs that were going when the page opened, or that something else started,
  // end without anyone looking at them.
  const anyActive = runs.some((run) => isActive(run.status));
  useEffect(() => {
    if (!anyActive) return;
    const stop = new AbortController();
    void pollUntilDone(loadRuns, { isDone: (data) => !data.runs.some((run) => isActive(run.status)), everyMs: HISTORY_MS, signal: stop.signal });
    return () => stop.abort();
  }, [anyActive, loadRuns]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setErrors({});
    setFormError(null);
    setTrouble(null);
    const answer = await sendJson<{ runId: string }>(`/api/apps/${app.id}/runs`, { inputs: values }, { timeoutMs: 180_000 }); // a photo on a slow line
    setSubmitting(false);
    if (!answer.ok) {
      if (answer.data?.fieldErrors) setErrors(answer.data.fieldErrors as Record<string, string>);
      setFormError(answer.error);
      return;
    }
    const { runId } = answer.data;
    selectedRef.current = runId;
    setDetail({
      id: runId,
      status: 'running',
      startedAt: new Date().toISOString(),
      completedAt: null,
      duration: null,
      version: app.version,
      inputs: {},
      result: null,
      error: null,
      source: 'app',
      reviews: [],
      steps: [],
    });
    setPollId(runId);
    if (app.layout === 'list_detail') setShowForm(false);
    void loadRuns();
  };

  const form = (
    <form onSubmit={submit} className="space-y-6" noValidate>
      <AppForm
        fields={fields}
        values={values}
        errors={errors}
        disabled={!canRun || submitting}
        onChange={(name, value) => {
          setValues((current) => ({ ...current, [name]: value }));
          setErrors((current) => {
            if (!current[name]) return current;
            const next = { ...current };
            delete next[name];
            return next;
          });
        }}
        onFieldError={(name, message) => setErrors((current) => ({ ...current, [name]: message }))}
      />
      {formError && <p role="alert" className="text-sm text-red-400">{formError}</p>}
      {canRun ? (
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-purple-900/30 transition-colors hover:bg-purple-500 disabled:opacity-60"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          Run
        </button>
      ) : (
        <p className="text-sm text-zinc-500">Your role can view results but not start runs.</p>
      )}
    </form>
  );

  const card = 'rounded-2xl border border-zinc-800 bg-zinc-900 p-6';
  // After a decision or a retry: it goes on, so it is asked about until it ends.
  const followRun = (runId: string) => {
    selectedRef.current = runId;
    setTrouble(null);
    setPollId(runId);
    void loadRun(runId);
    void loadRuns();
  };
  const troubleNote = trouble && <p role="status" className="mb-4 text-sm text-amber-300">{trouble}{pollId ? ' The run goes on, and its result appears here.' : ''}</p>;
  const detailView = (run: AppRunDetail, showInputs: boolean) => (
    <>
      {troubleNote}
      <RunDetail key={run.id} run={run} showInputs={showInputs} canRun={canRun} onChanged={() => followRun(run.id)} />
    </>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-8 py-10 text-white">
      <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-pink-500/30 bg-pink-500/15">
            <AppIcon icon={app.icon} className="h-5 w-5 text-pink-300" />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{app.name}</h1>
            {app.description && <p className="mt-1 max-w-2xl text-sm text-zinc-400">{app.description}</p>}
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs text-zinc-500">
          <span>Version {app.version}</span>
          {canEdit && createHref && (
            <Link
              href={createHref}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-zinc-300 transition-colors hover:border-purple-500 hover:text-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Improve it
            </Link>
          )}
          {canEdit && (
            <Link
              href={`/workflow/${app.workflowId}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-zinc-300 transition-colors hover:border-purple-500 hover:text-white"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit workflow
            </Link>
          )}
        </div>
      </header>

      <nav className="mb-6 flex gap-1 border-b border-zinc-800" aria-label="App sections">
        {([
          ['use', 'Use'],
          ['records', 'Records'],
          ['tests', 'Tests'],
          ['connect', 'Connect'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              tab === value ? 'border-pink-500 text-white' : 'border-transparent text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === 'records' && <section className={card}><RecordsTab appId={app.id} canEdit={canRun} /></section>}
      {tab === 'tests' && <section className={card}><TestsTab appId={app.id} fields={fields} canEdit={canRun} /></section>}
      {tab === 'connect' && <section className={card}><ConnectTab appId={app.id} fields={fields} canAdmin={canAdmin} /></section>}

      {tab !== 'use' ? null : app.layout === 'list_detail' ? (
        <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
          <aside className={`${card} p-0 overflow-hidden self-start`}>
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <h2 className="text-sm font-semibold">Runs</h2>
              {canRun && (
                <button
                  type="button"
                  onClick={() => {
                    selectedRef.current = null;
                    setShowForm(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-purple-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-purple-500"
                >
                  <Plus className="h-3.5 w-3.5" /> New run
                </button>
              )}
            </div>
            <div className="max-h-[70vh] overflow-y-auto">
              <History runs={runs} selectedId={showForm ? null : detail?.id ?? null} onSelect={selectRun} compact />
            </div>
          </aside>
          <section className={card}>
            {showForm || !detail ? (
              <>
                <h2 className="mb-5 text-lg font-semibold">New run</h2>
                {!showForm && troubleNote}
                {form}
              </>
            ) : (
              detailView(detail, true)
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <section className={card}>
              <h2 className="mb-5 text-lg font-semibold">Inputs</h2>
              {form}
            </section>
            <section className={card}>
              <h2 className="mb-5 text-lg font-semibold">Result</h2>
              {detail ? detailView(detail, detail.id !== pollId && Object.keys(detail.inputs).length > 0) : (
                troubleNote || <p className="text-sm text-zinc-500">Fill in the form and press Run. The result appears here.</p>
              )}
            </section>
          </div>
          <section className={`${card} p-0 overflow-hidden`}>
            <h2 className="border-b border-zinc-800 px-4 py-3 text-sm font-semibold">Run history</h2>
            <History runs={runs} selectedId={detail?.id ?? null} onSelect={selectRun} />
          </section>
        </div>
      )}
    </div>
  );
}
