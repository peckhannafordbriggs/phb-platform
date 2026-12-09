/**
 * What a model call costs, for the platform's own usage record (2026-12-01).
 * Several modules share one Anthropic key, so spend is metered here from the
 * token counts each API response carries, at these prices.
 *
 * USD per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing
 * (read 2026-11-25) for Haiku 5.5 and Sonnet 5.5; the two Opus rows are BAS
 * Reports' (lib/modules/bas/reports/engine/pricing.ts, read 2026-11-11).
 * Embeddings: OpenAI's list price for text-embedding-3-small; the Azure rate
 * may differ - check the Azure invoice and correct this row if it does.
 *
 * A model not in the table is recorded with its tokens and NO cost (NULL),
 * never priced at a guess; the Usage page says how many such calls it saw.
 */

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export const USAGE_PRICES: Readonly<Record<string, ModelPrice>> = {
  // Haiku 5.5's prices for prompts up to 100,000 tokens; above that they are five times these.
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "text-embedding-3-small": { input: 0.02, output: 0, cacheRead: 0, cacheWrite: 0 },
};

/** Haiku 5.5's long-prompt threshold: a prompt over this many input tokens is priced at five times. */
const HAIKU_LONG_PROMPT = 100_000;

export type TokenCounts = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

/** USD, or null for a model with no price. */
export function priceOf(model: string, t: TokenCounts): number | null {
  const price = USAGE_PRICES[model];
  if (!price) return null;
  const prompt = t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens;
  const factor = model === "claude-haiku-5-5" && prompt > HAIKU_LONG_PROMPT ? 5 : 1;
  return (
    (factor *
      (t.inputTokens * price.input +
        t.outputTokens * price.output +
        t.cacheReadTokens * price.cacheRead +
        t.cacheWriteTokens * price.cacheWrite)) /
    1_000_000
  );
}
