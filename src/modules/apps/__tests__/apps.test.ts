import { describe, it, expect, jest } from '@jest/globals';
import type { Edge, Node } from '@xyflow/react';
import {
  breakingInputChanges,
  fieldDefinitionErrors,
  inputsForHistory,
  toPublishedField,
  validateInputs,
  type PublishedField,
} from '../fields';
import { checkWorkflowForPublish, injectInputs, resultFromRun } from '../graph';
import { WORKFLOW_TEMPLATES } from '../templates';
import { slugify } from '../constants';
import { executeWorkflow, interpolate, buildStructuredRequest, buildVariableScope } from '@/lib/execution/engine';

jest.mock('@/integrations/ai/structured-ai', () => ({
  getStructuredAI: () => ({
    name: 'test',
    generate: async ({ fields }: { fields: { name: string; type: string }[] }) => ({
      values: Object.fromEntries(fields.map((field) => [field.name, field.type === 'number' ? 87 : `value of ${field.name}`])),
      tokens: { inputTokens: 0, outputTokens: 0 },
    }),
  }),
}));

const field = (overrides: Partial<PublishedField>): PublishedField => ({
  id: overrides.name ?? 'f',
  name: 'f',
  label: 'F',
  type: 'text',
  required: false,
  ...overrides,
});

describe('input fields', () => {
  it('reads legacy canvas fields', () => {
    expect(toPublishedField({ id: 'a', name: 'text_field', type: 'text_field', value: 'x' })).toEqual({
      id: 'a',
      name: 'text_field',
      label: 'Text field',
      type: 'text',
      required: false,
    });
    expect(toPublishedField({ name: 'photo', type: 'image_field' }).type).toBe('image');
    expect(toPublishedField({ name: 'plan', type: 'dropdown', options: ['A', ' A ', '', 'B'] }).options).toEqual(['A', 'B']);
  });

  it('flags bad definitions', () => {
    expect(fieldDefinitionErrors([field({ name: 'a.b' })])[0]).toMatch(/no dots/);
    expect(fieldDefinitionErrors([field({ name: 'x' }), field({ name: 'X' })])[0]).toMatch(/unique/);
    expect(fieldDefinitionErrors([field({ name: 'p', type: 'dropdown', options: [] })])[0]).toMatch(/option/);
  });

  it('validates and types submitted values', () => {
    const fields = [
      field({ name: 'title', required: true }),
      field({ name: 'count', type: 'number' }),
      field({ name: 'plan', type: 'dropdown', options: ['Free', 'Pro'], required: true }),
      field({ name: 'agree', type: 'checkbox' }),
      field({ name: 'skills', type: 'list' }),
      field({ name: 'due', type: 'date' }),
    ];
    const result = validateInputs(fields, {
      title: ' Hello ',
      count: '4.5',
      plan: 'Pro',
      agree: true,
      skills: 'go\n\n rust ',
      due: '2026-12-31',
      extra: 'dropped',
    });
    expect(result).toEqual({
      ok: true,
      values: { title: 'Hello', count: 4.5, plan: 'Pro', agree: true, skills: ['go', 'rust'], due: '2026-12-31' },
    });
  });

  it('reports field errors', () => {
    const fields = [
      field({ name: 'title', required: true }),
      field({ name: 'count', type: 'number' }),
      field({ name: 'plan', type: 'dropdown', options: ['Free'] }),
      field({ name: 'photo', type: 'image' }),
      field({ name: 'due', type: 'date' }),
    ];
    const result = validateInputs(fields, { title: '  ', count: 'abc', plan: 'Gold', photo: 'data:text/html;base64,AAAA', due: '2026-02-30x' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.fieldErrors).sort()).toEqual(['count', 'due', 'photo', 'plan', 'title']);
  });

  it('fills defaults for empty optional fields', () => {
    const result = validateInputs(
      [field({ name: 'a' }), field({ name: 'n', type: 'number' }), field({ name: 'c', type: 'checkbox' }), field({ name: 'l', type: 'list' })],
      {}
    );
    expect(result).toEqual({ ok: true, values: { a: '', n: null, c: false, l: [] } });
  });

  it('detects breaking changes', () => {
    const before = [field({ name: 'a' }), field({ name: 'b', type: 'dropdown', options: ['x', 'y'] }), field({ name: 'c' })];
    const after = [field({ name: 'a', type: 'number' }), field({ name: 'b', type: 'dropdown', options: ['x'] }), field({ name: 'c', required: true }), field({ name: 'd', required: true }), field({ name: 'e' })];
    expect(breakingInputChanges(before, after)).toHaveLength(4);
    expect(breakingInputChanges(before, before)).toEqual([]);
    expect(breakingInputChanges([field({ name: 'gone' })], [])[0]).toMatch(/removed/);
  });

  it('keeps history small', () => {
    const fields = [field({ name: 'photo', type: 'image' }), field({ name: 'note' })];
    expect(inputsForHistory(fields, { photo: 'data:image/png;base64,AAAA', note: 'hi' })).toEqual({ photo: '[image]', note: 'hi' });
  });
});

describe('publish checks', () => {
  const nodes: Node[] = [
    {
      id: 'in',
      type: 'requestInputs',
      position: { x: 0, y: 0 },
      selected: true,
      data: { fields: [{ id: 'q', name: 'question', type: 'long_text', required: true, value: 'test value', label: 'Question' }], executionStatus: 'success' },
    },
    { id: 'out', type: 'responseNode', position: { x: 1, y: 0 }, data: { output: 'old result' } },
  ];
  const edges: Edge[] = [{ id: 'e', source: 'in', target: 'out', sourceHandle: 'question', targetHandle: 'result' }];

  it('returns a clean snapshot and the input schema', () => {
    const check = checkWorkflowForPublish(nodes, edges);
    expect(check.errors).toEqual([]);
    expect(check.fields).toEqual([{ id: 'q', name: 'question', label: 'Question', type: 'long_text', required: true }]);
    const inputNode = check.nodes.find((node) => node.id === 'in')!;
    expect((inputNode.data as any).fields[0].value).toBe('');
    expect((inputNode.data as any).executionStatus).toBeUndefined();
    expect(inputNode.selected).toBeUndefined();
    expect((check.nodes.find((node) => node.id === 'out')!.data as any).output).toBeUndefined();
  });

  it('rejects workflows without a result or with broken connections', () => {
    expect(checkWorkflowForPublish(nodes, []).errors.join(' ')).toMatch(/Connect a step to the Response node/);
    expect(checkWorkflowForPublish([nodes[1]], []).errors.join(' ')).toMatch(/Request Inputs/);
    const renamed = [{ ...nodes[0], data: { fields: [{ id: 'q', name: 'renamed', type: 'text_field', value: '' }] } }, nodes[1]];
    expect(checkWorkflowForPublish(renamed, edges).errors.join(' ')).toMatch(/no longer exists/);
    expect(checkWorkflowForPublish([...nodes, { id: 'x', type: 'mystery', position: { x: 0, y: 0 }, data: {} }], edges).errors.join(' ')).toMatch(/not supported/);
  });

  it('injects inputs and reads the result', () => {
    const injected = injectInputs(checkWorkflowForPublish(nodes, edges).nodes, { question: 'Why?' });
    expect((injected[0].data as any).fields[0].value).toBe('Why?');
    expect(resultFromRun({ nodes: injected }, { out: 'Because.' })).toBe('Because.');
  });

  it('every template is publishable', () => {
    for (const template of WORKFLOW_TEMPLATES) {
      const { nodes: templateNodes, edges: templateEdges } = template.build();
      expect(checkWorkflowForPublish(templateNodes, templateEdges).errors).toEqual([]);
    }
  });

  it('slugifies names', () => {
    expect(slugify('Resume Screener!')).toBe('resume-screener');
    expect(slugify('  ')).toBe('');
  });
});

describe('variables and new nodes', () => {
  it('resolves dotted references and lists', () => {
    expect(interpolate('{{inputs.name}} / {{Result.score}} / {{inputs.tags}}', {
      inputs: { name: 'Ada', tags: ['a', 'b'] },
      Result: { score: 9 },
    })).toBe('Ada / 9 / a\nb');
    expect(interpolate('{{System Prompt}}', { 'System Prompt': 'exact key' })).toBe('exact key');
  });

  it('builds the variable scope from the inputs node', () => {
    expect(buildVariableScope([{ id: 'in', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [{ name: 'a', value: 1 }] } }]))
      .toEqual({ inputs: { a: 1 } });
  });

  it('runs a template and an AI structured output node', async () => {
    const template = WORKFLOW_TEMPLATES.find((item) => item.id === 'resume-screener')!.build();
    const withValues = injectInputs(template.nodes, {
      job_description: 'Backend engineer',
      candidate: 'Ada',
      resume: 'Go, Postgres',
      must_haves: ['Go'],
    });
    const result = await executeWorkflow(withValues, template.edges);
    expect(result.outputs.brief).toContain('Resume of Ada:\nGo, Postgres');
    expect(result.outputs.brief).toContain('Must-have skills:\nGo');
    expect(result.outputs.response).toEqual({
      score: 87,
      strengths: 'value of strengths',
      gaps: 'value of gaps',
      recommendation: 'value of recommendation',
    });
  });

  it('passes connected values and form inputs to the AI request', () => {
    const nodes: Node[] = [
      { id: 'in', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [{ name: 'ticket', value: 'Help!' }] } },
      { id: 'ai', type: 'aiStructuredNode', position: { x: 0, y: 0 }, data: { instruction: 'Triage {{inputs.ticket}}', fields: [{ name: 'urgency', type: 'number' }, { name: 'bad name' }, { name: 'output' }] } },
    ];
    const edges: Edge[] = [{ id: 'e', source: 'in', target: 'ai', sourceHandle: 'ticket', targetHandle: 'Input' }];
    const outputs = new Map([['in', { ticket: 'Help!' }]]);
    const request = buildStructuredRequest(nodes[1], edges, outputs, buildVariableScope(nodes));
    expect(request).toEqual({ instruction: 'Triage Help!', context: 'Input: Help!', fields: [{ name: 'urgency', type: 'number' }] });
  });
});
