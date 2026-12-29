import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import type { Reservation } from '@/lib/llm-guard';
import { askLlm, budgetLedger, type LlmRequest, runLlm, type SpendLedger } from './call';
import { placeholderNote } from './privacy';
import { standIn, TEST_ENV, vendorAnswer } from './test-vendors';

const RP = 1_000_000n;
const PHONE = '0812-3456-7890';
const ENV = { ...TEST_ENV, LLM_ROUTES: 'ask=anthropic:claude-haiku-5-5,agent:konten=gemini:gemini-3.1-flash-lite' };
const request: LlmRequest = {
  purpose: 'ask',
  system: 'Jawab singkat.',
  messages: [{ role: 'user', content: `Omzet bulan ini? Nomor saya ${PHONE}.` }],
  maxOutputTokens: 500,
  personalData: false,
  numbers: { omzet: { value: 45_200_000, kind: 'rupiah', label: 'omzet bulan ini' } },
};

/** A ledger that tells what was asked of it, over a budget or a fixed answer. */
function watched(reserve?: () => Promise<Reservation>) {
  const base = budgetLedger(1_000n * RP);
  const ops: string[] = [];
  const ledger: SpendLedger = {
    reserve: async (purpose, estimate) => {
      ops.push(`reserve ${purpose}`);
      return reserve ? reserve() : base.reserve(purpose, estimate);
    },
    settle: async (id, actual) => {
      ops.push(`settle ${actual}`);
      return base.settle(id, actual);
    },
    release: async (id) => {
      ops.push('release');
      return base.release(id);
    },
  };
  const outcomes: unknown[] = [];
  const record = async (outcome: unknown) => {
    outcomes.push(outcome);
  };
  return { ledger, ops, outcomes, record };
}

afterEach(() => vi.restoreAllMocks());

describe('runLlm', () => {
  it('reserves, calls the routed vendor without the personal data, settles what it cost, and answers', async () => {
    const vendor = standIn(() => 'Omzet {{omzet}}. Kami hubungi [TELEPON_1].');
    const w = watched();
    const result = await runLlm(request, { ...w, env: ENV, fetchImpl: vendor.impl, now: () => 0 });
    expect(result).toEqual({
      ok: true,
      text: `Omzet Rp45.200.000. Kami hubungi ${PHONE}.`,
      model: 'claude-haiku-5-5',
      tokensIn: 1000,
      tokensOut: 200,
      costMicroIdr: 3_300_000n,
      latencyMs: 0,
      usedPercent: 3, // the reservation, room to think included, of the Rp1,000 budget
      warn: false,
    });
    expect(w.ops).toEqual(['reserve ask', 'settle 3300000']);
    expect(w.outcomes).toEqual([
      { outcome: 'ANSWERED', model: 'claude-haiku-5-5', tokensIn: 1000, tokensOut: 200, costMicroIdr: 3_300_000n, latencyMs: 0 },
    ]);
    const [sent] = vendor.sent;
    expect(sent?.vendor).toBe('anthropic');
    expect(sent?.prompt).not.toContain(PHONE);
    expect(sent?.question).toBe('Omzet bulan ini? Nomor saya [TELEPON_1].');
    expect(sent?.prompt).toContain('{{omzet}}: omzet bulan ini, Rp45.200.000');
    expect(sent?.prompt).toContain(placeholderNote(new Set(['[TELEPON_1]'])));
  });

  it('reserves the most the call could cost, at least what it did cost', async () => {
    const vendor = standIn(() => ({ body: vendorAnswer('anthropic', 'Omzet {{omzet}}.', 120, 500) }));
    const reserved: bigint[] = [];
    const ledger = budgetLedger(1_000n * RP);
    const result = await runLlm(request, {
      ledger: { ...ledger, reserve: (p, estimate) => (reserved.push(estimate), ledger.reserve(p, estimate)) },
      env: ENV,
      fetchImpl: vendor.impl,
    });
    expect(result.ok).toBe(true);
    expect(reserved[0]).toBeGreaterThanOrEqual(result.costMicroIdr!);
  });

  it.each<[string, Record<string, string>]>([
    ['no route for the purpose', { ...ENV, LLM_ROUTES: 'agent:konten=gemini:gemini-3.1-flash-lite' }],
    ['no key for the vendor', { ...ENV, LLM_ANTHROPIC_API_KEY: '' }],
    ['no exchange rate', { ...ENV, LLM_USD_IDR: '' }],
    ['a route the Plan rules out', { ...ENV, LLM_ROUTES: 'ask=anthropic:claude-fable-5-2' }],
    ['a list it cannot read', { ...ENV, LLM_ROUTES: 'ask=anthropic' }],
  ])('refuses before the guard with %s, recording the refusal', async (_name, env) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const vendor = standIn(() => 'x');
    const w = watched();
    const result = await runLlm(request, { ...w, env, fetchImpl: vendor.impl });
    expect(result).toMatchObject({ ok: false, reason: 'NOT_CONFIGURED' });
    expect(w.ops).toEqual([]);
    expect(w.outcomes).toEqual([{ outcome: 'REFUSED' }]);
    expect(vendor.sent).toEqual([]);
  });

  it('sends a request that may carry personal data only to a vendor the owner approved', async () => {
    const vendor = standIn(() => 'Baik.');
    const w = watched();
    const personal = { ...request, numbers: undefined, purpose: 'agent:konten', personalData: true };
    await expect(runLlm(personal, { ...w, env: ENV, fetchImpl: vendor.impl })).resolves.toMatchObject({
      ok: false,
      reason: 'PERSONAL_DATA',
    });
    expect(vendor.sent).toEqual([]);
    const approved = { ...ENV, LLM_PERSONAL_DATA_VENDORS: 'gemini' };
    await expect(runLlm(personal, { ...w, env: approved, fetchImpl: vendor.impl })).resolves.toMatchObject({ ok: true });
    expect(vendor.sent).toHaveLength(1);
  });

  it.each<[Reservation, string]>([
    [{ ok: false, refusal: 'SWITCHED_OFF' }, 'SWITCHED_OFF'],
    [{ ok: false, refusal: 'NO_CAP' }, 'CAPPED'],
    [{ ok: false, refusal: 'CAPPED' }, 'CAPPED'],
  ])('makes no call when the guard says %o, and records %s', async (refusal, outcome) => {
    const vendor = standIn(() => 'x');
    const w = watched(async () => refusal);
    const result = await runLlm(request, { ...w, env: ENV, fetchImpl: vendor.impl });
    expect(result).toEqual({ ok: false, reason: refusal.ok ? 'x' : refusal.refusal });
    expect(w.outcomes).toEqual([{ outcome }]);
    expect(vendor.sent).toEqual([]);
  });

  it('makes no call when the guard throws: anything in it that throws means do not call', async () => {
    const vendor = standIn(() => 'x');
    const w = watched(() => Promise.reject(new Error('lock timeout')));
    await expect(runLlm(request, { ...w, env: ENV, fetchImpl: vendor.impl })).rejects.toThrow('lock timeout');
    expect(vendor.sent).toEqual([]);
    expect(w.outcomes).toEqual([]);
  });

  it('gives the reservation back when the vendor answers with an error: nothing was billed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = watched();
    const result = await runLlm(request, { ...w, env: ENV, fetchImpl: standIn(() => 503).impl, now: () => 0 });
    expect(result).toEqual({ ok: false, reason: 'VENDOR_ERROR', detail: 'HTTP 503', model: 'claude-haiku-5-5', latencyMs: 0 });
    expect(w.ops).toEqual(['reserve ask', 'release']);
    expect(w.outcomes).toEqual([{ outcome: 'FAILED', model: 'claude-haiku-5-5', latencyMs: 0 }]);
  });

  it('counts the whole reservation when no answer came back: the vendor may have billed it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const failure of [new DOMException('slow', 'TimeoutError'), new TypeError('fetch failed')]) {
      const w = watched();
      const fetchImpl = (async () => {
        throw failure;
      }) as typeof fetch;
      const result = await runLlm(request, { ...w, env: ENV, fetchImpl });
      expect(result).toMatchObject({ ok: false, reason: 'NO_RESPONSE', model: 'claude-haiku-5-5' });
      expect(w.ops).toEqual(['reserve ask', `settle ${result.costMicroIdr}`]);
      expect(result.costMicroIdr).toBeGreaterThan(0n);
      expect(w.outcomes).toEqual([
        expect.objectContaining({ outcome: 'FAILED', costMicroIdr: result.costMicroIdr }),
      ]);
    }
  });

  it.each<[string, unknown, string, string]>([
    ['a refusal', { content: [], stop_reason: 'refusal', usage: { input_tokens: 10, output_tokens: 1 } }, 'VENDOR_REFUSED', 'REFUSED'],
    ['an answer cut off', { content: [{ type: 'text', text: 'Omzet' }], stop_reason: 'max_tokens', usage: { input_tokens: 10, output_tokens: 1 } }, 'TRUNCATED', 'FAILED'],
    ['an empty answer', { content: [], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 1 } }, 'EMPTY', 'FAILED'],
    ['a number the model wrote', vendorAnswer('anthropic', 'Omzet naik 8%.', 10, 1), 'STRAY_NUMBER', 'FAILED'],
    ['a placeholder nothing fills', vendorAnswer('anthropic', 'Laba {{laba}}.', 10, 1), 'UNKNOWN_PLACEHOLDER', 'FAILED'],
  ])('settles and refuses to show %s', async (_name, body, reason, outcome) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = watched();
    const result = await runLlm(request, { ...w, env: ENV, fetchImpl: standIn(() => ({ body })).impl });
    expect(result).toMatchObject({ ok: false, reason, tokensIn: 10, tokensOut: 1 });
    expect(w.ops).toEqual(['reserve ask', `settle ${result.costMicroIdr}`]);
    expect(w.outcomes).toEqual([expect.objectContaining({ outcome, model: 'claude-haiku-5-5' })]);
  });

  it('leaves room for a model that thinks before it answers, and reserves for that room too', async () => {
    // Claude counts its thinking inside max_tokens: with a limit sized for the answer alone, every
    // weekly draft of 14 to 28 Dec 2026 was cut off at exactly that limit and thrown away.
    const thought = 1_500;
    const thinker = standIn((sent) => {
      const used = Math.min(Number(sent.body.max_tokens), thought + 400);
      const whole = used === thought + 400;
      return {
        body: {
          content: [{ type: 'thinking', thinking: '' }, ...(whole ? [{ type: 'text', text: 'Omzet {{omzet}}.' }] : [])],
          stop_reason: whole ? 'end_turn' : 'max_tokens',
          usage: { input_tokens: 100, output_tokens: used },
        },
      };
    });
    const reserved: bigint[] = [];
    const ledger = budgetLedger(1_000n * RP);
    const result = await runLlm(request, {
      ledger: { ...ledger, reserve: (p, estimate) => (reserved.push(estimate), ledger.reserve(p, estimate)) },
      env: ENV,
      fetchImpl: thinker.impl,
    });
    expect(result).toMatchObject({ ok: true, text: 'Omzet Rp45.200.000.', tokensOut: thought + 400 });
    expect(reserved[0]).toBeGreaterThanOrEqual(result.costMicroIdr!);
  });

  it('says in the log which purpose paid for an answer it could not use, and why', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const body = { content: [], stop_reason: 'max_tokens', usage: { input_tokens: 10, output_tokens: 1 } };
    await runLlm(request, { ...watched(), env: ENV, fetchImpl: standIn(() => ({ body })).impl });
    expect(log.mock.calls).toEqual([['llm: ask: a paid answer was not used (TRUNCATED)']]);
  });

  it('holds `ask` to decision 8 even with no numbers given, and an agent only when it passes some', async () => {
    const vendor = standIn(() => 'Ada 3 depot.');
    const w = watched();
    const ask = { ...request, numbers: undefined };
    await expect(runLlm(ask, { ...w, env: ENV, fetchImpl: vendor.impl })).resolves.toMatchObject({ reason: 'STRAY_NUMBER' });
    const agent = { ...ask, purpose: 'agent:konten' };
    await expect(runLlm(agent, { ...w, env: ENV, fetchImpl: vendor.impl })).resolves.toMatchObject({
      ok: true,
      text: 'Ada 3 depot.',
    });
  });

  it('sends a temperature only to a model that takes one', async () => {
    const vendor = standIn(() => 'Baik.');
    const w = watched();
    const warm = { ...request, numbers: undefined, temperature: 0.2, messages: [{ role: 'user' as const, content: 'Halo' }] };
    await runLlm(warm, { ...w, env: ENV, fetchImpl: vendor.impl });
    await runLlm({ ...warm, purpose: 'agent:konten' }, { ...w, env: ENV, fetchImpl: vendor.impl });
    expect(vendor.sent[0]?.body).not.toHaveProperty('temperature');
    expect(vendor.sent[1]?.body).toMatchObject({ generationConfig: { temperature: 0.2 } });
  });

  it('refuses a prompt past its size before reserving anything', async () => {
    const vendor = standIn(() => 'x');
    const w = watched();
    const long = { ...request, messages: [{ role: 'user' as const, content: 'a '.repeat(40_000) }] };
    await expect(runLlm(long, { ...w, env: ENV, fetchImpl: vendor.impl })).resolves.toMatchObject({ reason: 'TOO_LONG' });
    expect(w.ops).toEqual([]);
    expect(vendor.sent).toEqual([]);
  });

  it('never logs the prompt or the key', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(...args));
    }
    const w = watched();
    await runLlm(request, { ...w, env: ENV, fetchImpl: standIn(() => 500).impl });
    await runLlm(request, { ...w, env: ENV, fetchImpl: (async () => Promise.reject(new TypeError('x'))) as typeof fetch });
    await runLlm(request, { ...w, env: { ...ENV, LLM_USD_IDR: '' }, fetchImpl: standIn(() => 'x').impl });
    const text = logged.map(String).join('\n');
    expect(logged.length).toBeGreaterThan(0);
    expect(text).not.toContain(ENV.LLM_ANTHROPIC_API_KEY);
    expect(text).not.toContain('Omzet bulan ini');
    expect(text).not.toContain(PHONE);
  });

  it.each<[string, Partial<LlmRequest>]>([
    ['a purpose that is not one', { purpose: 'chat bebas' }],
    ['the assistant speaking first', { messages: [{ role: 'assistant', content: 'Halo' }] }],
    ['ending on the assistant', { messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] }],
    ['two user turns in a row', { messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }, { role: 'user', content: 'c' }] }],
    ['an empty message', { messages: [{ role: 'user', content: ' ' }] }],
    ['no message', { messages: [] }],
    ['no output allowed', { maxOutputTokens: 0 }],
    ['more output than one answer holds, thinking included', { maxOutputTokens: 12_000 }],
    ['a temperature past 2', { temperature: 3 }],
    ['a timeout under a second', { timeoutMs: 100 }],
  ])('throws on %s, a mistake in the caller', async (_name, change) => {
    const w = watched();
    await expect(runLlm({ ...request, ...change }, { ...w, env: ENV })).rejects.toThrow();
    expect(w.ops).toEqual([]);
  });
});

describe('askLlm', () => {
  it('refuses a trail it could not write before anything else happens', async () => {
    const vendor = standIn(() => 'x');
    const db = {} as PrismaClient; // any use of it would throw
    const trail = { legalEntityIds: ['PT Contoh'], actorId: 'budi', actorRole: 'HEAD_OFFICE', metricKeys: [] };
    await expect(askLlm(db, { ...request, trail }, { env: ENV, fetchImpl: vendor.impl })).rejects.toThrow(/not an id/);
    expect(vendor.sent).toEqual([]);
  });
});

describe('review fixes', () => {
  it('gives the reservation back when the vendor was never reached: nothing was sent, nothing billed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const code of ['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN']) {
      const w = watched();
      const fetchImpl = (async () => {
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code }) });
      }) as typeof fetch;
      const result = await runLlm(request, { ...w, env: ENV, fetchImpl, now: () => 0 });
      expect(result).toEqual({ ok: false, reason: 'VENDOR_ERROR', detail: `unreachable ${code}`, model: 'claude-haiku-5-5', latencyMs: 0 });
      expect(w.ops).toEqual(['reserve ask', 'release']);
    }
  });

  it('still counts the whole reservation after a reset with no connect: the vendor may hold the request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = watched();
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }) });
    }) as typeof fetch;
    await expect(runLlm(request, { ...w, env: ENV, fetchImpl })).resolves.toMatchObject({ reason: 'NO_RESPONSE' });
    expect(w.ops[1]).toMatch(/^settle [1-9]/);
  });

  it('waits two minutes by default, as long as LLM_TIMEOUTS says per purpose, and as the request says first', async () => {
    const waits: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      waits.push(ms);
      return real(ms);
    });
    const vendor = standIn(() => 'Omzet {{omzet}}.');
    const env = { ...ENV, LLM_TIMEOUTS: 'agent:konten=300' };
    await runLlm(request, { ...watched(), env, fetchImpl: vendor.impl });
    await runLlm({ ...request, purpose: 'agent:konten' }, { ...watched(), env, fetchImpl: vendor.impl });
    await runLlm({ ...request, timeoutMs: 20_000 }, { ...watched(), env, fetchImpl: vendor.impl });
    expect(waits).toEqual([120_000, 300_000, 20_000]);
  });

  it('refuses a call, rather than throw, when LLM_TIMEOUTS is not readable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await runLlm(request, { ...watched(), env: { ...ENV, LLM_TIMEOUTS: 'ask=abc' }, fetchImpl: standIn(() => 'x').impl });
    expect(result).toMatchObject({ ok: false, reason: 'NOT_CONFIGURED' });
  });

  it('shows the model the number keys as they are: the filter never reads the numbers block', async () => {
    const vendor = standIn(() => 'Omzet {{omzet_depot_2026_0812345678901}}.');
    const numbers = { omzet_depot_2026_0812345678901: { value: 45_200_000, kind: 'rupiah' as const, label: 'omzet depot' } };
    const result = await runLlm({ ...request, numbers }, { ...watched(), env: ENV, fetchImpl: vendor.impl });
    expect(vendor.sent[0]?.prompt).toContain('{{omzet_depot_2026_0812345678901}}: omzet depot, Rp45.200.000');
    expect(result).toMatchObject({ ok: true, text: 'Omzet Rp45.200.000.' });
  });

  it('refuses a personal-data placeholder the model invented, which nothing in the prompt was hidden as', async () => {
    const vendor = standIn(() => 'Omzet {{omzet}}, hubungi [TELEPON_2] atau [EMAIL_1].');
    const result = await runLlm(request, { ...watched(), env: ENV, fetchImpl: vendor.impl });
    expect(result).toMatchObject({ ok: false, reason: 'STRAY_NUMBER' });
    expect(result.ok ? result.text : '').not.toContain(PHONE);
  });

  it('keeps its own placeholder usable, whatever case the model writes it in', async () => {
    const vendor = standIn(() => 'Omzet {{omzet}}, hubungi [telepon_1].');
    const result = await runLlm(request, { ...watched(), env: ENV, fetchImpl: vendor.impl });
    expect(result).toMatchObject({ ok: true, text: `Omzet Rp45.200.000, hubungi ${PHONE}.` });
  });

  it('asks nothing of a vendor in a call that needs a trail and has none', async () => {
    const vendor = standIn(() => 'x');
    await expect(askLlm({} as PrismaClient, request, { env: ENV, fetchImpl: vendor.impl })).rejects.toThrow(/trail/);
    expect(vendor.sent).toEqual([]);
  });
});

describe('round 2 fixes', () => {
  it.each([400, 401, 404, 422, 429, 503, 529])('gives the reservation back on HTTP %i: turned away, nothing billed', async (status) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = watched();
    const result = await runLlm(request, { ...w, env: ENV, fetchImpl: standIn(() => status).impl, now: () => 0 });
    expect(result).toMatchObject({ ok: false, reason: 'VENDOR_ERROR', detail: `HTTP ${status}` });
    expect(w.ops).toEqual(['reserve ask', 'release']);
  });

  it.each([408, 500, 502, 504])('counts the whole reservation on HTTP %i: the vendor may have worked on it', async (status) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = watched();
    const result = await runLlm(request, { ...w, env: ENV, fetchImpl: standIn(() => status).impl, now: () => 0 });
    expect(result).toMatchObject({ ok: false, reason: 'VENDOR_ERROR', detail: `HTTP ${status}` });
    expect(result.costMicroIdr).toBeGreaterThan(0n);
    expect(w.ops).toEqual(['reserve ask', `settle ${result.costMicroIdr}`]);
  });

  it('still returns a paid answer when settling or writing the trail fails after the vendor answered', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = watched();
    const ledger: SpendLedger = { ...w.ledger, settle: async () => Promise.reject(new Error('db down')) };
    const record = async () => Promise.reject(new Error('db down'));
    const vendor = standIn(() => 'Omzet {{omzet}}.');
    const result = await runLlm(request, { ledger, record, env: ENV, fetchImpl: vendor.impl });
    expect(result).toMatchObject({ ok: true, text: expect.stringContaining('Rp45.200.000') });
    expect(err).toHaveBeenCalledWith(expect.stringContaining('stale sweep'));
  });

  it('still reports a vendor error when the release itself fails, but throws when the reservation fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = watched();
    const ledger: SpendLedger = { ...w.ledger, release: async () => Promise.reject(new Error('db down')) };
    await expect(runLlm(request, { ledger, env: ENV, fetchImpl: standIn(() => 400).impl })).resolves.toMatchObject({
      reason: 'VENDOR_ERROR',
    });
    const broken = watched(() => Promise.reject(new Error('lock timeout')));
    await expect(runLlm(request, { ...broken, env: ENV, fetchImpl: standIn(() => 'x').impl })).rejects.toThrow('lock timeout');
  });

  it('names only the placeholders it holds in the note, and turns a literal one in the question into a lookalike', async () => {
    const vendor = standIn(() => 'Omzet {{omzet}}.');
    const asked = { ...request, messages: [{ role: 'user' as const, content: 'Apa arti [EMAIL_1]? Omzet bulan ini?' }] };
    await runLlm(asked, { ...watched(), env: ENV, fetchImpl: vendor.impl });
    expect(vendor.sent[0]?.prompt).toContain('(EMAIL_1)');
    expect(vendor.sent[0]?.prompt).not.toMatch(/\[EMAIL_1\]|\[TELEPON_1\]/);
    expect(vendor.sent[0]?.prompt).not.toContain('Penanda');
  });
});
