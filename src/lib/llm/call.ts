import type { PrismaClient } from '@/generated/prisma/client';
import { type AnswerTrailEntry, checkAnswerTrailEntry, recordAnswer } from '@/lib/answer-trail';
import {
  assertPurpose,
  decideSpend,
  type Refusal,
  releaseLlmSpend,
  type Reservation,
  reserveLlmSpend,
  settleLlmSpend,
} from '@/lib/llm-guard';
import {
  type Env,
  envRoutes,
  parseRoute,
  personalDataVendors,
  type RouteSource,
  timeoutFor,
  usdIdr,
  vendorKey,
  anthropicKeys,
} from './config';
import { type KeySwitch, orderSlots, primaryOf, recordSwitch, restKey } from './keys';
import type { KeySlot } from './vendors';
import { checkSlots, type NumberSlots, numbersPrompt, renderNumbers } from './numbers';
import { costMicroIdr } from './prices';
import { hidePersonalData, placeholderNote } from './privacy';
import {
  type Completion,
  type LlmMessage,
  PROVIDERS,
  type ProviderCall,
  VendorHttpError,
  VendorUnreachableError,
} from './providers';

/**
 * AI-8: the one way the AI web calls an LLM, whichever vendor serves the purpose. In order: the
 * purpose's route, the personal-data allowlist, decision 8's numbers, the personal-data filter, a
 * reservation against the month's cap (llm-guard: the kill switches and the cap, under its lock),
 * the call, then the money settled and the answer trail written. Anything in the guard that
 * throws stops it before the call.
 *
 * This file is the only one that imports providers.ts, and `askLlm` is the way in: `runLlm` is the
 * same path over a ledger you give it, exported for call.test.ts alone. provider-isolation.test.ts
 * fails when another module imports providers.ts, `runLlm` or `budgetLedger`; the evaluation
 * harness goes through `askLlm` under its own purpose, `eval`, with the same kill switches and cap.
 */

/** ponytail: 64 KiB keeps every prompt below Haiku 5.5's 100K-token price step; a purpose that
 *  needs more brings a long-context price into prices.ts first. */
const MAX_PROMPT_BYTES = 64 * 1024;
/** Answers come back whole, not streamed; this keeps one inside a request's time. */
const MAX_OUTPUT_TOKENS = 16_000;
/**
 * Added to every request's `maxOutputTokens`: Claude thinks before it answers unless told not to,
 * and counts that thinking inside the output limit, so a limit sized for the answer alone cuts the
 * answer off. The golden set was measured with a limit of this size. A ceiling, not a target: only the
 * tokens used are paid for, and the reservation covers all of them.
 * ponytail: one figure for every vendor. A model that never thinks may answer longer, so a caller
 * that stores or sends an answer checks its length itself.
 */
const THINKING_TOKENS = 4_096;
/** Well inside the hour after which the stale sweep frees a reservation. */
const MAX_TIMEOUT_MS = 10 * 60_000;
/**
 * Whether an error status may still have been billed: a 408, or a server error other than the
 * 503 and 529 a vendor answers when it is overloaded and takes nothing on. Every 4xx is a request
 * turned away on its face (a 429 is a rate limit), so it is released.
 */
const mayHaveBilled = (status: number): boolean => status === 408 || (status >= 500 && status !== 503 && status !== 529);

/** What a vendor reports about how it ran a call that needs no mention. */
const EXPECTED_RAN = new Set(['service_tier=default', 'service_tier=standard', 'speed=standard']);
/** Tokens a vendor adds per message and per request (roles, turn markers), on top of the text. */
const OVERHEAD_TOKENS = 16;

export interface LlmRequest {
  /** `ask` (Tanya AI), `agent:<id>` or `assistant:<id>`: which kill switch and route apply. */
  purpose: string;
  system: string;
  /** User first and last, turns alternating. */
  messages: readonly LlmMessage[];
  /** For the answer itself; room to think comes on top (THINKING_TOKENS). */
  maxOutputTokens: number;
  /** A hint: left out for a model that takes none (prices.ts). */
  temperature?: number;
  timeoutMs?: number;
  /**
   * True when the prompt may carry personal data the filter cannot see: a name, a story about
   * someone, text a person typed. Only a vendor the owner approved (LLM_PERSONAL_DATA_VENDORS)
   * takes such a request.
   */
  personalData: boolean;
  /** AI-19: the route must name this purpose itself; the `*` fallback does not serve it. */
  exactRoute?: boolean;
  /**
   * Decision 8: the numbers the answer may cite, by placeholder. `ask` always holds to it, with
   * none when none are given: an answer about the data never writes a number itself.
   */
  numbers?: NumberSlots;
}

/** Who asked, for the answer trail (src/lib/answer-trail.ts). */
export type TrailContext = Pick<AnswerTrailEntry, 'legalEntityIds' | 'actorId' | 'actorRole' | 'metricKeys' | 'assistant' | 'intent'>;

type Outcome = Pick<AnswerTrailEntry, 'outcome' | 'model' | 'tokensIn' | 'tokensOut' | 'costMicroIdr' | 'latencyMs'>;

/** What a call that reached the vendor cost. */
export interface Spend {
  model: string;
  tokensIn: number;
  tokensOut: number;
  costMicroIdr: bigint;
  latencyMs: number;
}

export type LlmFailure =
  // Refused before the guard: no route, price, key or rate; personal data; too long.
  | 'NOT_CONFIGURED'
  | 'PERSONAL_DATA'
  | 'TOO_LONG'
  // Refused by the guard: SWITCHED_OFF, NO_CAP, CAPPED.
  | Refusal
  // The call: the vendor answered with an error (released), or not at all (counted in full).
  | 'VENDOR_ERROR'
  | 'NO_RESPONSE'
  // The answer, paid for: declined, cut off, empty, or breaking decision 8.
  | 'VENDOR_REFUSED'
  | 'TRUNCATED'
  | 'EMPTY'
  | 'STRAY_NUMBER'
  | 'UNKNOWN_PLACEHOLDER';

export type LlmResult =
  | ({ ok: true; text: string; usedPercent: number; warn: boolean } & Spend)
  | ({ ok: false; reason: LlmFailure; detail?: string } & Partial<Spend>);

/** The money side of a call: llm-guard against the database, or a fixed budget (the harness). */
export interface SpendLedger {
  reserve(purpose: string, estimateMicroIdr: bigint): Promise<Reservation>;
  settle(id: string, actualMicroIdr: bigint): Promise<boolean>;
  release(id: string): Promise<boolean>;
}

export function guardLedger(db: PrismaClient): SpendLedger {
  return {
    reserve: (purpose, estimateMicroIdr) => reserveLlmSpend(db, { purpose, estimateMicroIdr }),
    settle: (id, actualMicroIdr) => settleLlmSpend(db, id, actualMicroIdr),
    release: (id) => releaseLlmSpend(db, id),
  };
}

/** One run's budget held in memory, by the guard's own rule (decideSpend). */
export function budgetLedger(budgetMicroIdr: bigint): SpendLedger {
  const open = new Map<string, bigint>();
  let settled = 0n;
  let next = 0;
  return {
    async reserve(_purpose, estimateMicroIdr) {
      let spent = settled;
      for (const reserved of open.values()) spent += reserved;
      const decision = decideSpend({
        switchedOff: false,
        capMicroIdr: budgetMicroIdr,
        spentMicroIdr: spent,
        estimateMicroIdr,
        warnAtPercent: 80,
      });
      if (!decision.ok) return decision;
      next += 1;
      open.set(String(next), estimateMicroIdr);
      return { ...decision, id: String(next) };
    },
    async settle(id, actualMicroIdr) {
      if (!open.delete(id)) return false;
      settled += actualMicroIdr;
      return true;
    },
    async release(id) {
      return open.delete(id);
    },
  };
}

export interface LlmDeps {
  ledger: SpendLedger;
  /** Writes the answer trail; askLlm's writes it to the database. */
  record?: (outcome: Outcome) => Promise<unknown>;
  /** Where routes come from: the environment unless given. */
  routes?: RouteSource;
  env?: Env;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Anthropic's primary key: the setting askLlm reads from the database; SUBSCRIPTION unless given. */
  keyPrimary?: () => Promise<KeySlot>;
  /** Writes the record of a move to the other Anthropic key; askLlm's writes it to the database. */
  recordSwitch?: (change: KeySwitch) => Promise<unknown>;
  /** Wall-clock milliseconds, for how long a key rests. */
  wallNow?: () => number;
}

const join = (...parts: (string | undefined)[]): string => parts.filter(Boolean).join('\n\n');

/** Throws on a request no vendor could take: a mistake in the caller, not a refusal. */
function checkRequest(request: LlmRequest): void {
  assertPurpose(request.purpose);
  const { maxOutputTokens, temperature, timeoutMs, messages } = request;
  const most = MAX_OUTPUT_TOKENS - THINKING_TOKENS;
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > most) {
    throw new Error(`maxOutputTokens must be a whole number from 1 to ${most}`);
  }
  if (temperature !== undefined && !(temperature >= 0 && temperature <= 2)) {
    throw new Error('temperature must be from 0 to 2');
  }
  if (timeoutMs !== undefined) checkTimeout(timeoutMs);
  // The shape every vendor takes: user first and last, turns alternating, none empty.
  const turns = messages.every((m, i) => m.role === (i % 2 === 0 ? 'user' : 'assistant') && m.content.trim() !== '');
  if (!turns || messages.length % 2 === 0) {
    throw new Error('messages must alternate user and assistant, start and end with the user, and none be empty');
  }
  if (request.numbers) checkSlots(request.numbers);
}

function checkTimeout(timeoutMs: number): number {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(`timeoutMs must be from 1000 to ${MAX_TIMEOUT_MS}`);
  }
  return timeoutMs;
}

/** Where a purpose's call would go, and whether it may go anywhere: a route, a price, a key, the rate. */
async function resolveTarget(purpose: string, routes: RouteSource, env: Env) {
  const route = await routes(purpose);
  if (!route) throw new Error(`no route for ${purpose} in LLM_ROUTES`);
  const { vendor, model, price } = parseRoute(route);
  return {
    vendor,
    model,
    price,
    // Only Anthropic has a second key; any other vendor's one key goes in the SUBSCRIPTION slot.
    keys: vendor === 'anthropic' ? anthropicKeys(env) : ({ SUBSCRIPTION: vendorKey(vendor, env) } as Partial<Record<KeySlot, string>>),
    timeoutMs: checkTimeout(timeoutFor(purpose, env)),
    idrPerUsd: usdIdr(env),
    personalData: personalDataVendors(env),
  };
}

type Target = Awaited<ReturnType<typeof resolveTarget>>;

/** Runs a step of our own bookkeeping after the vendor was called: a failure is logged, never thrown. */
async function bookkeeping(step: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error(`llm: ${step} failed after the vendor was called (${(error as Error)?.name ?? 'error'}); the reservation stays until the stale sweep`);
  }
}

/**
 * The vendor call. With two Anthropic keys, the primary goes first; when it answers "out of
 * credit" the same request is retried once on the other, and the first rests for an hour. Nothing
 * else moves a call to another key (isOutOfCredit), and with one key there is no retry.
 */
async function complete(request: LlmRequest, call: ProviderCall, target: Target, deps: LlmDeps): Promise<Completion> {
  const wall = deps.wallNow ?? Date.now;
  const configured = Object.keys(target.keys) as KeySlot[];
  const order =
    configured.length > 1 ? orderSlots(configured, await (deps.keyPrimary?.() ?? 'SUBSCRIPTION'), wall()) : configured;
  for (const [i, slot] of order.entries()) {
    try {
      return await PROVIDERS[target.vendor].complete(call, target.keys[slot] as string, deps.fetchImpl ?? fetch);
    } catch (error) {
      if (!(error instanceof VendorHttpError && error.outOfCredit)) throw error;
      restKey(slot, wall());
      const to = order[i + 1];
      if (to === undefined) throw error;
      console.warn(`llm: anthropic key ${slot} is out of credit, ${request.purpose} moves to ${to}`);
      // The record is for the page: failing to write it never stops the retry.
      await Promise.resolve(deps.recordSwitch?.({ from: slot, to, purpose: request.purpose })).catch(() =>
        console.error('llm: the key switch could not be recorded'),
      );
    }
  }
  throw new Error('no key to call with');
}

/** One LLM call through the guard; askLlm is this with the database's guard and trail. */
export async function runLlm(request: LlmRequest, deps: LlmDeps): Promise<LlmResult> {
  checkRequest(request);
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => performance.now());
  // Whole milliseconds, never below zero, as the answer trail takes them.
  const since = (start: number) => Math.max(0, Math.round(now() - start));
  const record = deps.record ?? (async () => undefined);
  const refuse = async (
    reason: LlmFailure,
    outcome: 'REFUSED' | 'CAPPED' | 'SWITCHED_OFF',
    detail?: string,
  ): Promise<LlmResult> => {
    await record({ outcome });
    return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
  };

  let target: Target;
  try {
    target = await resolveTarget(request.purpose, deps.routes ?? envRoutes(env, request.exactRoute), env);
  } catch (error) {
    const detail = (error as Error).message;
    console.error(`llm: ${request.purpose} is not set up: ${detail}`);
    return refuse('NOT_CONFIGURED', 'REFUSED', detail);
  }
  if (request.personalData && !target.personalData.has(target.vendor)) {
    return refuse('PERSONAL_DATA', 'REFUSED', `${target.vendor} is not approved for personal data`);
  }

  const slots = request.numbers ?? (request.purpose === 'ask' ? {} : undefined);
  // The numbers block is the app's own text (slot keys and labels it wrote, values it read) and is
  // added after the filter: run through it, a long key would lose its digits to a placeholder.
  const numbers = slots && numbersPrompt(slots);
  const prompt = [request.system, ...request.messages.map((m) => m.content)];
  const size = (texts: readonly string[]) => texts.reduce((n, text) => n + Buffer.byteLength(text), 0);
  // Measured before the filter reads it too, so that no text past the limit costs it any time.
  if (size([...prompt, numbers ?? '']) > MAX_PROMPT_BYTES) {
    return refuse('TOO_LONG', 'REFUSED', `more than ${MAX_PROMPT_BYTES} bytes`);
  }
  const hidden = hidePersonalData(prompt);
  const [system = '', ...contents] = hidden.texts;
  const timeoutMs = request.timeoutMs ?? target.timeoutMs;
  const call: ProviderCall = {
    model: target.model,
    system: join(system, numbers, hidden.count > 0 ? placeholderNote(hidden.placeholders) : undefined),
    messages: request.messages.map((m, i) => ({ role: m.role, content: contents[i] ?? '' })),
    maxOutputTokens: request.maxOutputTokens + THINKING_TOKENS,
    temperature: target.price.temperature ? request.temperature : undefined,
    timeoutMs,
  };
  const bytes = size([call.system, ...contents]);
  if (bytes > MAX_PROMPT_BYTES) return refuse('TOO_LONG', 'REFUSED', `more than ${MAX_PROMPT_BYTES} bytes`);

  // The most this call can cost: a token is at least one byte in every vendor's tokenizer, and
  // every output token allowed is used.
  const estimate = costMicroIdr(
    target.price,
    bytes + OVERHEAD_TOKENS * (call.messages.length + 1),
    call.maxOutputTokens,
    target.idrPerUsd,
  );
  // Not caught: a guard that throws means no call.
  const reservation = await deps.ledger.reserve(request.purpose, estimate);
  if (!reservation.ok) {
    return refuse(reservation.refusal, reservation.refusal === 'SWITCHED_OFF' ? 'SWITCHED_OFF' : 'CAPPED');
  }

  const started = now();
  let completion: Completion;
  try {
    completion = await complete(request, call, target, deps);
  } catch (error) {
    const latencyMs = since(started);
    // From here the vendor has been called: a failure of our own bookkeeping must not lose what
    // happened, so it is logged (see `bookkeeping`).
    if (error instanceof VendorHttpError || error instanceof VendorUnreachableError) {
      const detail = error instanceof VendorHttpError ? `HTTP ${error.status}` : `unreachable ${error.code}`;
      console.error(`llm: ${target.vendor} ${target.model}: ${detail}`);
      if (!(error instanceof VendorHttpError) || !mayHaveBilled(error.status)) {
        // Turned away before any work (a 4xx, a 503 or 529 overload) or never reached (no name, no
        // connection, no handshake): nothing was generated, nothing billed.
        await bookkeeping('release', () => deps.ledger.release(reservation.id));
        await bookkeeping('trail', () => record({ outcome: 'FAILED', model: target.model, latencyMs }));
        return { ok: false, reason: 'VENDOR_ERROR', detail, model: target.model, latencyMs };
      }
      // A 408 or a 500, 502, 504: the vendor may have worked on it before it failed, so the most
      // the call could have cost is counted, as for no answer at all.
      await bookkeeping('settle', () => deps.ledger.settle(reservation.id, estimate));
      await bookkeeping('trail', () => record({ outcome: 'FAILED', model: target.model, costMicroIdr: estimate, latencyMs }));
      return { ok: false, reason: 'VENDOR_ERROR', detail, model: target.model, costMicroIdr: estimate, latencyMs };
    }
    // No answer that could be read (a timeout, a dropped connection, a body that is not the
    // vendor's): it may still have been billed, so the most it could have cost is counted.
    console.error(`llm: ${target.vendor} ${target.model} gave no usable answer (${(error as Error)?.name ?? 'error'})`);
    await bookkeeping('settle', () => deps.ledger.settle(reservation.id, estimate));
    await bookkeeping('trail', () => record({ outcome: 'FAILED', model: target.model, costMicroIdr: estimate, latencyMs }));
    return { ok: false, reason: 'NO_RESPONSE', model: target.model, costMicroIdr: estimate, latencyMs };
  }

  // The answer is paid for: nothing below may lose it. If the database fails to settle or write
  // the trail, the reservation stays RESERVED and the stale sweep (releaseStaleLlmSpend) later
  // expires it, with the estimate counted in full until then; the answer is still returned.

  const spend: Spend = {
    model: target.model,
    tokensIn: completion.tokensIn,
    tokensOut: completion.tokensOut,
    costMicroIdr: costMicroIdr(target.price, completion.tokensIn, completion.tokensOut, target.idrPerUsd),
    latencyMs: since(started),
  };
  await bookkeeping('settle', () => deps.ledger.settle(reservation.id, spend.costMicroIdr));
  // What the vendor says about where and how it ran the call, when that is not the plain default
  // (a tier, geography or speed nobody asked for). Words only: no prompt, no answer.
  const unexpected = completion.ran.filter((word) => !EXPECTED_RAN.has(word));
  if (unexpected.length > 0) console.warn(`llm: ${target.vendor} ${target.model} ran as ${unexpected.join(' ')}`);
  const fail = async (reason: LlmFailure, outcome: 'FAILED' | 'REFUSED' = 'FAILED'): Promise<LlmResult> => {
    // A caller falls back to its fixed text, so without this line the money goes and nobody knows.
    console.error(`llm: ${request.purpose}: a paid answer was not used (${reason})`);
    await bookkeeping('trail', () => record({ outcome, ...spend }));
    return { ok: false, reason, ...spend };
  };
  if (completion.stop === 'refused') return fail('VENDOR_REFUSED', 'REFUSED');
  if (completion.stop === 'truncated') return fail('TRUNCATED');
  if (!completion.text.trim()) return fail('EMPTY');

  let text = completion.text;
  if (slots) {
    const rendered = renderNumbers(text, slots, hidden.placeholders);
    if (!rendered.ok) return fail(rendered.problem === 'stray_number' ? 'STRAY_NUMBER' : 'UNKNOWN_PLACEHOLDER');
    text = rendered.text;
  }
  await bookkeeping('trail', () => record({ outcome: 'ANSWERED', ...spend }));
  // The personal data back, from this call's memory: last, so its digits never meet decision 8.
  return { ok: true, text: hidden.restore(text), usedPercent: reservation.usedPercent, warn: reservation.warn, ...spend };
}

/** Both ledgers must agree: a reservation in the first is given back when the second refuses. */
function bothLedgers(first: SpendLedger, second: SpendLedger): SpendLedger {
  const seconds = new Map<string, string>();
  return {
    async reserve(purpose, estimateMicroIdr) {
      const a = await first.reserve(purpose, estimateMicroIdr);
      if (!a.ok) return a;
      const b = await second.reserve(purpose, estimateMicroIdr);
      if (!b.ok) {
        await first.release(a.id);
        return b;
      }
      seconds.set(a.id, b.id);
      return a;
    },
    async settle(id, actualMicroIdr) {
      const other = seconds.get(id);
      seconds.delete(id);
      if (other !== undefined) await second.settle(other, actualMicroIdr);
      return first.settle(id, actualMicroIdr);
    },
    async release(id) {
      const other = seconds.get(id);
      seconds.delete(id);
      if (other !== undefined) await second.release(other);
      return first.release(id);
    },
  };
}

/**
 * The call against the database: llm-guard's reservation (kill switches, cap) and the answer
 * trail, for who asked about which legal entities. What every caller in the app uses, and the
 * only way to a vendor.
 *
 * The evaluation harness (purpose 'eval') asks without a trail: it asks about made-up data for
 * nobody, and keeps no answer. It may also bring a 'budget' of its own, held in memory beside the
 * database's cap, never instead of it.
 */
export async function askLlm(
  db: PrismaClient,
  request: LlmRequest & { trail?: TrailContext },
  deps: Omit<LlmDeps, 'ledger' | 'record'> & { budget?: SpendLedger } = {},
): Promise<LlmResult> {
  const { trail, ...rest } = request;
  const { budget, ...options } = deps;
  const guard = budget ? bothLedgers(guardLedger(db), budget) : guardLedger(db);
  options.keyPrimary ??= () => primaryOf(db);
  options.recordSwitch ??= (change) => recordSwitch(db, change);
  if (trail === undefined) {
    if (request.purpose !== 'eval') throw new Error('an answer needs its trail: who asked, about which legal entities');
    return runLlm(rest, { ...options, ledger: guard });
  }
  // A trail that could not be written stops the call before any money moves.
  checkAnswerTrailEntry({ ...trail, outcome: 'REFUSED' });
  return runLlm(rest, {
    ...options,
    ledger: guard,
    record: (outcome) => recordAnswer(db, { ...trail, ...outcome }),
  });
}
