import { estimateCostUsd, parsePriceTable, tokensFrom, NO_TOKENS } from '@/lib/ai-usage';

describe('tokensFrom', () => {
  it('counts cache tokens as input and handles a missing usage block', () => {
    expect(tokensFrom({ input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 5, cache_read_input_tokens: 7 })).toEqual({ inputTokens: 112, outputTokens: 20 });
    expect(tokensFrom({ input_tokens: 3, output_tokens: null })).toEqual({ inputTokens: 3, outputTokens: 0 });
    expect(tokensFrom(undefined)).toEqual(NO_TOKENS);
  });
});

describe('parsePriceTable', () => {
  it('keeps only valid, non-negative numeric prices', () => {
    expect(parsePriceTable('{"a":{"input":1,"output":2},"b":{"input":"x","output":2},"c":{"input":-1,"output":1}}')).toEqual({ a: { input: 1, output: 2 } });
  });
  it('returns an empty table for missing or malformed JSON', () => {
    expect(parsePriceTable(undefined)).toEqual({});
    expect(parsePriceTable('  ')).toEqual({});
    expect(parsePriceTable('{not json')).toEqual({});
    expect(parsePriceTable('[1,2]')).toEqual({});
  });
});

describe('estimateCostUsd', () => {
  const tokens = { inputTokens: 2_000_000, outputTokens: 1_000_000 };
  it('is null when no prices are configured', () => {
    expect(estimateCostUsd(tokens, {})).toBeNull();
  });
  it('applies a single configured price to everything', () => {
    expect(estimateCostUsd(tokens, { any: { input: 1, output: 10 } })).toBe(12);
  });
  it('uses the longest matching model prefix', () => {
    const prices = { claude: { input: 1, output: 1 }, 'claude-big': { input: 2, output: 4 } };
    expect(estimateCostUsd(tokens, prices, 'claude-big-1')).toBe(8);
    expect(estimateCostUsd(tokens, prices, 'claude-small')).toBe(3);
    expect(estimateCostUsd(tokens, prices, 'other')).toBeNull();
    expect(estimateCostUsd(tokens, prices)).toBeNull();
  });
});
