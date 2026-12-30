import 'server-only';
import sharp from 'sharp';
import { z } from 'zod';
import type { AiTokenUsage } from '@/lib/ai-usage';
import { logger } from '@/lib/logger';
import { traced } from '@/lib/tracing';
import { ExtractionError } from './errors';

// Typed answers from Groq (https://console.groq.com/docs). The free plan allows
// few tokens per minute and counts them per model, so a request is kept small
// and another model is tried when one has reached its limit.

const URL = 'https://api.groq.com/openai/v1/chat/completions';
const REQUEST_TIMEOUT_MS = 45_000;
const TOTAL_TIMEOUT_MS = 100_000;
const MAX_IMAGES = 3;
const TOKENS_PER_IMAGE = 2_048;
const MIN_OUTPUT_TOKENS = 500;
const MAX_INPUT_PIXELS = 50_000_000;

const unique = (models: (string | undefined)[]) => [...new Set(models.filter((model): model is string => Boolean(model?.trim())))];
const textModels = () => unique([process.env.GROQ_TEXT_MODEL, 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
const visionModels = () => unique([process.env.GROQ_VISION_MODEL, 'qwen/qwen3.8-27b']);

export type GroqFile = { mediaType: string; data: string }; // base64, without the data: prefix

export type GroqRequest<T extends z.ZodType> = {
  schema: T;
  system: string;
  user: string;
  files?: GroqFile[];
  maxOutputTokens?: number;
};

// Rough on purpose, and on the high side for English and for Indian scripts.
export const estimateTokens = (text: string) => Math.ceil(Buffer.byteLength(text, 'utf8') / 3.5);

/** Phone photos are turned upright and made small enough to send. */
async function toImageUrl(file: GroqFile) {
  if (file.mediaType === 'application/pdf') {
    throw new ExtractionError("Groq can't read PDF files. Upload a photo or a screenshot of the page instead.");
  }
  try {
    const image = await sharp(Buffer.from(file.data, 'base64'), { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: 1_600, height: 1_600, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85 })
      .toBuffer();
    return `data:image/jpeg;base64,${image.toString('base64')}`;
  } catch {
    throw new ExtractionError('That picture could not be opened. Try a JPEG or PNG photo.');
  }
}

function thinkingOptions(model: string) {
  // Thinking counts against the same small token limit, so keep it short.
  if (model.startsWith('openai/gpt-oss')) return { reasoning_effort: 'low', include_reasoning: false };
  if (model.startsWith('qwen/')) return { reasoning_effort: 'none', reasoning_format: 'hidden' };
  return {};
}

function parseJson(text: string): unknown {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    return undefined;
  }
}

function waitText(seconds: number) {
  if (seconds < 90) return 'in a minute';
  if (seconds < 3_600) return `in about ${Math.ceil(seconds / 60)} minutes`;
  return `in about ${Math.ceil(seconds / 3_600)} hour${seconds > 3_600 ? 's' : ''}`;
}

type Reply = { choices?: { message?: { content?: string | null }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; error?: { message?: string } };

export async function groqJson<T extends z.ZodType>({ schema, system, user, files = [], maxOutputTokens = 3_000 }: GroqRequest<T>): Promise<{ data: z.infer<T>; model: string; tokens: AiTokenUsage }> {
  if (files.length > MAX_IMAGES) throw new ExtractionError(`Groq can read at most ${MAX_IMAGES} pictures at a time.`);
  const images = await Promise.all(files.map(toImageUrl));

  const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(schema) as Record<string, unknown>;
  void _ignored;
  const schemaText = JSON.stringify(jsonSchema);
  // Groq counts the room reserved for the answer as well as the question.
  const budget = Number(process.env.GROQ_MAX_TOKENS_PER_REQUEST) || 8_000;
  const room = budget - estimateTokens(system + user + schemaText) - images.length * TOKENS_PER_IMAGE - 200;
  if (room < MIN_OUTPUT_TOKENS) throw new ExtractionError('This is too long for the free Groq plan. Use a shorter text or split it into parts.');
  const maxTokens = Math.min(maxOutputTokens, room);

  const ask = async (model: string, strict: boolean, timeout: number) =>
    traced('ai.groq', 'ai.request', { model }, () =>
      fetch(URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_completion_tokens: maxTokens,
          ...(strict
            ? { ...thinkingOptions(model), response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: jsonSchema } } }
            : { response_format: { type: 'json_object' } }),
          messages: [
            { role: 'system', content: strict ? system : `${system}\n\nAnswer with one JSON object that matches this JSON Schema, and nothing else:\n${schemaText}` },
            { role: 'user', content: images.length ? [{ type: 'text', text: user }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] : user },
          ],
        }),
        signal: AbortSignal.timeout(timeout),
      })
    );

  const deadline = Date.now() + TOTAL_TIMEOUT_MS;
  let wait: number | null = null;
  let tooLong = false;
  let badAnswer = false;

  for (const model of images.length ? visionModels() : textModels()) {
    // Strict format first; the looser JSON mode covers a model that refuses it.
    for (const strict of [true, false]) {
      const left = deadline - Date.now();
      if (left < 5_000) break;
      let response: Response;
      let reply: Reply;
      try {
        response = await ask(model, strict, Math.min(REQUEST_TIMEOUT_MS, left));
        reply = (await response.json().catch(() => ({}))) as Reply;
      } catch (error) {
        logger.warn('Groq request failed', { model, error });
        break; // unreachable or too slow: try the next model
      }

      if (response.status === 401) throw new ExtractionError('Groq rejected the API key. Check GROQ_API_KEY.');
      if (response.status === 413) {
        tooLong = true;
        break;
      }
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after')) || 60;
        wait = wait === null ? seconds : Math.min(wait, seconds);
        break;
      }
      if (!response.ok) {
        logger.warn('Groq refused a request', { model, status: response.status, reason: reply.error?.message?.slice(0, 200) });
        if (response.status === 400 && strict) continue;
        break; // model missing, not allowed or failing: try the next one
      }

      const choice = reply.choices?.[0];
      const parsed = schema.safeParse(parseJson(choice?.message?.content ?? ''));
      if (parsed.success) {
        return { data: parsed.data, model, tokens: { inputTokens: reply.usage?.prompt_tokens ?? 0, outputTokens: reply.usage?.completion_tokens ?? 0 } };
      }
      if (choice?.finish_reason === 'length') tooLong = true;
      else badAnswer = true;
      logger.warn('Groq answer did not match the format', { model, strict, finish: choice?.finish_reason });
    }
  }

  if (wait !== null) throw new ExtractionError(`The free Groq limit is used up for now. Try again ${waitText(wait)}.`, true);
  if (tooLong) throw new ExtractionError('This is too long for the free Groq plan. Use a shorter text or ask for a shorter answer.');
  if (badAnswer) throw new ExtractionError('The AI response was not in the expected format. Try again.', true);
  throw new ExtractionError('Groq is busy or unreachable. Try again shortly.', true);
}
