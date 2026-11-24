import type { Vendor } from './providers';

/**
 * AI-8: the price of every model the AI web may call, the one table the spend cap's arithmetic
 * reads. A model missing here cannot be routed to: without a price a call has nothing to reserve
 * against the cap. Listing a model is not choosing it: the owner chooses (Plan Eksekusi #6, with
 * the golden set's numbers), and LLM_ROUTES is where a purpose is given one.
 *
 * USD per million tokens, the vendor's paid tier at its standard rate (not batch, not priority),
 * as its pricing page read on the date given. Thinking and reasoning are billed as output, and
 * each vendor reports them inside its output count. Read the page again before routing to a
 * model, and whenever an invoice disagrees with llm_spend.
 *
 * `temperature`: whether the model takes one at all. The Messages API version spoken here
 * (2026-10-21) refuses it for every Claude model, and OpenAI's GPT-5 models take only their
 * default, so for those a requested temperature is left out.
 */
export interface ModelPrice {
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  temperature: boolean;
}

export const PRICES: Record<Vendor, Readonly<Record<string, ModelPrice>>> = {
  // platform.claude.com pricing, 2026-11-03. Haiku 5.5's price holds for prompts up to 100K
  // tokens (five times beyond); call.ts keeps every prompt far below that.
  anthropic: {
    'claude-haiku-5-5': { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5, temperature: false },
    'claude-sonnet-5-5': { inputUsdPerMTok: 2, outputUsdPerMTok: 10, temperature: false },
    'claude-opus-5-5': { inputUsdPerMTok: 4, outputUsdPerMTok: 20, temperature: false },
  },
  // developers.openai.com/api/docs/pricing, 2026-11-24.
  openai: {
    'gpt-5-nano': { inputUsdPerMTok: 0.05, outputUsdPerMTok: 0.4, temperature: false },
    'gpt-5-mini': { inputUsdPerMTok: 0.25, outputUsdPerMTok: 2, temperature: false },
    'gpt-5.4-nano': { inputUsdPerMTok: 0.2, outputUsdPerMTok: 1.25, temperature: false },
    'gpt-5.4-mini': { inputUsdPerMTok: 0.75, outputUsdPerMTok: 4.5, temperature: false },
  },
  // aistudio.google.com/docs/pricing, paid tier, 2026-11-24. Not gemini-2.5-flash: deprecated,
  // and from 1 December 2026 Google answers it with another model at that model's price.
  gemini: {
    'gemini-2.5-flash-lite': { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.4, temperature: true },
    'gemini-3.1-flash-lite': { inputUsdPerMTok: 0.25, outputUsdPerMTok: 1.5, temperature: true },
    'gemini-3.5-flash-lite': { inputUsdPerMTok: 0.3, outputUsdPerMTok: 2.5, temperature: true },
  },
};

/** USD per million tokens as whole micro-dollars per million tokens. */
const microUsd = (usdPerMTok: number): bigint => BigInt(Math.round(usdPerMTok * 1_000_000));

/**
 * What tokens cost in micro-rupiah, rounded up: micro-rupiah per token is exactly USD per million
 * tokens times rupiah per USD, so no rounding happens before the last step.
 */
export function costMicroIdr(price: ModelPrice, tokensIn: number, tokensOut: number, idrPerUsd: bigint): bigint {
  const scaled =
    (BigInt(tokensIn) * microUsd(price.inputUsdPerMTok) + BigInt(tokensOut) * microUsd(price.outputUsdPerMTok)) *
    idrPerUsd;
  return (scaled + 999_999n) / 1_000_000n;
}
