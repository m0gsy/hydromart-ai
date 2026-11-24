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
