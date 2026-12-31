/**
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { Edge, Node } from '@xyflow/react';

jest.mock('server-only', () => ({}));
jest.mock('@/lib/db', () => ({ db: {} }));
const savedRecords: unknown[] = [];
jest.mock('@/modules/apps/records', () => ({
  saveAppRecord: async (input: { data: unknown }) => {
    savedRecords.push(input.data);
    return `record-${savedRecords.length}`;
  },
}));
jest.mock('@/integrations/ai/structured-ai', () => ({
  getStructuredAI: () => ({
    name: 'test',
    generate: async ({ fields, attachments }: { fields: { name: string; type: string }[]; attachments?: unknown[] }) => ({
      values: Object.fromEntries(fields.map((field) => [field.name, field.type === 'number' ? 5 : `${field.name} (${attachments?.length ?? 0} files)`])),
      tokens: { inputTokens: 0, outputTokens: 0 },
    }),
  }),
}));

import { evaluateCondition, runGraph, buildExtractRequest, buildVariableScope, interpolateJson } from '@/lib/execution/engine';
import { isPrivateAddress, parseHeaders, assertPublicUrl, safeLookup } from '@/lib/execution/http-node';
import { checkAll } from '../test-checks';
import { jsonSchemaForFields, toolName } from '../mcp';
import { interpolateHeaderLines, interpolateUrl } from '@/lib/execution/engine';
import { WORKFLOW_TEMPLATES } from '../templates';
import { checkWorkflowForPublish, injectInputs, resultFromRun } from '../graph';
import { validateInputs } from '../fields';

const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string, targetHandle = 'Input'): Edge => ({
  id: `${source}-${sourceHandle}-${target}`,
  source,
  sourceHandle,
  target,
  targetHandle,
});

describe('conditions', () => {
  it('compares values', () => {
    expect(evaluateCondition('5', 'greater_than', '3')).toBe(true);
    expect(evaluateCondition(2, 'greater_than', '3')).toBe(false);
    expect(evaluateCondition('Billing', 'equals', 'billing')).toBe(true);
    expect(evaluateCondition(['go', 'rust'], 'contains', 'Rust')).toBe(true);
    expect(evaluateCondition('', 'is_empty', '')).toBe(true);
    expect(evaluateCondition('yes', 'is_true', '')).toBe(true);
    expect(() => evaluateCondition('abc', 'less_than', '3')).toThrow(/two numbers/);
  });
});

describe('branching, pausing and resuming', () => {
  const nodes = [
    node('in', 'requestInputs', { fields: [{ id: 'n', name: 'n', value: 7 }] }),
    node('check', 'conditionNode', { left: '{{inputs.n}}', operator: 'greater_than', right: '5' }),
    node('big', 'templateNode', { template: 'big {{inputs.n}}' }),
    node('small', 'templateNode', { template: 'small {{inputs.n}}' }),
    node('review', 'humanReviewNode', { title: 'Check {{inputs.n}}', instructions: 'Look' }),
    node('save', 'saveRecordNode', { collection: 'numbers' }),
    node('out', 'responseNode'),
  ];
  const edges = [
    edge('in', 'n', 'check'),
    edge('check', 'True', 'big'),
    edge('check', 'False', 'small'),
    edge('big', 'Text', 'review'),
    edge('review', 'Approved', 'save'),
    edge('save', 'Record', 'out', 'result'),
    edge('small', 'Text', 'out', 'result'),
  ];
  const runtime = { workspaceId: 'w', workflowId: 'wf', runId: 'r' };

  it('takes one branch, skips the other and pauses at review', async () => {
    const first = await runGraph(nodes, edges, { runtime });
    expect(first.status).toBe('waiting');
    expect(first.waiting).toEqual([{ nodeId: 'review', title: 'Check 7', instructions: 'Look', value: 'big 7' }]);
    expect(first.state.skipped).toEqual(['small']);
    expect(first.state.outputs.out).toBeUndefined();

    // Resume with an edited approval: earlier steps are reused, not run again.
    savedRecords.length = 0;
    const resumed = await runGraph(nodes, edges, { runtime: { ...runtime, decisions: { review: { approved: true, value: 'BIG 7 (checked)' } } }, initial: first.state });
    expect(resumed.status).toBe('success');
    expect(savedRecords).toEqual([{ value: 'BIG 7 (checked)' }]);
    expect(resultFromRun({ nodes }, Object.fromEntries(Object.entries(resumed.state.outputs).map(([id, output]) => [id, output.output])))).toEqual({ value: 'BIG 7 (checked)' });
    expect(resumed.details.find((detail) => detail.id === 'small')?.status).toBe('skipped');
  });

  it('skips everything after a rejection', async () => {
    const first = await runGraph(nodes, edges, { runtime });
    const rejected = await runGraph(nodes, edges, { runtime: { ...runtime, decisions: { review: { approved: false, value: 'big 7' } } }, initial: first.state });
    expect(rejected.status).toBe('success');
    expect(rejected.state.skipped).toEqual(expect.arrayContaining(['small', 'save', 'out']));
  });

  it('takes the False branch without pausing', async () => {
    const low = injectInputs(nodes, { n: 2 });
    const result = await runGraph(low, edges, { runtime });
    expect(result.status).toBe('success');
    expect(result.state.outputs.out.output).toBe('small 2');
    expect(result.state.skipped).toEqual(expect.arrayContaining(['big', 'review', 'save']));
  });

  it('approves automatically and saves nothing in test runs', async () => {
    savedRecords.length = 0;
    const result = await runGraph(nodes, edges, { runtime: { ...runtime, mode: 'test' } });
    expect(result.status).toBe('success');
    expect(savedRecords).toEqual([]);
    expect(result.state.outputs.out.output).toEqual({ value: 'big 7' });
  });

  it('retries from the failed step without repeating earlier ones', async () => {
    const failing = [node('in', 'requestInputs', { fields: [{ name: 'x', value: 'hello' }] }), node('save', 'saveRecordNode'), node('bad', 'conditionNode', { left: 'x', operator: 'less_than', right: '1' })];
    const failingEdges = [edge('in', 'x', 'save'), edge('save', 'Record', 'bad')];
    savedRecords.length = 0;
    const failed = await runGraph(failing, [...failingEdges], { runtime });
    expect(failed.status).toBe('failed');
    expect(failed.failedNodeId).toBe('bad');
    expect(savedRecords).toHaveLength(1);

    const fixed = failing.map((item) => (item.id === 'bad' ? { ...item, data: { left: '0', operator: 'less_than', right: '1' } } : item));
    const retried = await runGraph(fixed, failingEdges, { runtime, initial: failed.state });
    expect(retried.status).toBe('success');
    expect(savedRecords).toHaveLength(1);
  });
});

describe('branch rules', () => {
  it('skips a step on the untaken branch even when it also has a form input', async () => {
    const nodes = [
      node('in', 'requestInputs', { fields: [{ name: 'email', value: 'a@b.c' }, { name: 'ok', value: 'no' }] }),
      node('check', 'conditionNode', { left: '{{inputs.ok}}', operator: 'equals', right: 'yes' }),
      node('send', 'saveRecordNode'),
      node('out', 'responseNode'),
    ];
    const edges = [edge('in', 'ok', 'check'), edge('check', 'True', 'send'), edge('in', 'email', 'send'), edge('check', 'False', 'out', 'result')];
    savedRecords.length = 0;
    const result = await runGraph(nodes, edges, { runtime: { workspaceId: 'w', workflowId: 'wf', runId: 'r' } });
    expect(result.status).toBe('success');
    expect(result.state.skipped).toEqual(['send']);
    expect(savedRecords).toEqual([]);
    expect(result.state.outputs.out.output).toBe('no');
  });

  it('keeps a "Run selected" limit when it resumes after review', async () => {
    const nodes = [
      node('in', 'requestInputs', { fields: [{ name: 'x', value: 'v' }] }),
      node('review', 'humanReviewNode', { title: 'Check' }),
      node('after', 'templateNode', { template: 'after' }),
      node('other', 'templateNode', { template: 'other' }),
    ];
    const edges = [edge('review', 'Approved', 'after')];
    const first = await runGraph(nodes, edges, { targetNodeIds: ['review', 'after'] });
    expect(first.status).toBe('waiting');
    expect(first.state.targetNodeIds).toEqual(['review', 'after']);
    const resumed = await runGraph(nodes, edges, { initial: first.state, runtime: { decisions: { review: { approved: true, value: 'ok' } } } });
    expect(resumed.status).toBe('success');
    expect(Object.keys(resumed.state.outputs).sort()).toEqual(['after', 'review']);
  });
});

describe('extract from file', () => {
  it('sends PDFs and images as attachments', () => {
    const nodes = [
      node('in', 'requestInputs', { fields: [{ name: 'doc', value: 'data:application/pdf;base64,JVBERi0=' }] }),
      node('x', 'extractNode', { fields: [{ name: 'total', type: 'number' }] }),
    ];
    const edges = [edge('in', 'doc', 'x', 'File')];
    const outputs = new Map([['in', { doc: 'data:application/pdf;base64,JVBERi0=' }]]);
    const request = buildExtractRequest(nodes[1], edges, outputs, buildVariableScope(nodes));
    expect(request.attachments).toEqual([{ mediaType: 'application/pdf', data: 'JVBERi0=' }]);
    expect(request.context).toBe('');
  });

  it('accepts PDF data URLs in file inputs', () => {
    const fields = [{ id: 'f', name: 'f', label: 'F', type: 'file' as const, required: true }];
    expect(validateInputs(fields, { f: 'data:application/pdf;base64,JVBERi0=' }).ok).toBe(true);
    expect(validateInputs(fields, { f: 'data:text/html;base64,PGh0bWw+' }).ok).toBe(false);
  });
});

describe('HTTP request guard', () => {
  it('blocks private addresses', async () => {
    expect(isPrivateAddress('127.0.0.1')).toBe(true);
    expect(isPrivateAddress('10.1.2.3')).toBe(true);
    expect(isPrivateAddress('169.254.169.254')).toBe(true);
    expect(isPrivateAddress('172.20.0.1')).toBe(true);
    expect(isPrivateAddress('::1')).toBe(true);
    expect(isPrivateAddress('::ffff:192.168.0.1')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    // IPv4-mapped / embedded forms, as the URL parser writes them
    expect(isPrivateAddress('::ffff:a9fe:a9fe')).toBe(true);
    expect(isPrivateAddress('::ffff:7f00:1')).toBe(true);
    expect(isPrivateAddress('::7f00:1')).toBe(true);
    expect(isPrivateAddress('64:ff9b::a9fe:a9fe')).toBe(true);
    expect(isPrivateAddress('2002:a9fe:a9fe::1')).toBe(true);
    expect(isPrivateAddress('fec0::1')).toBe(true);
    expect(isPrivateAddress('::ffff:8.8.8.8')).toBe(false);
    expect(isPrivateAddress('2606:4700:4700::1111')).toBe(false);
    await expect(assertPublicUrl('http://[::ffff:169.254.169.254]/latest')).rejects.toThrow(/private/);
    await expect(assertPublicUrl('http://[::ffff:127.0.0.1]:8080/')).rejects.toThrow(/private/);
    await expect(assertPublicUrl('http://localhost:3000')).rejects.toThrow(/local/);
    await expect(assertPublicUrl('http://169.254.169.254/latest')).rejects.toThrow(/private/);
    await expect(assertPublicUrl('file:///etc/passwd')).rejects.toThrow(/http/);
  });

  it('checks the address the socket will connect to (no DNS rebinding)', async () => {
    const error = await new Promise<Error | null>((resolve) => safeLookup('localhost', {}, (err) => resolve(err)));
    expect(error?.message).toMatch(/private/);
  });

  it('fills JSON templates safely', () => {
    const values = { inputs: { note: 'He said "hi"\nbye', tags: ['a', 'b'], n: 3 } };
    const body = interpolateJson('{"note": "{{inputs.note}}", "tags": {{inputs.tags}}, "n": {{inputs.n}}, "missing": {{inputs.x}}}', values);
    expect(JSON.parse(body)).toEqual({ note: 'He said "hi"\nbye', tags: ['a', 'b'], n: 3, missing: null });
    expect(interpolateJson('{"a": "x \\" {{inputs.n}}"}', values)).toBe('{"a": "x \\" 3"}');
  });

  it('parses headers and drops unsafe ones', () => {
    expect(parseHeaders('Authorization: Bearer x\nHost: evil')).toEqual({ Authorization: 'Bearer x' });
    expect(parseHeaders('{"X-Key": 1}')).toEqual({ 'X-Key': '1' });
  });
});

describe('test checks and MCP schemas', () => {
  it('grades results', () => {
    const result = { category: 'Billing', urgency: 4, tags: ['a'] };
    const graded = checkAll(result, [
      { path: 'category', operator: 'equals', value: 'billing' },
      { path: 'urgency', operator: 'gte', value: '4' },
      { path: 'tags', operator: 'not_empty', value: '' },
      { path: '', operator: 'contains', value: 'zzz' },
    ]);
    expect(graded.passed).toBe(false);
    expect(graded.checks.map((check) => check.passed)).toEqual([true, true, true, false]);
  });

  it('describes app inputs as JSON Schema', () => {
    expect(toolName('resume-screener')).toBe('run_resume_screener');
    expect(
      jsonSchemaForFields([
        { id: 'a', name: 'plan', label: 'Plan', type: 'dropdown', required: true, options: ['Free'] },
        { id: 'b', name: 'n', label: 'N', type: 'number', required: false },
        { id: 'c', name: 'ok', label: 'Ok', type: 'checkbox', required: true },
      ])
    ).toEqual({
      type: 'object',
      properties: {
        plan: { type: 'string', enum: ['Free'], description: 'Plan' },
        n: { type: 'number', description: 'N' },
        ok: { type: 'boolean', description: 'Ok' },
      },
      required: ['plan'],
      additionalProperties: false,
    });
  });

  it('all templates, including DocFlow, are publishable', () => {
    expect(WORKFLOW_TEMPLATES.map((template) => template.id)).toEqual(['docflow', 'support-triage', 'resume-screener', 'photo-totals']);
    for (const template of WORKFLOW_TEMPLATES) {
      const { nodes, edges } = template.build();
      expect(checkWorkflowForPublish(nodes, edges).errors).toEqual([]);
    }
  });
});

describe('HTTP step value escaping', () => {
  it('encodes values in the path and query but not a whole URL', () => {
    const values = { inputs: { q: 'a&delete=true#x', id: '../admin', url: 'https://api.example.com/v1?x=1' } };
    expect(interpolateUrl('https://api.example.com/items/{{inputs.id}}?q={{inputs.q}}', values)).toBe(
      'https://api.example.com/items/..%2Fadmin?q=a%26delete%3Dtrue%23x'
    );
    expect(interpolateUrl('{{inputs.url}}', values)).toBe('https://api.example.com/v1?x=1');
  });

  it('keeps a value from starting a new header line', () => {
    const headers = interpolateHeaderLines('X-Name: {{inputs.name}}', { inputs: { name: 'x\r\nAuthorization: Bearer evil' } });
    expect(headers.split('\n')).toHaveLength(1);
  });
});
