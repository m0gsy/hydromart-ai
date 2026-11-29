import { assertPurpose } from '@/lib/llm-guard';
import { type ModelPrice, PRICES } from './prices';
import { KEY_ENV, type KeySlot, KEY_SLOTS, SLOT_ENV, type Vendor, VENDORS } from './vendors';

/**
 * AI-8: which vendor and model serve which purpose, from the environment (README, "LLM (AI-8)").
 * Every reader here throws on anything it cannot read whole: a typo must refuse the call, never
 * send it somewhere else.
 *
 * - LLM_ROUTES: `purpose=vendor:model`, comma separated, `*` for every purpose not named, e.g.
 *   `ask=anthropic:claude-haiku-5-5,agent:konten=gemini:gemini-3.1-flash-lite,*=openai:gpt-5-nano`.
 * - LLM_ANTHROPIC_API_KEY, LLM_OPENAI_API_KEY, LLM_GEMINI_API_KEY: each from a paid account.
 *   LLM_ANTHROPIC_API_KEY_PAYG is Anthropic's second key (anthropicKeys).
 * - LLM_PERSONAL_DATA_VENDORS: the vendors the owner approved to receive personal data (a DPA,
 *   the transfer register and a DPIA done for each), comma separated. Blank is none.
 * - LLM_USD_IDR: whole rupiah per US dollar, for the spend cap's arithmetic.
 * - LLM_TIMEOUTS: `purpose=seconds` (`*` for the rest); 120 seconds when not set (timeoutFor).
 */
export type Env = Record<string, string | undefined>;

export interface Route {
  vendor: Vendor;
  model: string;
  price: ModelPrice;
}

/**
 * Where a purpose's route comes from, as `vendor:model`, or undefined when it has none. The
 * environment for now; a setting in the database, to switch without a deploy, plugs in here.
 */
export type RouteSource = (purpose: string) => Promise<string | undefined>;

/**
 * Claude Fable and Mythos are Covered Models: Anthropic serves them only to an organisation that
 * keeps data for 30 days, which the Plan rules out. No price row can bring them in.
 */
const RETAINED = /^claude-(?:fable|mythos)/;
/** Printable ASCII without spaces: anything else cannot travel in a header anyway. */
const KEY = /^[!-~]{8,512}$/;

const isVendor = (name: string): name is Vendor => (VENDORS as readonly string[]).includes(name);
const items = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

/** `vendor:model`, held to the vendors, the retention rule and the price table. */
export function parseRoute(text: string): Route {
  const at = text.indexOf(':');
  const vendor = text.slice(0, at);
  const model = text.slice(at + 1);
  if (at < 1 || !isVendor(vendor) || !model) throw new Error(`not a vendor:model route: ${JSON.stringify(text)}`);
  if (RETAINED.test(model)) throw new Error(`${model} needs 30-day retention at Anthropic, which the Plan rules out`);
  const price = Object.hasOwn(PRICES[vendor], model) ? PRICES[vendor][model] : undefined;
  if (!price) throw new Error(`no price for ${vendor}:${model} in src/lib/llm/prices.ts`);
  return { vendor, model, price };
}

/** LLM_ROUTES as purpose to `vendor:model`. */
export function readRoutes(env: Env): Map<string, string> {
  const routes = new Map<string, string>();
  for (const entry of items(env.LLM_ROUTES)) {
    const at = entry.indexOf('=');
    const purpose = entry.slice(0, at).trim();
    const route = entry.slice(at + 1).trim();
    if (at < 1) throw new Error(`LLM_ROUTES: not purpose=vendor:model: ${JSON.stringify(entry)}`);
    if (purpose !== '*') assertPurpose(purpose);
    parseRoute(route);
    if (routes.has(purpose)) throw new Error(`LLM_ROUTES names ${purpose} twice`);
    routes.set(purpose, route);
  }
  return routes;
}

/** `exact`: only a route that names the purpose itself counts; the `*` fallback is not honoured (AI-19: customer text never rides a generic route). */
export function envRoutes(env: Env = process.env, exact = false): RouteSource {
  return async (purpose) => {
    const routes = readRoutes(env);
    return routes.get(purpose) ?? (exact ? undefined : routes.get('*'));
  };
}

/** The vendor's key. Throws when it is not set: no call is made without one. */
export function vendorKey(vendor: Vendor, env: Env): string {
  const name = KEY_ENV[vendor];
  const key = env[name];
  if (!key) throw new Error(`${name} is not set`);
  if (!KEY.test(key)) throw new Error(`${name} is not a key (printable characters, no spaces)`);
  return key;
}

/**
 * The Anthropic keys that are set, by slot. One at least; each one set is held to the same shape
 * as any key, so a malformed second key refuses the call as a malformed first one does.
 */
export function anthropicKeys(env: Env): Partial<Record<KeySlot, string>> {
  const keys: Partial<Record<KeySlot, string>> = {};
  for (const slot of KEY_SLOTS) {
    const key = env[SLOT_ENV[slot]];
    if (!key) continue;
    if (!KEY.test(key)) throw new Error(`${SLOT_ENV[slot]} is not a key (printable characters, no spaces)`);
    keys[slot] = key;
  }
  if (Object.keys(keys).length === 0) throw new Error(`${KEY_ENV.anthropic} is not set`);
  return keys;
}

export function personalDataVendors(env: Env): Set<Vendor> {
  const names = items(env.LLM_PERSONAL_DATA_VENDORS);
  const bad = names.find((name) => !isVendor(name));
  if (bad !== undefined) throw new Error(`LLM_PERSONAL_DATA_VENDORS: not a vendor: ${JSON.stringify(bad)}`);
  return new Set(names as Vendor[]);
}

export function usdIdr(env: Env): bigint {
  const raw = env.LLM_USD_IDR ?? '';
  if (!/^[1-9]\d{3,6}$/.test(raw)) throw new Error('LLM_USD_IDR must be whole rupiah per US dollar, like 16500');
  return BigInt(raw);
}

/** What a call waits for an answer when neither the request nor LLM_TIMEOUTS says: long agent outputs take minutes. */
export const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * LLM_TIMEOUTS: `purpose=seconds`, comma separated, `*` for every purpose not named, e.g.
 * `ask=60,agent:konten=300`. A short Tanya AI answer should fail fast; an agent writing a long
 * text needs minutes. Throws on an entry it cannot read, as every reader here does.
 */
export function timeoutFor(purpose: string, env: Env): number {
  const timeouts = new Map<string, number>();
  for (const entry of items(env.LLM_TIMEOUTS)) {
    const at = entry.indexOf('=');
    const name = entry.slice(0, at).trim();
    const seconds = entry.slice(at + 1).trim();
    if (at < 1 || !/^[1-9]\d{0,3}$/.test(seconds)) throw new Error(`LLM_TIMEOUTS: not purpose=seconds: ${JSON.stringify(entry)}`);
    if (name !== '*') assertPurpose(name);
    if (timeouts.has(name)) throw new Error(`LLM_TIMEOUTS names ${name} twice`);
    timeouts.set(name, Number(seconds) * 1000);
  }
  return timeouts.get(purpose) ?? timeouts.get('*') ?? DEFAULT_TIMEOUT_MS;
}
