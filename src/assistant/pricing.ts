/**
 * Prices in dollars per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing
 * (checked December 2026). Only models listed here can be used: without a price, the daily budget
 * couldn't be kept.
 */
const PRICES = {
  'claude-opus-5-6': { input: 4, output: 20 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
} as const;

export type ClaudeModel = keyof typeof PRICES;
export const CLAUDE_MODELS = Object.keys(PRICES) as [ClaudeModel, ...ClaudeModel[]];

export interface TokenUse {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

/** Cost in millionths of a dollar. Dollars per million tokens is the same as that per token. */
export function costMicros(model: ClaudeModel, use: TokenUse): number {
  const price = PRICES[model];
  const input =
    use.input_tokens +
    // Caching isn't used, so these are normally zero. Priced on the high side in case that changes.
    (use.cache_creation_input_tokens ?? 0) * 2 +
    (use.cache_read_input_tokens ?? 0);
  return Math.ceil(input * price.input + use.output_tokens * price.output);
}

/** Added by the API to explain the answer format, and for the format itself. */
const FORMAT_TOKENS = 2_000;

/**
 * The most a call can cost. A token is never shorter than one byte, so counting bytes can't come out
 * too low, whatever language or symbols the text holds.
 */
export function maxCostMicros(model: ClaudeModel, text: string, maxTokens: number): number {
  const input_tokens = new TextEncoder().encode(text).length + FORMAT_TOKENS;
  return costMicros(model, { input_tokens, output_tokens: maxTokens });
}
