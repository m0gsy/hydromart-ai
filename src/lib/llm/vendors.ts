/**
 * AI-8: the vendor names and where each one's key lives, apart from providers.ts so that config
 * and prices can name a vendor without importing the code that calls one. Only call.ts (behind
 * llm-guard) imports providers.ts; provider-isolation.test.ts holds it to that.
 */
export const VENDORS = ['anthropic', 'openai', 'gemini'] as const;
export type Vendor = (typeof VENDORS)[number];

/**
 * The environment variable holding each vendor's key. Not the vendors' usual names: Claude Code
 * and the vendors' own tools read those, and a key set for this app in a shell would bill them.
 */
export const KEY_ENV: Record<Vendor, string> = {
  anthropic: 'LLM_ANTHROPIC_API_KEY',
  openai: 'LLM_OPENAI_API_KEY',
  gemini: 'LLM_GEMINI_API_KEY',
};

/**
 * AI-LLM2: Anthropic is served by two keys. SUBSCRIPTION is the key of the Console organisation
 * linked to the owner's Claude Max plan (credits included, nothing billed when they run out); PAYG
 * is a pay-per-use key. Both optional; which serves first is a setting (keys.ts).
 */
export const KEY_SLOTS = ['SUBSCRIPTION', 'PAYG'] as const;
export type KeySlot = (typeof KEY_SLOTS)[number];
export const SLOT_ENV: Record<KeySlot, string> = {
  SUBSCRIPTION: KEY_ENV.anthropic,
  PAYG: 'LLM_ANTHROPIC_API_KEY_PAYG',
};
