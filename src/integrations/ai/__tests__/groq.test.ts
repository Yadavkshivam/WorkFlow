/**
 * @jest-environment node
 */
jest.mock('server-only', () => ({}));

import sharp from 'sharp';
import { z } from 'zod';
import { getInvoiceExtractor } from '../invoice-extractor';
import { getLeadAI } from '../lead-ai';
import { groqJson } from '../groq-json';
import { aiProvider } from '../provider';
import { getStructuredAI } from '../structured-ai';
import { getWorkflowAssistant } from '../workflow-assistant';
import { graphToSpec, specToGraph, type WorkflowSpec } from '@/modules/apps/assistant-spec';

const KEYS = ['ANTHROPIC_API_KEY', 'GROQ_API_KEY', 'AI_PROVIDER', 'WORKFLOW_AI_PROVIDER', 'GROQ_MAX_TOKENS_PER_REQUEST', 'GROQ_TEXT_MODEL'] as const;
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
const fetchMock = jest.fn();
const realFetch = global.fetch;

const answer = (content: unknown, finish = 'stop') =>
  new Response(JSON.stringify({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) }, finish_reason: finish }], usage: { prompt_tokens: 11, completion_tokens: 7 } }), { status: 200 });
const refuse = (status: number, headers: Record<string, string> = {}) => new Response(JSON.stringify({ error: { message: 'no' } }), { status, headers });
const sent = (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body);

const total = { schema: z.object({ total: z.number() }), system: 'Add up.', user: '+40 -60' };
const blank = { instruction: '', outputFields: [], template: '', prompt: '', systemPrompt: '', calculations: [], conditionLeft: '', conditionOperator: 'equals' as const, conditionRight: '', httpMethod: 'GET' as const, httpUrl: '', httpHeaders: '', httpBody: '', reviewTitle: '', reviewInstructions: '', collection: '' };
const profit: WorkflowSpec = {
  name: 'Profit', summary: 'Adds up a photo.',
  inputs: [{ name: 'photo', label: 'फोटो', type: 'image', required: true, options: [], helpText: '' }],
  steps: [{ ...blank, id: 'read', type: 'extractNode', label: 'Read', instruction: '+ is earned, - is spent', outputFields: [{ name: 'numbers', type: 'list', description: '' }] }, { ...blank, id: 'add', type: 'calculateNode', label: 'Add up', calculations: [{ name: 'total', formula: 'sum(numbers)', description: '' }] }],
  connections: [{ from: 'inputs', fromHandle: 'photo', to: 'read' }, { from: 'read', fromHandle: 'Result', to: 'add' }, { from: 'add', fromHandle: 'Result', to: 'result' }],
};

beforeEach(() => {
  for (const key of KEYS) delete process.env[key];
  process.env.GROQ_API_KEY = 'gsk_test';
  fetchMock.mockReset();
  global.fetch = fetchMock as never;
});
afterAll(() => {
  global.fetch = realFetch;
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('choosing a provider', () => {
  it('uses Groq when only its key is set, and keeps Anthropic for existing setups', () => {
    expect(aiProvider()).toBe('groq');
    process.env.ANTHROPIC_API_KEY = 'x';
    expect(aiProvider()).toBe('anthropic');
    process.env.AI_PROVIDER = 'groq';
    expect(aiProvider()).toBe('groq');
    expect(aiProvider('anthropic')).toBe('anthropic');
  });

  it('says what is missing', () => {
    delete process.env.GROQ_API_KEY;
    expect(() => aiProvider()).toThrow('Set GROQ_API_KEY or ANTHROPIC_API_KEY');
    process.env.AI_PROVIDER = 'groq';
    expect(() => aiProvider()).toThrow('GROQ_API_KEY is not set');
  });
});

describe('groqJson', () => {
  it('asks for the strict format and returns typed data', async () => {
    fetchMock.mockResolvedValueOnce(answer({ total: -20 }));
    expect(await groqJson(total)).toEqual({ data: { total: -20 }, model: 'openai/gpt-oss-120b', tokens: { inputTokens: 11, outputTokens: 7 } });
    expect(sent().response_format.json_schema).toEqual(expect.objectContaining({ strict: true, schema: expect.objectContaining({ additionalProperties: false, required: ['total'] }) }));
  });

  it('moves to the next model when one has used up its limit', async () => {
    fetchMock.mockResolvedValueOnce(refuse(429, { 'retry-after': '40' })).mockResolvedValueOnce(answer({ total: 1 }));
    expect((await groqJson(total)).model).toBe('qwen/qwen3.8-27b');
  });

  it('says when to come back when every model is used up', async () => {
    fetchMock.mockImplementation(async () => refuse(429, { 'retry-after': '1500' }));
    await expect(groqJson(total)).rejects.toMatchObject({ message: 'The free Groq limit is used up for now. Try again in about 25 minutes.', retryable: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('falls back to loose JSON when the strict format is refused, and reads fenced answers', async () => {
    fetchMock.mockResolvedValueOnce(refuse(400)).mockResolvedValueOnce(answer('<think>hmm</think>```json\n{"total": 5}\n```'));
    expect((await groqJson(total)).data).toEqual({ total: 5 });
    expect(sent(1).response_format).toEqual({ type: 'json_object' });
    expect(sent(1).messages[0].content).toContain('"total"');
  });

  it('never returns an answer in the wrong format', async () => {
    fetchMock.mockImplementation(async () => answer({ total: 'minus twenty' }));
    await expect(groqJson(total)).rejects.toMatchObject({ message: expect.stringContaining('not in the expected format'), retryable: true });
  });

  it('stops at once on a bad key, and survives a dropped connection', async () => {
    fetchMock.mockResolvedValueOnce(refuse(401));
    await expect(groqJson(total)).rejects.toThrow('Check GROQ_API_KEY');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET')).mockResolvedValueOnce(answer({ total: 2 }));
    expect((await groqJson(total)).data).toEqual({ total: 2 });
  });

  it('refuses a text that cannot fit instead of sending it', async () => {
    await expect(groqJson({ ...total, user: 'word '.repeat(8_000) })).rejects.toThrow('too long for the free Groq plan');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('features on Groq', () => {
  it('sends a big sideways phone photo upright, small and only once', async () => {
    const photo = await sharp({ create: { width: 4_000, height: 3_000, channels: 3, background: '#888' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    fetchMock.mockResolvedValueOnce(answer({ total: -20 }));
    const url = `data:image/jpeg;base64,${photo.toString('base64')}`;
    const { values } = await getStructuredAI().generate({ instruction: 'Add', context: `photo: ${url}`, fields: [{ name: 'total', type: 'number' }], attachments: [{ mediaType: 'image/jpeg', data: photo.toString('base64') }] });
    expect(values).toEqual({ total: -20 });
    const [text, image] = sent().messages[1].content;
    expect(sent().model).toBe('qwen/qwen3.8-27b');
    expect(text.text).not.toContain('base64');
    const size = await sharp(Buffer.from(image.image_url.url.split(',')[1], 'base64')).metadata();
    expect([size.width, size.height]).toEqual([1_200, 1_600]);
  });

  it('explains that PDFs and broken pictures cannot be read', async () => {
    const pdf = getInvoiceExtractor().extract({ bytes: new Uint8Array([1]), mimeType: 'application/pdf' });
    await expect(pdf).rejects.toThrow("Groq can't read PDF files");
    await expect(getInvoiceExtractor().extract({ bytes: new Uint8Array([1]), mimeType: 'image/png' })).rejects.toThrow('could not be opened');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('builds and changes a workflow within the free token limit', async () => {
    fetchMock.mockImplementation(async () => answer(profit));
    const { spec } = await getWorkflowAssistant().design({ request: 'Plus is earned and minus is spent', current: null, history: [], guided: true });
    const graph = specToGraph(spec);
    expect(graph.nodes.map((node) => node.type)).toEqual(['requestInputs', 'extractNode', 'calculateNode', 'responseNode']);
    expect(graph.warnings).toEqual([]);
    // Room for a full-size answer.
    expect(sent().max_completion_tokens).toBe(4_000);

    // Six steps, Hindi text and a last run still leave a full-size answer.
    const big = graphToSpec(graph.nodes, graph.edges, 'Profit');
    for (let i = 0; i < 5; i += 1) big.steps.push({ ...big.steps[0], id: `extra-${i}`, instruction: 'हर संख्या को ध्यान से पढ़ें। '.repeat(3) });
    await getWorkflowAssistant().design({ request: 'आखिरी नंबर छूट गया', current: big, history: ['एक', 'दो'], guided: true, lastRun: '{"x":1}'.repeat(400) });
    expect(sent(1).max_completion_tokens).toBeGreaterThanOrEqual(1_500);
    expect(sent(1).messages[1].content).not.toContain('"httpUrl"');
  });

  it('scores leads', async () => {
    fetchMock.mockResolvedValueOnce(answer({ score: 80, label: 'HOT', reason: 'Clear need' }));
    const result = await getLeadAI().qualify({ lead: { name: 'A', email: null, company: null, phone: null, message: 'Need 5 seats', source: 'form', stage: 'NEW' }, idealCustomer: null });
    expect(result).toEqual(expect.objectContaining({ score: 80, label: 'HOT', model: 'openai/gpt-oss-120b' }));
  });
});
