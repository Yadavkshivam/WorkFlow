'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ExternalLink, Loader2, Rocket, X } from 'lucide-react';
import { loadPublishState, publishWorkflowApp, unpublishWorkflowApp } from '@/actions/apps';
import { attempt } from '@/lib/requests';
import { APP_ICONS, APP_LAYOUTS, type AppIcon as AppIconKey, type AppLayout } from '@/modules/apps/constants';
import { APP_ICON_COMPONENTS } from '@/components/apps/AppIcon';
import { LocalTime } from '@/components/LocalTime';

type PublishState = {
  workflowName: string;
  workspaceSlug: string;
  explanation: string; // what the AI said it does
  app: {
    slug: string;
    name: string;
    description: string;
    icon: string;
    layout: string;
    isActive: boolean;
    version: number | null;
    publishedAt: string | null;
  } | null;
};

const input =
  'w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm text-zinc-900 dark:text-white focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500';

export function PublishDialog({
  workflowId,
  save,
  onClose,
}: {
  workflowId: string;
  save: () => Promise<string | null>; // saves the canvas; the revision that is, or null when it didn't work
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, setState] = useState<PublishState | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState<AppIconKey>('sparkles');
  const [layout, setLayout] = useState<AppLayout>('form_result');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [breaking, setBreaking] = useState<string[]>([]);
  const [published, setPublished] = useState<{ slug: string; version: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    attempt(() => loadPublishState(workflowId)).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setErrors([result.error]);
        return;
      }
      const data = result.data as PublishState;
      setState(data);
      setName(data.app?.name ?? data.workflowName);
      setDescription(data.app ? data.app.description : data.explanation);
      if (data.app && (APP_ICONS as readonly string[]).includes(data.app.icon)) setIcon(data.app.icon as AppIconKey);
      if (data.app?.layout === 'list_detail') setLayout('list_detail');
    });
    return () => {
      cancelled = true;
    };
  }, [workflowId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const publish = async (acknowledgeBreaking = false) => {
    setBusy(true);
    setErrors([]);
    try {
      // Publish freezes the saved workflow, so save what is on the canvas first.
      const revision = await save();
      if (!revision) {
        setErrors(['The canvas could not be saved, so nothing was published. Close this window to see why.']);
        return;
      }
      const outcome = await publishWorkflowApp(workflowId, { name, description, icon, layout, acknowledgeBreaking }, revision);
      if (outcome.ok) {
        setBreaking([]);
        setPublished({ slug: outcome.slug, version: outcome.version });
        router.refresh();
      } else if ('breaking' in outcome) {
        setBreaking(outcome.breaking);
      } else if ('errors' in outcome) {
        setErrors(outcome.errors);
      } else {
        setErrors([outcome.error]);
      }
    } catch {
      setErrors(['Publishing failed. Check your connection and try again.']);
    } finally {
      setBusy(false);
    }
  };

  const unpublish = async () => {
    if (!confirm('Remove this app from the sidebar? Its run history is kept, and you can publish it again later.')) return;
    setBusy(true);
    const result = await attempt(() => unpublishWorkflowApp(workflowId));
    setBusy(false);
    if (!result.ok) return setErrors([result.error]);
    setState((current) => (current?.app ? { ...current, app: { ...current.app, isActive: false } } : current));
    router.refresh();
  };

  const appHref = (slug: string) => `/w/${state?.workspaceSlug}/apps/${slug}`;
  const live = state?.app?.isActive && state.app.version !== null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="publish-title"
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 px-6 py-4">
          <h2 id="publish-title" className="flex items-center gap-2 text-lg font-semibold text-zinc-900 dark:text-white">
            <Rocket className="h-5 w-5 text-pink-500" />
            Publish as app
          </h2>
          <button onClick={onClose} disabled={busy} className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {!state && errors.length === 0 ? (
          <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-zinc-400" /></div>
        ) : published ? (
          <div className="space-y-4 p-6">
            <p className="text-sm text-zinc-700 dark:text-zinc-300">
              <span className="font-semibold">{name}</span> version {published.version} is live in the sidebar under Apps.
              Later edits on the canvas do not change it until you publish again.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={onClose} className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-4 py-2 text-sm text-zinc-700 dark:text-zinc-300">
                Keep editing
              </button>
              <Link href={appHref(published.slug)} className="inline-flex items-center gap-2 rounded-lg bg-pink-600 px-4 py-2 text-sm font-semibold text-white hover:bg-pink-500">
                Open app <ExternalLink className="h-4 w-4" />
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-5 p-6">
            {live && state?.app && (
              <div className="flex items-center justify-between rounded-lg bg-zinc-100 dark:bg-zinc-800/70 px-3 py-2 text-xs text-zinc-600 dark:text-zinc-400">
                <span>
                  Live: version {state.app.version}
                  {state.app.publishedAt && <> · published <LocalTime iso={state.app.publishedAt} style="date" /></>}
                </span>
                <Link href={appHref(state.app.slug)} className="font-medium text-pink-600 hover:underline">Open</Link>
              </div>
            )}

            <label className="block space-y-1">
              <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">Name</span>
              <input className={input} value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
            </label>

            <label className="block space-y-1">
              <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">Description <span className="font-normal text-zinc-500">(optional)</span></span>
              <textarea className={input} rows={2} maxLength={280} value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>

            <div className="space-y-1">
              <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">Icon</span>
              <div className="flex flex-wrap gap-1.5">
                {APP_ICONS.map((key) => {
                  const Icon = APP_ICON_COMPONENTS[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setIcon(key)}
                      aria-label={key}
                      aria-pressed={icon === key}
                      className={`rounded-lg border p-2 transition-colors ${
                        icon === key
                          ? 'border-pink-500 bg-pink-500/15 text-pink-500'
                          : 'border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:border-zinc-400'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </button>
                  );
                })}
              </div>
            </div>

            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium text-zinc-800 dark:text-zinc-200">Layout</legend>
              {APP_LAYOUTS.map((option) => (
                <label key={option.value} className="flex cursor-pointer items-start gap-2 text-sm">
                  <input type="radio" name="layout" className="mt-1 accent-pink-600" checked={layout === option.value}
                    onChange={() => setLayout(option.value)} />
                  <span>
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">{option.label}</span>
                    <span className="block text-xs text-zinc-500">{option.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            {errors.length > 0 && (
              <div role="alert" className="rounded-lg border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-200">
                <p className="font-medium">Fix these before publishing:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">{errors.map((error) => <li key={error}>{error}</li>)}</ul>
              </div>
            )}

            {breaking.length > 0 && (
              <div role="alert" className="rounded-lg border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
                <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4" /> These input changes can break how people use the app:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">{breaking.map((change) => <li key={change}>{change}</li>)}</ul>
                <button onClick={() => publish(true)} disabled={busy}
                  className="mt-3 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-60">
                  Publish anyway
                </button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {live ? (
                <button onClick={unpublish} disabled={busy} className="text-sm text-zinc-500 hover:text-red-600 disabled:opacity-60">
                  Unpublish
                </button>
              ) : <span />}
              <button
                onClick={() => publish(false)}
                disabled={busy || !name.trim() || !state}
                className="inline-flex items-center gap-2 rounded-lg bg-pink-600 px-5 py-2 text-sm font-semibold text-white hover:bg-pink-500 disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
                {live ? 'Publish new version' : 'Publish'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
