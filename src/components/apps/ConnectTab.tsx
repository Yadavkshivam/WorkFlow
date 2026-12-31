'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Copy, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { addApiKey, loadApiKeys, loadTriggerSettings, removeApiKey, saveTriggerSettings } from '@/actions/apps';
import type { PublishedField } from '@/modules/apps/fields';
import { attempt } from '@/lib/requests';
import { AppForm, initialFormValues, type FormValues } from './AppForm';
import { LocalTime } from '@/components/LocalTime';

type Settings = {
  apiEnabled: boolean;
  mcpEnabled: boolean;
  scheduleInterval: 'hourly' | 'daily' | 'weekly' | null;
  scheduleInputs: Record<string, unknown>;
  nextScheduledAt: string | null;
  slug: string;
};
type ApiKey = { id: string; name: string; prefix: string; lastUsedAt: string | null; createdAt: string };

function Code({ children }: { children: string }) {
  return (
    <div className="group relative">
      <pre className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-300">{children}</pre>
      <button type="button" title="Copy" onClick={() => navigator.clipboard?.writeText(children)}
        className="absolute right-2 top-2 rounded p-1 text-zinc-500 opacity-0 hover:bg-zinc-800 hover:text-white group-hover:opacity-100">
        <Copy className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function asFormValues(fields: PublishedField[], saved: Record<string, unknown>): FormValues {
  const values = initialFormValues(fields);
  for (const field of fields) {
    const value = saved[field.name];
    if (value === undefined || value === null) continue;
    values[field.name] = Array.isArray(value) ? value.join('\n') : typeof value === 'number' ? String(value) : value;
  }
  return values;
}

// Ways to start the app besides the form: webhook/API, MCP (AI tools) and a schedule.
export function ConnectTab({ appId, fields, canAdmin }: { appId: string; fields: PublishedField[]; canAdmin: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [typed, setTyped] = useState<FormValues>({}); // schedule values changed since the last save
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [keyName, setKeyName] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [origin, setOrigin] = useState('');
  const { slug: workspaceSlug } = useParams<{ slug: string }>();

  const refreshKeys = useCallback(async () => {
    if (!canAdmin) return;
    const result = await attempt(loadApiKeys);
    if (result.ok) setKeys(result.data as ApiKey[]);
  }, [canAdmin]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrigin(window.location.origin);
    attempt(() => loadTriggerSettings(appId)).then((result) => {
      if (!result.ok) return setMessage(result.error);
      setSettings(result.data as Settings);
    });
    void refreshKeys();
  }, [appId, refreshKeys]);

  const scheduleValues = { ...asFormValues(fields, settings?.scheduleInputs ?? {}), ...typed };

  if (!settings) return message ? <p className="text-sm text-red-400">{message}</p> : <Loader2 className="h-5 w-5 animate-spin text-zinc-500" />;

  const save = async (next: Settings) => {
    setSaving(true);
    setErrors({});
    setMessage(null);
    const result = await attempt(() => saveTriggerSettings(appId, {
      apiEnabled: next.apiEnabled,
      mcpEnabled: next.mcpEnabled,
      scheduleInterval: next.scheduleInterval,
      scheduleInputs: scheduleValues,
    }), scheduleValues);
    setSaving(false);
    if (!result.ok) {
      if ('fieldErrors' in result) {
        setErrors(result.fieldErrors);
        setMessage('Not saved. The schedule needs a value in the marked fields.');
      } else setMessage(result.error);
      return;
    }
    const reloaded = await attempt(() => loadTriggerSettings(appId));
    if (reloaded.ok) {
      setSettings(reloaded.data as Settings);
      setTyped({});
    }
    setMessage('Saved.');
  };

  const runUrl = `${origin}/api/public/apps/${settings.slug}/runs`;
  const example = Object.fromEntries(fields.slice(0, 3).map((field) => [field.name, field.type === 'number' ? 1 : field.type === 'checkbox' ? true : field.type === 'list' ? ['item'] : '…']));
  const card = 'space-y-3 rounded-xl border border-zinc-800 p-5';
  const toggle = (label: string, checked: boolean, onChange: (value: boolean) => void) => (
    <label className="flex items-center gap-2 text-sm font-medium text-zinc-200">
      <input type="checkbox" className="h-4 w-4 accent-purple-600" checked={checked} disabled={!canAdmin || saving} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );

  return (
    <div className="space-y-6">
      {!canAdmin && <p className="text-sm text-zinc-500">Only admins can change how this app is exposed.</p>}
      {message && <p role="status" className={`text-sm ${message === 'Saved.' ? 'text-emerald-400' : 'text-red-400'}`}>{message}</p>}

      <section className={card}>
        <h3 className="text-sm font-medium text-zinc-200">Chrome extension</h3>
        <p className="text-sm text-zinc-400">
          Everyone who connected their Chrome to this workspace can already use this app on any web page. To connect yours, click the NextFlow icon in Chrome and press Connect.{' '}
          <Link href={`/w/${workspaceSlug}/settings#chrome`} className="text-purple-300 underline underline-offset-2">Connected browsers</Link>
        </p>
      </section>

      <section className={card}>
        {toggle('Webhook / API', settings.apiEnabled, (value) => save({ ...settings, apiEnabled: value }))}
        <p className="text-sm text-zinc-400">Start a run from another system with a workspace API key. Send the form values as JSON; poll the status URL for the result.</p>
        <Code>{`curl -X POST ${runUrl} \\
  -H "Authorization: Bearer $NEXTFLOW_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({ inputs: example })}'

# → {"runId":"…","statusUrl":"${origin}/api/public/apps/runs/<runId>"}`}</Code>
      </section>

      <section className={card}>
        {toggle('Expose to AI (MCP)', settings.mcpEnabled, (value) => save({ ...settings, mcpEnabled: value }))}
        <p className="text-sm text-zinc-400">
          Adds this app as a tool on the workspace MCP server, so AI assistants can run it. Add a remote MCP server with this URL and the header
          <code className="mx-1 rounded bg-zinc-800 px-1">Authorization: Bearer &lt;API key&gt;</code>.
        </p>
        <Code>{`${origin}/api/public/mcp`}</Code>
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-zinc-200">Schedule</span>
          <select
            className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm"
            value={settings.scheduleInterval ?? ''}
            disabled={!canAdmin || saving}
            onChange={(event) => setSettings({ ...settings, scheduleInterval: (event.target.value || null) as Settings['scheduleInterval'] })}
          >
            <option value="">Off</option>
            <option value="hourly">Every hour</option>
            <option value="daily">Every day</option>
            <option value="weekly">Every week</option>
          </select>
          {settings.nextScheduledAt && (
            <span className="text-xs text-zinc-500">Next run: <LocalTime iso={settings.nextScheduledAt} style="full" /></span>
          )}
        </div>
        {settings.scheduleInterval && (
          <>
            <p className="text-sm text-zinc-400">Scheduled runs use these values:</p>
            <AppForm
              fields={fields}
              values={scheduleValues}
              errors={errors}
              disabled={!canAdmin || saving}
              onChange={(name, value) => setTyped((current) => ({ ...current, [name]: value }))}
              onFieldError={(name, error) => setErrors((current) => ({ ...current, [name]: error }))}
            />
          </>
        )}
        {canAdmin && (
          <button type="button" disabled={saving} onClick={() => save(settings)}
            className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-500 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save schedule'}
          </button>
        )}
        <p className="text-xs text-zinc-500">Needs the cron call to /api/cron/apps (set up in .github/workflows/app-schedules.yml) every few minutes.</p>
      </section>

      {canAdmin && (
        <section className={card}>
          <h3 className="flex items-center gap-2 text-sm font-medium text-zinc-200"><KeyRound className="h-4 w-4" /> Workspace API keys</h3>
          <p className="text-sm text-zinc-400">One key works for every app with API or MCP access turned on in this workspace.</p>
          {newKey && (
            <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3">
              <p className="text-sm text-emerald-200">Copy this key now. It will not be shown again.</p>
              <Code>{newKey}</Code>
            </div>
          )}
          <ul className="divide-y divide-zinc-800">
            {(keys ?? []).map((key) => (
              <li key={key.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="font-medium text-zinc-200">{key.name}</span>
                <code className="text-xs text-zinc-500">{key.prefix}…</code>
                <span className="text-xs text-zinc-500">
                  {key.lastUsedAt ? <>used <LocalTime iso={key.lastUsedAt} style="date" /></> : 'never used'}
                </span>
                <button type="button" title="Revoke" className="ml-auto text-zinc-500 hover:text-red-400" onClick={async () => {
                  if (!confirm(`Revoke "${key.name}"? Anything using it stops working.`)) return;
                  const result = await attempt(() => removeApiKey(key.id));
                  if (!result.ok) setMessage(`"${key.name}" was not revoked. ${result.error}`);
                  void refreshKeys();
                }}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <input className="flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm" placeholder="Key name, e.g. Zapier" value={keyName}
              maxLength={60} onChange={(event) => setKeyName(event.target.value)} />
            <button type="button" disabled={!keyName.trim()} onClick={async () => {
              const result = await attempt(() => addApiKey(keyName));
              if (!result.ok) return setMessage(result.error);
              setNewKey(result.data!.key);
              setKeyName('');
              void refreshKeys();
            }} className="rounded-md bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-900 hover:bg-white disabled:opacity-50">
              Create key
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
