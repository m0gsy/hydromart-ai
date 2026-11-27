/**
 * AI-8: the LLM vendors the AI web can call (owner decision 24 Nov 2026: "bisa pake semua AI, bisa
 * switching"). Plain fetch, so one call is exactly one request: an SDK's automatic retry would
 * send a request again that the spend guard reserved money for once.
 *
 * Every vendor is used on a paid account only, never a free tier: Gemini's free tier lets Google
 * use the prompts to improve its products. The code cannot see an account's tier, so the key is
 * the control: it must come from a paid account (README, "LLM (AI-8)").
 *
 * - Anthropic: the Messages API only (POST /v1/messages), never Managed Agents, message threads or
 *   another surface, and never a model that needs 30-day retention (config.ts refuses those).
 * - OpenAI: Chat Completions with `store: false`, so nothing is kept for later reading, and
 *   `service_tier: 'default'`. Instructions go in the `system` role, which every model served here
 *   still takes. TODO: OpenAI's guidance for its GPT-5 family is the `developer` role; move to it
 *   once confirmed against https://platform.openai.com/docs/guides/text (message roles).
 * - Gemini: generateContent on the Gemini API, the key in a header: in the query string it would
 *   sit in any error that quotes the URL.
 *
 * Nothing here logs: not the prompt, not the answer, not the key. A vendor's error body is never
 * read, because it can quote the request; the one exception is Anthropic's 400 and 402, read only
 * to tell "out of credit" apart (isOutOfCredit), and nothing of the body is kept.
 */
import type { Vendor } from './vendors';

export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** One request, already through the guard and the personal-data filter. */
export interface ProviderCall {
  model: string;
  system: string;
  messages: readonly LlmMessage[];
  maxOutputTokens: number;
  /** Left out where the model takes none (prices.ts). */
  temperature?: number;
  timeoutMs: number;
}

/** How the answer ended: whole, cut off before it was done, or declined by the vendor. */
export type Stop = 'end' | 'truncated' | 'refused';

export interface Completion {
  text: string;
  tokensIn: number;
  tokensOut: number;
  stop: Stop;
  /**
   * How and where the vendor says it ran the call (service tier, inference geography, speed), as
   * short `name=value` words, never any part of a prompt or an answer. For a log line when it is
   * not what was asked for; empty when the vendor reports none.
   */
  ran: string[];
}

/** What a vendor says about where it ran a call, as `name=value` words (short plain strings only). */
function ran(source: Json, names: readonly string[]): string[] {
  return names.flatMap((name) => {
    const value = source[name];
    return typeof value === 'string' && /^[\w.-]{1,40}$/.test(value) ? [`${name}=${value}`] : [];
  });
}

/**
 * The request never reached the vendor: no connection was made (the name did not resolve, the
 * host refused, the handshake failed), so nothing was generated and nothing was billed.
 */
export class VendorUnreachableError extends Error {
  constructor(readonly code: string) {
    super(`the vendor could not be reached (${code})`);
    this.name = 'VendorUnreachableError';
  }
}

/** Errors that happen while connecting, before a request is sent. */
const UNREACHABLE = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);
const TLS_HANDSHAKE = /^(?:ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_(?:VERIFY|GET)_)/;

/**
 * The error code when `error` is a fetch that failed while connecting. ECONNRESET and ETIMEDOUT
 * count only when they happened in connect(): later the vendor may already hold the request and
 * bill it.
 */
export function unreachableCode(error: unknown): string | undefined {
  const cause = obj((error as { cause?: unknown } | null)?.cause);
  const code = typeof cause.code === 'string' ? cause.code : undefined;
  if (code === undefined) return undefined;
  return UNREACHABLE.has(code) || TLS_HANDSHAKE.test(code) || cause.syscall === 'connect' ? code : undefined;
}

/** The vendor answered with an error status: nothing was generated, so nothing was billed. */
export class VendorHttpError extends Error {
  constructor(
    readonly status: number,
    /** Anthropic said the account has no credit left (isOutOfCredit); false for every other error. */
    readonly outOfCredit = false,
  ) {
    super(`the vendor answered HTTP ${status}`);
    this.name = 'VendorHttpError';
  }
}

type Json = Record<string, unknown>;

/**
 * Whether an Anthropic error answer means the account is out of credit: a 402 `billing_error`, or
 * the older 400 `invalid_request_error` saying the credit balance is too low. Nothing else counts
 * (a 429, a 5xx, a 401 or 403 for a bad key, a timeout), so a bad key never moves spend silently.
 */
export function isOutOfCredit(status: number, body: unknown): boolean {
  const error = obj(obj(body).error);
  if (status === 402) return error.type === 'billing_error';
  return (
    status === 400 &&
    error.type === 'invalid_request_error' &&
    typeof error.message === 'string' &&
    /credit balance is too low/i.test(error.message)
  );
}

const obj = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const texts = (blocks: Json[]): string =>
  blocks.map((b) => (typeof b.text === 'string' ? b.text : '')).join('');

/** A token count the vendor reported, or `fallback` when it left the field out (or sent null). */
function tokens(value: unknown, fallback?: number): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
  if ((value === undefined || value === null) && fallback !== undefined) return fallback;
  // No usage, no cost to settle with: the caller then counts the most the call could have cost.
  throw new Error('the answer carries no usable token usage');
}

async function post(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  call: ProviderCall,
  fetchImpl: typeof fetch,
  /** Reads an error answer's body, for the one question it settles, and keeps none of it. */
  creditCheck?: typeof isOutOfCredit,
): Promise<Json> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      cache: 'no-store',
      // A redirect would take the key along: it sits in a header that no redirect strips.
      redirect: 'error',
      signal: AbortSignal.timeout(call.timeoutMs),
    });
  } catch (error) {
    const code = unreachableCode(error);
    if (code !== undefined) throw new VendorUnreachableError(code);
    throw error;
  }
  if (!res.ok) {
    if (creditCheck && (res.status === 400 || res.status === 402)) {
      throw new VendorHttpError(res.status, creditCheck(res.status, await res.json().catch(() => null)));
    }
    await res.body?.cancel().catch(() => undefined);
    throw new VendorHttpError(res.status);
  }
  return obj(await res.json());
}

/** The Messages API version spoken here. It refuses temperature for every model, so none is sent. */
const ANTHROPIC_VERSION = '2026-10-21';

async function anthropic(call: ProviderCall, key: string, fetchImpl: typeof fetch): Promise<Completion> {
  const json = await post(
    'https://api.anthropic.com/v1/messages',
    { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION },
    {
      model: call.model,
      max_tokens: call.maxOutputTokens,
      ...(call.system ? { system: call.system } : {}),
      messages: call.messages,
    },
    call,
    fetchImpl,
    isOutOfCredit,
  );
  const usage = obj(json.usage);
  const stop = json.stop_reason;
  return {
    // Thinking blocks are not the answer; only text blocks are.
    text: texts(list(json.content).map(obj).filter((b) => b.type === 'text')),
    // Cache tokens appear only with cache_control, which is never sent; the API may still send
    // the fields as null, which counts as none.
    tokensIn:
      tokens(usage.input_tokens) +
      tokens(usage.cache_creation_input_tokens, 0) +
      tokens(usage.cache_read_input_tokens, 0),
    tokensOut: tokens(usage.output_tokens),
    stop: stop === 'end_turn' || stop === 'stop_sequence' ? 'end' : stop === 'refusal' ? 'refused' : 'truncated',
    // inference_geo and speed are in the Messages API docs; service_tier in usage is from memory.
    ran: ran(usage, ['service_tier', 'inference_geo', 'speed']),
  };
}

async function openai(call: ProviderCall, key: string, fetchImpl: typeof fetch): Promise<Completion> {
  const json = await post(
    'https://api.openai.com/v1/chat/completions',
    { authorization: `Bearer ${key}` },
    {
      model: call.model,
      messages: [...(call.system ? [{ role: 'system', content: call.system }] : []), ...call.messages],
      max_completion_tokens: call.maxOutputTokens,
      ...(call.temperature === undefined ? {} : { temperature: call.temperature }),
      store: false,
      // A project's default tier must not move a call to flex or priority processing.
      service_tier: 'default',
    },
    call,
    fetchImpl,
  );
  const choice = obj(list(json.choices)[0]);
  const message = obj(choice.message);
  const usage = obj(json.usage);
  const refused =
    (typeof message.refusal === 'string' && message.refusal !== '') || choice.finish_reason === 'content_filter';
  return {
    text: typeof message.content === 'string' ? message.content : '',
    tokensIn: tokens(usage.prompt_tokens),
    // Reasoning tokens are counted inside completion_tokens, and billed as output.
    tokensOut: tokens(usage.completion_tokens),
    stop: refused ? 'refused' : choice.finish_reason === 'stop' ? 'end' : 'truncated',
    ran: ran(json, ['service_tier']),
  };
}

/** Why Gemini stops when it declined, rather than ran out of room. */
const GEMINI_DECLINED = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY']);

async function gemini(call: ProviderCall, key: string, fetchImpl: typeof fetch): Promise<Completion> {
  const json = await post(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(call.model)}:generateContent`,
    { 'x-goog-api-key': key },
    {
      ...(call.system ? { systemInstruction: { parts: [{ text: call.system }] } } : {}),
      contents: call.messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: {
        maxOutputTokens: call.maxOutputTokens,
        ...(call.temperature === undefined ? {} : { temperature: call.temperature }),
      },
    },
    call,
    fetchImpl,
  );
  const candidate = obj(list(json.candidates)[0]);
  const usage = obj(json.usageMetadata);
  const finish = candidate.finishReason;
  const declined =
    obj(json.promptFeedback).blockReason !== undefined || (typeof finish === 'string' && GEMINI_DECLINED.has(finish));
  return {
    // Thought parts, when a model returns them, are not the answer.
    text: texts(list(obj(candidate.content).parts).map(obj).filter((p) => p.thought !== true)),
    tokensIn: tokens(usage.promptTokenCount),
    // Thinking is billed as output.
    tokensOut: tokens(usage.candidatesTokenCount, 0) + tokens(usage.thoughtsTokenCount, 0),
    stop: declined ? 'refused' : finish === 'STOP' ? 'end' : 'truncated',
    ran: [],
  };
}

export interface Provider {
  complete: (call: ProviderCall, key: string, fetchImpl: typeof fetch) => Promise<Completion>;
}

export const PROVIDERS: Record<Vendor, Provider> = {
  anthropic: { complete: anthropic },
  openai: { complete: openai },
  gemini: { complete: gemini },
};
