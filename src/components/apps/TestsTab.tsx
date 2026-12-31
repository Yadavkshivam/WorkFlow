'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Play, Plus, Trash2, XCircle } from 'lucide-react';
import { addTestCase, loadTestCases, removeTestCase, runAppTests } from '@/actions/apps';
import type { PublishedField } from '@/modules/apps/fields';
import { EXPECTATION_LABELS, EXPECTATION_OPERATORS, type Expectation } from '@/modules/apps/test-checks';
import { attempt, pollUntilDone } from '@/lib/requests';
import { AppForm, initialFormValues, type FormValues } from './AppForm';

type TestCase = {
  id: string;
  name: string;
  inputs: Record<string, unknown>;
  expectations: Expectation[];
  lastStatus: string | null;
  lastDetails: { checks?: { expectation: Expectation; passed: boolean; actual: string }[]; error?: string } | null;
  lastRunAt: string | null;
};

const control = 'rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-white focus:border-purple-500 focus:outline-none';

function describe(expectation: Expectation) {
  const target = expectation.path ? `"${expectation.path}"` : 'the result';
  return `${target} ${EXPECTATION_LABELS[expectation.operator]}${expectation.operator === 'not_empty' ? '' : ` "${expectation.value}"`}`;
}

// Saved examples with checks on the result. They run after every publish and
// on demand. Test runs approve reviews automatically and skip side effects.
export function TestsTab({ appId, fields, canEdit }: { appId: string; fields: PublishedField[]; canEdit: boolean }) {
  const [cases, setCases] = useState<TestCase[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [values, setValues] = useState<FormValues>(() => initialFormValues(fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [expectations, setExpectations] = useState<Expectation[]>([{ path: '', operator: 'not_empty', value: '' }]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const result = await attempt(() => loadTestCases(appId));
    if (result.ok) setCases(result.data as TestCase[]);
    else setMessage(result.error);
    return result.ok ? { ok: true as const, data: result.data as TestCase[] } : { ok: false as const, error: result.error, status: 0 };
  }, [appId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const anyRunning = cases?.some((testCase) => testCase.lastStatus === 'running') ?? false;
  useEffect(() => {
    if (!anyRunning) return;
    const stop = new AbortController();
    void pollUntilDone(async () => {
      const answer = await refresh();
      if (answer.ok) setMessage(null); // a lost request before it
      return answer;
    }, { isDone: (list) => !list.some((testCase) => testCase.lastStatus === 'running'), everyMs: 2_000, signal: stop.signal });
    return () => stop.abort();
  }, [anyRunning, refresh]);

  const save = async () => {
    setBusy(true);
    setErrors({});
    setMessage(null);
    const result = await attempt(() => addTestCase(appId, { name, inputs: values, expectations: expectations.filter((item) => item.operator === 'not_empty' || item.value.trim()) }), values);
    setBusy(false);
    if (!result.ok) {
      if ('fieldErrors' in result) setErrors(result.fieldErrors);
      else setMessage(result.error);
      return;
    }
    setAdding(false);
    setName('');
    setValues(initialFormValues(fields));
    setExpectations([{ path: '', operator: 'not_empty', value: '' }]);
    void refresh();
  };

  if (!cases) return message ? <p role="alert" className="text-sm text-red-400">{message}</p> : <Loader2 className="h-5 w-5 animate-spin text-zinc-500" />;
  const passed = cases.filter((testCase) => testCase.lastStatus === 'passed').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-zinc-400">
          {cases.length === 0 ? 'No test cases yet.' : `${passed} of ${cases.length} passing.`} Tests run after every publish.
        </p>
        {canEdit && (
          <div className="ml-auto flex gap-2">
            <button type="button" disabled={busy || cases.length === 0} onClick={async () => {
              setBusy(true);
              const result = await attempt(() => runAppTests(appId));
              setBusy(false);
              if (!result.ok) setMessage(result.error);
              void refresh();
            }} className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 hover:border-purple-500 disabled:opacity-50">
              <Play className="h-4 w-4" /> Run all
            </button>
            <button type="button" onClick={() => setAdding(!adding)} className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-purple-500">
              <Plus className="h-4 w-4" /> Add test case
            </button>
          </div>
        )}
      </div>
      {message && <p role="alert" className="text-sm text-red-400">{message}</p>}

      {adding && (
        <div className="space-y-5 rounded-xl border border-zinc-800 p-5">
          <label className="block space-y-1">
            <span className="text-sm font-medium text-zinc-200">Name</span>
            <input className={`${control} w-full`} value={name} maxLength={80} placeholder="Double charge is billing, urgent" onChange={(event) => setName(event.target.value)} />
          </label>
          <AppForm
            fields={fields}
            values={values}
            errors={errors}
            onChange={(field, value) => setValues((current) => ({ ...current, [field]: value }))}
            onFieldError={(field, error) => setErrors((current) => ({ ...current, [field]: error }))}
          />
          <div className="space-y-2">
            <p className="text-sm font-medium text-zinc-200">Checks on the result</p>
            {expectations.map((expectation, index) => (
              <div key={index} className="flex flex-wrap items-center gap-2">
                <input className={`${control} w-40`} placeholder="field (empty = all)" value={expectation.path}
                  onChange={(event) => setExpectations((list) => list.map((item, i) => (i === index ? { ...item, path: event.target.value } : item)))} />
                <select className={control} value={expectation.operator}
                  onChange={(event) => setExpectations((list) => list.map((item, i) => (i === index ? { ...item, operator: event.target.value as Expectation['operator'] } : item)))}>
                  {EXPECTATION_OPERATORS.map((operator) => <option key={operator} value={operator}>{EXPECTATION_LABELS[operator]}</option>)}
                </select>
                {expectation.operator !== 'not_empty' && (
                  <input className={`${control} flex-1 min-w-32`} placeholder="expected" value={expectation.value}
                    onChange={(event) => setExpectations((list) => list.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)))} />
                )}
                <button type="button" className="text-zinc-500 hover:text-red-400" onClick={() => setExpectations((list) => list.filter((_, i) => i !== index))}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            <button type="button" className="text-xs text-purple-400 hover:text-purple-300"
              onClick={() => setExpectations((list) => [...list, { path: '', operator: 'contains', value: '' }])}>
              + Add check
            </button>
          </div>
          <button type="button" disabled={busy || !name.trim()} onClick={save}
            className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-500 disabled:opacity-50">
            Save test case
          </button>
        </div>
      )}

      <ul className="space-y-3">
        {cases.map((testCase) => (
          <li key={testCase.id} className="rounded-xl border border-zinc-800 p-4">
            <div className="flex items-center gap-3">
              {testCase.lastStatus === 'passed' ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : testCase.lastStatus === 'failed' ? (
                <XCircle className="h-5 w-5 text-red-400" />
              ) : testCase.lastStatus === 'running' ? (
                <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
              ) : (
                <span className="h-5 w-5 rounded-full border border-zinc-600" />
              )}
              <span className="font-medium text-zinc-100">{testCase.name}</span>
              <span className="text-xs text-zinc-500">{testCase.lastStatus ?? 'not run yet'}</span>
              {canEdit && (
                <button type="button" className="ml-auto text-zinc-500 hover:text-red-400" title="Delete test case" onClick={async () => {
                  if (!confirm('Delete this test case?')) return;
                  const result = await attempt(() => removeTestCase(appId, testCase.id));
                  if (!result.ok) return setMessage(result.error);
                  void refresh();
                }}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
            {testCase.lastDetails?.error && <p className="mt-2 text-sm text-red-300">{testCase.lastDetails.error}</p>}
            <ul className="mt-2 space-y-1 text-sm">
              {(testCase.lastDetails?.checks ?? testCase.expectations.map((expectation) => ({ expectation, passed: null as boolean | null, actual: '' }))).map((check, index) => (
                <li key={index} className={check.passed === null ? 'text-zinc-400' : check.passed ? 'text-emerald-300' : 'text-red-300'}>
                  {check.passed === null ? '•' : check.passed ? '✓' : '✗'} {describe(check.expectation)}
                  {check.passed === false && <span className="text-zinc-500"> (got &quot;{check.actual}&quot;)</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
