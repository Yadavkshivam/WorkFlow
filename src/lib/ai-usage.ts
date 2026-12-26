/**
 * Token accounting for AI calls. Providers report tokens; cost is estimated
 * only from prices you configure (AI_PRICES_JSON), so the app never shows a
 * made-up figure. Example:
 *   AI_PRICES_JSON={"claude-opus-5-5":{"input":5,"output":25}}
 * (US dollars per million tokens; keys match the start of the model id.)
 */
export type AiTokenUsage = { inputTokens: number; outputTokens: number };

export const NO_TOKENS: AiTokenUsage = { inputTokens: 0, outputTokens: 0 };

type AnthropicUsage = { input_tokens?: number | null; output_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null } | null | undefined;

// Reads the usage block of an Anthropic response (cache tokens count as input).
export function tokensFrom(usage: AnthropicUsage): AiTokenUsage {
  if (!usage) return NO_TOKENS;
  const input = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  return { inputTokens: input, outputTokens: usage.output_tokens ?? 0 };
}

export type PriceTable = Record<string, { input: number; output: number }>;

export function parsePriceTable(raw: string | undefined): PriceTable {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const table: PriceTable = {};
    for (const [model, price] of Object.entries(parsed as Record<string, unknown>)) {
      const p = price as { input?: unknown; output?: unknown };
      if (typeof p?.input === 'number' && typeof p?.output === 'number' && p.input >= 0 && p.output >= 0) {
        table[model] = { input: p.input, output: p.output };
      }
    }
    return table;
  } catch {
    return {};
  }
}

/** Estimated cost in US dollars, or null when no price is configured. */
export function estimateCostUsd(tokens: AiTokenUsage, prices: PriceTable, model?: string): number | null {
  const entries = Object.entries(prices);
  if (entries.length === 0) return null;
  // Longest matching prefix wins; a single configured price applies to everything.
  const match = model
    ? entries.filter(([key]) => model.startsWith(key)).sort((a, b) => b[0].length - a[0].length)[0]
    : undefined;
  const price = match?.[1] ?? (entries.length === 1 ? entries[0][1] : undefined);
  if (!price) return null;
  return (tokens.inputTokens * price.input + tokens.outputTokens * price.output) / 1_000_000;
}

/**
 * One price for token totals that are not split by model (the monthly Usage
 * row). With several models priced it takes the highest input and output
 * price, so the estimate is an upper bound rather than a guess.
 */
export function ceilingPrice(prices: PriceTable): PriceTable {
  const entries = Object.values(prices);
  if (entries.length <= 1) return prices;
  return {
    '*': {
      input: Math.max(...entries.map((price) => price.input)),
      output: Math.max(...entries.map((price) => price.output)),
    },
  };
}
