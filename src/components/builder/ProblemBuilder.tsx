'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, Loader2, Play, RotateCcw, Sparkles } from 'lucide-react';
import { describeProblem, publishFromBuilder, undoChange } from '@/actions/builder';
import { AppForm, initialFormValues, type FormValues } from '@/components/apps/AppForm';
import { OutputView } from '@/components/apps/OutputView';
import type { BuilderView } from '@/modules/apps/builder';
import type { AppRunDetail } from '@/modules/apps/service';

// Starting points only: they fill the box so people see how to describe a
// problem. Any problem, in any language, works.
const EXAMPLES = [
  { who: 'Shopkeeper', text: 'I take a photo of my daily notes. Numbers with + are money I earned and numbers with - are money I spent. Tell me my total profit or loss.' },
  { who: 'Student', text: 'I give a paragraph and choose professional, simple or English. Rewrite the paragraph in that style and keep the meaning the same.' },
  { who: 'Teacher', text: 'I paste a chapter. Make 10 questions with answers, from easy to hard.' },
  { who: 'Farmer', text: 'I upload a photo of my mandi receipt. Show the crop, weight, rate, deductions and the amount I should get.' },
];

const POLL_MS = 1200;
const box = 'w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-base text-white placeholder:text-zinc-600 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 disabled:opacity-60';
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-purple-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-purple-500 disabled:opacity-50';
const secondary = 'inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-200 hover:border-purple-500 disabled:opacity-50';

function Card({ step, title, hint, children }: { step: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
      <h2 className="flex items-center gap-3 text-lg font-semibold text-white">
        <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-purple-600/20 text-sm text-purple-300">{step}</span>
        {title}
      </h2>
      {hint && <p className="mt-2 text-sm text-zinc-400">{hint}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

const isRunning = (run: AppRunDetail | null) => run?.status === 'running' || run?.status === 'partial';

// Values already typed are kept when a change leaves their field in place.
function keepValues(before: BuilderView | null, after: BuilderView, values: FormValues): FormValues {
  const types = new Map((before?.fields ?? []).map((field) => [field.name, field.type]));
  const next = initialFormValues(after.fields);
  for (const field of after.fields) {
    const value = values[field.name];
    if (types.get(field.name) !== field.type || value === undefined) continue;
    if (field.type === 'dropdown' && !(field.options ?? []).includes(String(value))) continue;
    next[field.name] = value;
  }
  return next;
}

type Props = { slug: string; canAdmin: boolean; initial?: BuilderView | null };

// Starts over when the address points at another draft (or none), but not when
// the address changes because this screen just created the draft it is showing:
// that would drop the undo and the earlier requests.
export function ProblemBuilder(props: Props) {
  const draft = useSearchParams().get('workflow');
  const [created, setCreated] = useState<string | null>(null);
  const [session, setSession] = useState({ draft, key: 0 });
  if (session.draft !== draft) {
    const justCreated = draft !== null && draft === created;
    setSession({ draft, key: justCreated ? session.key : session.key + 1 });
    if (!justCreated) setCreated(null);
  }

  // Going back in the browser can show a page cached before the draft existed.
  const router = useRouter();
  const loaded = draft === created ? null : (props.initial?.workflowId ?? null);
  const stale = draft !== created && loaded !== draft;
  useEffect(() => {
    if (stale) router.refresh();
    // Once per address: a deleted draft stays missing after a refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  return <Builder key={`${session.key}:${loaded ?? ''}`} {...props} onCreated={setCreated} />;
}

function Builder({ slug, canAdmin, initial = null, onCreated }: Props & { onCreated: (workflowId: string) => void }) {
  const router = useRouter();
  const [view, setView] = useState<BuilderView | null>(initial);
  const [request, setRequest] = useState('');
  const [summary, setSummary] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [undo, setUndo] = useState<{ graph: BuilderView['graph']; summary: string } | null>(null);
  const [busy, setBusy] = useState<'build' | 'run' | 'publish' | 'undo' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [values, setValues] = useState<FormValues>(() => initialFormValues(initial?.fields ?? []));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [run, setRun] = useState<AppRunDetail | null>(null);
  const [formKey, setFormKey] = useState(0); // file inputs can't be reset by value

  const [name, setName] = useState(initial?.published?.name ?? initial?.name ?? '');
  const [apiEnabled, setApiEnabled] = useState(Boolean(initial?.published?.apiEnabled));
  const [breaking, setBreaking] = useState<string[]>([]);
  const [justPublished, setJustPublished] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const working = busy !== null;

  const applyView = (next: BuilderView) => {
    setValues((current) => keepValues(view, next, current));
    setView(next);
    setRun(null);
    setFieldErrors({});
    setBreaking([]);
    setJustPublished(false);
  };

  const build = async () => {
    const text = request.trim();
    if (text.length < 3 || working) return;
    setBusy('build');
    setError(null);
    try {
      const result = await describeProblem({
        workflowId: view?.workflowId,
        request: text,
        history: history.slice(-5),
        lastRunId: run && !isRunning(run) ? run.id : undefined,
      });
      if (!result.ok) return setError(result.error);
      setUndo(view ? { graph: view.graph, summary } : null);
      applyView(result.data.view);
      if (!view) {
        setName(result.data.view.name);
        onCreated(result.data.view.workflowId);
        // A reload (or coming back later) opens this draft again.
        window.history.replaceState(null, '', `/w/${slug}/create?workflow=${result.data.view.workflowId}`);
      }
      setSummary(result.data.summary);
      setHistory((current) => [...current, text]);
      setRequest('');
    } catch {
      setError('That did not go through. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const undoLast = async () => {
    if (!view || !undo || working) return;
    setBusy('undo');
    setError(null);
    try {
      const result = await undoChange(view.workflowId, undo.graph as Parameters<typeof undoChange>[1]);
      if (!result.ok) return setError(result.error);
      applyView(result.data);
      setSummary(undo.summary);
      setHistory((current) => current.slice(0, -1));
      setUndo(null);
    } catch {
      setError('That did not go through. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const tryIt = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!view || working) return;
    setBusy('run');
    setError(null);
    setFieldErrors({});
    setRun(null);
    try {
      const response = await fetch(`/api/builder/${view.workflowId}/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inputs: values }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (data.fieldErrors) setFieldErrors(data.fieldErrors);
        return setError(data.error ?? 'It could not be started. Try again.');
      }
      let missed = 0;
      while (mounted.current) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        const status = await fetch(`/api/builder/runs/${data.runId}`, { cache: 'no-store' }).catch(() => null);
        if (!status?.ok) {
          // One dropped request is normal on a phone; the run itself goes on.
          missed += 1;
          if (missed >= 5) return setError('The connection was lost. Press Try it again.');
          continue;
        }
        missed = 0;
        const next = (await status.json()).run as AppRunDetail;
        if (!isRunning(next)) return setRun(next);
      }
    } catch {
      setError('It could not be started. Check your connection and try again.');
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const publish = async (acknowledgeBreaking = false) => {
    if (!view || working || !name.trim()) return;
    setBusy('publish');
    setError(null);
    try {
      const result = await publishFromBuilder(view.workflowId, { name: name.trim(), description: summary, apiEnabled, acknowledgeBreaking });
      if (!result.ok) {
        if ('breaking' in result && result.breaking) return setBreaking(result.breaking);
        return setError(('error' in result && result.error) || 'It could not be published. Try again.');
      }
      setView(result.data);
      setBreaking([]);
      setJustPublished(true);
      router.refresh(); // shows it in the sidebar
    } catch {
      setError('It could not be published. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const describeBox = (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void build();
      }}
      className="space-y-3"
    >
      <label htmlFor="problem" className="sr-only">{view ? 'What should change?' : 'Describe your problem'}</label>
      <textarea
        id="problem"
        rows={view ? 3 : 5}
        className={box}
        maxLength={4000}
        disabled={working}
        value={request}
        onChange={(event) => setRequest(event.target.value)}
        placeholder={view ? 'For example: "It missed the last number" or "Also show the total in Hindi"' : 'What do you do again and again? What do you have, and what do you want back?'}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={working || request.trim().length < 3} className={view ? secondary : primary}>
          {busy === 'build' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {busy === 'build' ? 'Working on it… this can take a minute' : view ? 'Change it' : 'Build it for me'}
        </button>
        {view && undo && (
          <button type="button" onClick={undoLast} disabled={working} className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-white disabled:opacity-50">
            <RotateCcw className="h-3.5 w-3.5" /> Undo the last change
          </button>
        )}
      </div>
    </form>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8 text-white sm:px-8 sm:py-10">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">{view ? view.name : 'What problem do you want to solve?'}</h1>
        <p className="mt-2 text-zinc-400">
          {view ? 'Try it, say what to change, and publish it when it works.' : 'Tell it in your own words, in any language. You get a tool you can use again and again.'}
        </p>
      </header>

      {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}

      {!view && (
        <>
          <Card step={1} title="Describe your problem">{describeBox}</Card>
          <div>
            <h2 className="text-sm font-medium text-zinc-400">Need an idea? Pick one and change the words.</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {EXAMPLES.map((example) => (
                <button key={example.who} type="button" disabled={working} onClick={() => setRequest(example.text)}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-left hover:border-purple-500 disabled:opacity-50">
                  <span className="block text-sm font-semibold text-purple-300">{example.who}</span>
                  <span className="mt-1 block text-sm text-zinc-400">{example.text}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {view && (
        <>
          <Card step={1} title="What it does">
            {summary && <p className="whitespace-pre-wrap text-zinc-200">{summary}</p>}
            <ol className={`space-y-2 text-sm text-zinc-300 ${summary ? 'mt-4' : ''}`}>
              {view.steps.map((step) => (
                <li key={step.id} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{step.label}{step.label !== step.does && <span className="text-zinc-500"> · {step.does}</span>}</span>
                </li>
              ))}
            </ol>
            {view.problems.length > 0 && (
              <p role="alert" className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
                It isn&apos;t complete yet. Describe in step 3 what you give it and what you want back.
              </p>
            )}
          </Card>

          <Card step={2} title="Try it" hint="Use something real. This is practice: no records are saved and no messages are sent.">
            <form onSubmit={tryIt} className="space-y-5" noValidate>
              <AppForm
                key={formKey}
                fields={view.fields}
                values={values}
                errors={fieldErrors}
                disabled={working}
                onChange={(field, value) => {
                  setValues((current) => ({ ...current, [field]: value }));
                  setFieldErrors(({ [field]: _gone, ...rest }) => rest);
                }}
                onFieldError={(field, message) => setFieldErrors((current) => ({ ...current, [field]: message }))}
              />
              <div className="flex flex-wrap items-center gap-3">
                <button type="submit" disabled={working || view.problems.length > 0} className={primary}>
                  {busy === 'run' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  {busy === 'run' ? 'Working…' : 'Try it'}
                </button>
                <button type="button" disabled={working} className="text-sm text-zinc-400 hover:text-white disabled:opacity-50"
                  onClick={() => { setValues(initialFormValues(view.fields)); setFieldErrors({}); setRun(null); setFormKey((key) => key + 1); }}>
                  Clear
                </button>
              </div>
            </form>
            <div aria-live="polite">
              {run && (
                <div className="mt-6 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                  <h3 className="mb-3 text-sm font-semibold text-zinc-300">Result</h3>
                  {run.status === 'success' ? <OutputView value={run.result} /> : <p className="text-sm text-red-300">{run.error ?? 'It did not finish. Try again.'}</p>}
                  <p className="mt-4 text-xs text-zinc-500">AI can make mistakes. Check numbers and facts before you rely on them.</p>
                </div>
              )}
            </div>
          </Card>

          <Card step={3} title="Not right? Say what to change" hint="Use your own words. It can see your last try.">{describeBox}</Card>

          <Card step={4} title={view.published ? 'Publish the update' : 'Publish it'} hint="It appears in your sidebar, ready to use every day.">
            <div className="space-y-4">
              <div>
                <label htmlFor="tool-name" className="mb-1.5 block text-sm font-medium text-zinc-200">Name</label>
                <input id="tool-name" className={box} maxLength={60} value={name} disabled={working} onChange={(event) => setName(event.target.value)} />
              </div>
              <p className="text-sm text-zinc-400">
                It also appears in the Chrome extension by itself, once your Chrome is connected.{' '}
                <Link href={`/w/${slug}/settings#chrome`} className="text-purple-300 underline underline-offset-2">Connect Chrome</Link>
              </p>
              {canAdmin && (
                <label className="flex items-start gap-2 text-sm text-zinc-300">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-purple-600" checked={apiEnabled} disabled={working || Boolean(view.published?.apiEnabled)} onChange={(event) => setApiEnabled(event.target.checked)} />
                  <span>Also let other systems run it<span className="block text-xs text-zinc-500">Only needed for automations: anyone with one of this workspace&apos;s API keys can then run it.</span></span>
                </label>
              )}
              {breaking.length > 0 ? (
                <div role="alert" className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
                  <p>People already use this. The new form is different:</p>
                  <ul className="list-disc pl-5">{breaking.map((item) => <li key={item}>{item}</li>)}</ul>
                  <button type="button" disabled={working} onClick={() => publish(true)} className={secondary}>Publish anyway</button>
                </div>
              ) : (
                <button type="button" disabled={working || !name.trim() || view.problems.length > 0} onClick={() => publish()} className={primary}>
                  {busy === 'publish' && <Loader2 className="h-4 w-4 animate-spin" />}
                  {view.published ? 'Publish the update' : 'Publish'}
                </button>
              )}
              {justPublished && view.published && (
                <div role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">
                  <p>
                    It&apos;s ready. <Link href={`/w/${slug}/apps/${view.published.slug}`} className="font-semibold underline">Open {name.trim()}</Link>
                  </p>
                  {apiEnabled && !view.published.apiEnabled && (
                    <p className="mt-1">Access for other systems could not be turned on. You can do it in the app&apos;s Connect tab.</p>
                  )}
                </div>
              )}
            </div>
          </Card>

          <p className="text-center text-sm text-zinc-500">
            <Link href={`/workflow/${view.workflowId}`} className="hover:text-zinc-300">Open the advanced editor</Link>
          </p>
        </>
      )}
    </div>
  );
}
