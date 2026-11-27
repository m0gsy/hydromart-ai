import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { budgetLedger, type LlmRequest, runLlm } from './call';
import { anthropicKeys } from './config';
import { forgetKeyState, forgetPrimary, orderSlots, primaryOf, REST_MS } from './keys';
import { TEST_ENV, vendorAnswer } from './test-vendors';
import type { KeySlot } from './vendors';

const SUB = 'test-subscription-key-0000';
const PAYG = 'test-payg-key-1111';
const ENV = { ...TEST_ENV, LLM_ROUTES: 'ask=anthropic:claude-haiku-5-5', LLM_ANTHROPIC_API_KEY: SUB, LLM_ANTHROPIC_API_KEY_PAYG: PAYG };
const request: LlmRequest = {
  purpose: 'ask',
  system: 'Jawab singkat.',
  messages: [{ role: 'user', content: 'Halo?' }],
  maxOutputTokens: 500,
  personalData: false,
  numbers: {},
};
const billing = { type: 'error', error: { type: 'billing_error', message: 'x' } };
const tooLow = { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } };

/** Anthropic as a stand-in: each key answers from its own script (a status with a body, or OK). */
function anthropic(script: Record<string, { status: number; body?: unknown } | undefined>) {
  const used: string[] = [];
  const impl = (async (_url: string, init?: RequestInit) => {
    const key = (init?.headers as Record<string, string>)['x-api-key'] as string;
    used.push(key === SUB ? 'SUBSCRIPTION' : 'PAYG');
    const step = script[key];
    if (step && step.status !== 200) return new Response(JSON.stringify(step.body ?? {}), { status: step.status });
    return new Response(JSON.stringify(vendorAnswer('anthropic', 'Jawaban.')), { status: 200 });
  }) as unknown as typeof fetch;
  return { impl, used };
}

function run(fetchImpl: typeof fetch, extra: Partial<Parameters<typeof runLlm>[1]> = {}) {
  const ledger = budgetLedger(1_000_000_000n);
  const switches: unknown[] = [];
  const settled: bigint[] = [];
  const spy = {
    ...ledger,
    settle: async (id: string, n: bigint) => {
      settled.push(n);
      return ledger.settle(id, n);
    },
  };
  let clock = 1_000_000;
  const go = () =>
    runLlm(request, {
      ledger: spy,
      env: ENV,
      fetchImpl,
      wallNow: () => clock,
      recordSwitch: async (s) => void switches.push(s),
      keyPrimary: async () => 'SUBSCRIPTION',
      ...extra,
    });
  return { go, switches, settled, tick: (ms: number) => (clock += ms) };
}

beforeEach(forgetKeyState);
afterEach(() => vi.restoreAllMocks());

describe('anthropicKeys', () => {
  it('takes either key alone, both, and refuses none or a malformed one', () => {
    expect(anthropicKeys({ LLM_ANTHROPIC_API_KEY_PAYG: PAYG })).toEqual({ PAYG });
    expect(anthropicKeys(ENV)).toEqual({ SUBSCRIPTION: SUB, PAYG });
    expect(() => anthropicKeys({})).toThrow('LLM_ANTHROPIC_API_KEY is not set');
    expect(() => anthropicKeys({ ...ENV, LLM_ANTHROPIC_API_KEY_PAYG: 'has space in it' })).toThrow('LLM_ANTHROPIC_API_KEY_PAYG is not a key');
  });
});

describe('two Anthropic keys', () => {
  it('a timeout never moves to the other key', async () => {
    const timeout = (async () => Promise.reject(new DOMException('timed out', 'TimeoutError'))) as unknown as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = run(timeout);
    expect(await t.go()).toMatchObject({ ok: false, reason: 'NO_RESPONSE' });
    expect(t.switches).toEqual([]);
  });

  it('moves from the subscription to PAYG once, then goes straight to PAYG until the rest ends', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const vendor = anthropic({ [SUB]: { status: 402, body: billing } });
    const t = run(vendor.impl);
    expect((await t.go()).ok).toBe(true);
    expect(vendor.used).toEqual(['SUBSCRIPTION', 'PAYG']);
    expect(t.switches).toEqual([{ from: 'SUBSCRIPTION', to: 'PAYG', purpose: 'ask' }]);
    expect(t.settled).toHaveLength(1);
    await t.go();
    expect(vendor.used).toEqual(['SUBSCRIPTION', 'PAYG', 'PAYG']);
    t.tick(REST_MS + 1);
    await t.go();
    expect(vendor.used.slice(3)).toEqual(['SUBSCRIPTION', 'PAYG']);
  });

  it('works the other way round when PAYG is the primary', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const vendor = anthropic({ [PAYG]: { status: 400, body: tooLow } });
    const t = run(vendor.impl, { keyPrimary: async () => 'PAYG' });
    expect((await t.go()).ok).toBe(true);
    expect(vendor.used).toEqual(['PAYG', 'SUBSCRIPTION']);
    expect(t.switches).toEqual([{ from: 'PAYG', to: 'SUBSCRIPTION', purpose: 'ask' }]);
  });

  it('stops after the second key when both are out: the usual error, no third call, nothing settled', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const vendor = anthropic({ [SUB]: { status: 402, body: billing }, [PAYG]: { status: 402, body: billing } });
    const t = run(vendor.impl);
    expect(await t.go()).toMatchObject({ ok: false, reason: 'VENDOR_ERROR', detail: 'HTTP 402' });
    expect(vendor.used).toEqual(['SUBSCRIPTION', 'PAYG']);
    expect(t.settled).toEqual([]);
  });

  it('never moves on a 429, a 5xx or a bad key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const status of [429, 500, 401, 403]) {
      forgetKeyState();
      const vendor = anthropic({ [SUB]: { status, body: billing } });
      const t = run(vendor.impl);
      expect((await t.go()).ok).toBe(false);
      expect(vendor.used).toEqual(['SUBSCRIPTION']);
      expect(t.switches).toEqual([]);
    }
  });

  it('with one key configured behaves as before: one call, no retry, no record', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const vendor = anthropic({ [PAYG]: { status: 402, body: billing } });
    const t = run(vendor.impl, { env: { ...ENV, LLM_ANTHROPIC_API_KEY: '' } });
    expect((await t.go()).ok).toBe(false);
    expect(vendor.used).toEqual(['PAYG']);
    expect(t.switches).toEqual([]);
  });

  it('shows no key in a log line or in the switch record', async () => {
    const logs: string[] = [];
    for (const m of ['warn', 'error', 'log'] as const) vi.spyOn(console, m).mockImplementation((...a) => void logs.push(a.join(' ')));
    const t = run(anthropic({ [SUB]: { status: 402, body: billing } }).impl);
    await t.go();
    const seen = JSON.stringify([logs, t.switches]);
    expect(logs.length).toBeGreaterThan(0);
    expect(seen).not.toContain(SUB);
    expect(seen).not.toContain(PAYG);
  });

  it('a failed switch record does not stop the retry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = run(anthropic({ [SUB]: { status: 402, body: billing } }).impl, { recordSwitch: async () => Promise.reject(new Error('db down')) });
    expect((await t.go()).ok).toBe(true);
  });
});

describe('orderSlots and primaryOf', () => {
  it('keeps the preference among the configured keys', () => {
    const both: KeySlot[] = ['SUBSCRIPTION', 'PAYG'];
    expect(orderSlots(both, 'PAYG', 0)).toEqual(['PAYG', 'SUBSCRIPTION']);
    expect(orderSlots(['PAYG'], 'SUBSCRIPTION', 0)).toEqual(['PAYG']);
  });
  it('reads the setting at most every 30 seconds and falls back to SUBSCRIPTION', async () => {
    const find = vi.fn(async () => ({ primary: 'PAYG' as const }));
    const db = { llmKeySettings: { findUnique: find } } as unknown as PrismaClient;
    expect(await primaryOf(db, 0)).toBe('PAYG');
    expect(await primaryOf(db, 29_000)).toBe('PAYG');
    expect(find).toHaveBeenCalledTimes(1);
    forgetPrimary();
    find.mockRejectedValueOnce(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await primaryOf(db, 40_000)).toBe('SUBSCRIPTION');
  });
});
