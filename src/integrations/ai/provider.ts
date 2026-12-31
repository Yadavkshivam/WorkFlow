import { ExtractionError } from './errors';

export type AiProvider = 'anthropic' | 'groq' | 'mock';

const NOT_CONFIGURED = 'AI is not configured. Set GROQ_API_KEY or ANTHROPIC_API_KEY (or AI_PROVIDER=mock for local testing).';

/**
 * Which AI service to use: the feature's own setting, then AI_PROVIDER, then
 * whichever key is present (Anthropic first, so adding a Groq key never
 * changes an existing setup). The mock is refused in production.
 */
export function aiProvider(featureSetting?: string): AiProvider {
  const chosen = (featureSetting || process.env.AI_PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.GROQ_API_KEY ? 'groq' : '')).trim().toLowerCase();
  if (chosen === 'mock') {
    if (process.env.NODE_ENV === 'production') throw new ExtractionError('The mock AI provider cannot run in production.');
    return 'mock';
  }
  if (chosen === 'groq') {
    if (!process.env.GROQ_API_KEY) throw new ExtractionError('Groq is chosen but GROQ_API_KEY is not set.');
    return 'groq';
  }
  if (chosen === 'anthropic') return 'anthropic';
  throw new ExtractionError(NOT_CONFIGURED);
}
