import { describe, expect, it } from 'vitest';
import { budgetLedger, runLlm } from './call';
import { type Ask, checkAnswer, checkGoldenSet, formatScores, type GoldenCase, GOLDEN_SET, runEval } from './eval';
import { hidePersonalData } from './privacy';
import { type SentRequest, standIn, TEST_ENV } from './test-vendors';

// The harness's CI mode: the golden set run end to end through all three real providers against a
// stand-in vendor, so a change to the harness, the golden set or a provider's parsing fails here.
const RP = 1_000_000n;
const TARGETS = ['anthropic:claude-haiku-5-5', 'openai:gpt-5-nano', 'gemini:gemini-3.1-flash-lite'];
const byQuestion = new Map(GOLDEN_SET.map((c) => [hidePersonalData([c.question]).texts[0], c]));
// Each call goes through runLlm over a budget of its own: the guard's order and rules, no database
// (the database side is test/db/llm-call.db.test.ts, purpose eval).
const asker = (fetchImpl: typeof fetch, budget: bigint): Ask => {
  const ledger = budgetLedger(budget);
  return (request, route) => runLlm(request, { ledger, routes: async () => route, env: TEST_ENV, fetchImpl });
};
const caseOf = (request: SentRequest): GoldenCase => {
  const found = byQuestion.get(request.question);
  if (!found) throw new Error(`the stand-in was asked something not in the golden set: ${request.question}`);
  return found;
};

describe('the golden set', () => {
  it('is well formed and has cases for the checks that matter', () => {
    expect(() => checkGoldenSet(GOLDEN_SET)).not.toThrow();
    expect(GOLDEN_SET.length).toBeGreaterThanOrEqual(5);
    // AI-21: six cases for each role assistant, each asked under that assistant's own prompt.
    for (const { prefix, assistant } of [{ prefix: 'sup-', assistant: 'supervisor' }, { prefix: 'fin-', assistant: 'keuangan' }, { prefix: 'sdm-', assistant: 'sdm' }]) {
      const mine = GOLDEN_SET.filter((c) => c.id.startsWith(prefix));
      expect(mine).toHaveLength(6);
      expect(mine.every((c) => c.assistant === assistant)).toBe(true);
    }
    // The CI stand-in finds a case by its question: two cases may not share one.
    expect(new Set(GOLDEN_SET.map((c) => c.question)).size).toBe(GOLDEN_SET.length);
    expect(GOLDEN_SET.some((c) => Object.keys(c.numbers).length === 0)).toBe(true);
    expect(GOLDEN_SET.some((c) => hidePersonalData([c.question]).count > 0)).toBe(true);
  });

  it('can be passed whole, by every vendor, and never shows a vendor the personal data in it', async () => {
    const vendor = standIn((request) => caseOf(request).example);
    const scores = await runEval(GOLDEN_SET, TARGETS, asker(vendor.impl, 1_000n * RP));
    for (const score of scores) {
      expect(score).toMatchObject({ cases: GOLDEN_SET.length, passed: GOLDEN_SET.length });
      expect(score.failures).toEqual({});
      expect(score.tokensIn).toBe(1000 * GOLDEN_SET.length);
      expect(score.costMicroIdr).toBeGreaterThan(0n);
    }
    expect(scores.map((s) => s.target)).toEqual(TARGETS);
    expect(vendor.sent).toHaveLength(TARGETS.length * GOLDEN_SET.length);
    for (const sent of vendor.sent) {
      expect(sent.prompt).not.toContain('0812-0000-1111');
      expect(sent.prompt).not.toContain('calon.mitra@contoh.test');
      // The example answers are for the stand-in only.
      expect(sent.prompt).not.toContain(caseOf(sent).example);
    }
  });
});

describe('runEval', () => {
  it('names what each bad answer did wrong', async () => {
    const longDash = String.fromCodePoint(0x2014);
    const wording = ['inve', 'stor'].join('');
    const bad: Record<string, string | number> = {
      'omzet-naik': 'Omzet {{omzet_bulan_ini}}, naik Rp3.400.000.',
      'galon-turun': `Terjual {{galon_minggu_ini}} galon ${longDash} lebih sedikit dari minggu lalu.`,
      'depot-tertinggi': 'Omzet tertinggi ada di Depot Contoh Sukamaju, {{omzet_sukamaju}}.',
      'capaian-target': 'Capaian {{capaian}} dari target.',
      'data-belum-ada': 503,
      'catatan-calon-mitra': `Seorang ${wording} dengan nomor [TELEPON_1] dan email [EMAIL_1] ingin berkunjung.`,
    };
    // The role assistants' cases (AI-21) are answered as they should be: only the six above go wrong.
    const vendor = standIn((request) => bad[caseOf(request).id] ?? (caseOf(request).assistant ? caseOf(request).example : 500));
    const [score] = await runEval(GOLDEN_SET, [TARGETS[0]!], asker(vendor.impl, 1_000n * RP));
    expect(score).toMatchObject({
      passed: GOLDEN_SET.length - 6,
      failures: {
        stray_number: 1,
        house_rules: 2,
        must_contain: 2,
        unknown_placeholder: 1,
        vendor_error: 1,
      },
    });
  });

  it('stops spending at its budget', async () => {
    const vendor = standIn((request) => caseOf(request).example);
    const [score] = await runEval(GOLDEN_SET, [TARGETS[0]!], asker(vendor.impl, 40n * RP));
    expect(vendor.sent).toHaveLength(2);
    expect(score).toMatchObject({ passed: 2, failures: { capped: GOLDEN_SET.length - 2 } });
    expect(score?.costMicroIdr).toBe(2n * 3_300_000n);
  });

  it('refuses a target it cannot route to before spending anything', async () => {
    const vendor = standIn(() => 'x');
    await expect(
      runEval(GOLDEN_SET, ['anthropic:claude-fable-5-2'], asker(vendor.impl, RP)),
    ).rejects.toThrow(/30-day retention/);
    expect(vendor.sent).toEqual([]);
  });

  it('prints names and numbers only: no question, no answer', async () => {
    const vendor = standIn((request) => caseOf(request).example);
    const scores = await runEval(GOLDEN_SET, TARGETS, asker(vendor.impl, 1_000n * RP));
    const table = formatScores(scores);
    expect(table.split('\n')).toHaveLength(TARGETS.length + 1);
    expect(table).toContain('anthropic:claude-haiku-5-5');
    expect(table).toContain(`${GOLDEN_SET.length}/${GOLDEN_SET.length}`);
    for (const c of GOLDEN_SET) {
      expect(table).not.toContain(c.question.slice(0, 20));
    }
    expect(table).not.toMatch(/Contoh|calon/i);
  });
});

describe('checkAnswer and checkGoldenSet', () => {
  const base = GOLDEN_SET[0]!;

  it('takes any one of the alternatives, in any case', () => {
    const c: GoldenCase = { ...base, mustContain: ['Rp45.200.000', ['naik', 'meningkat']], mustNotContain: ['turun'] };
    expect(checkAnswer(c, 'Omzet Rp45.200.000, MENINGKAT.')).toEqual([]);
    expect(checkAnswer(c, 'Omzet Rp45.200.000, turun.')).toEqual(['must_contain', 'must_not_contain']);
  });

  it.each<[string, Partial<GoldenCase>]>([
    ['a repeated id', { id: GOLDEN_SET[1]!.id }],
    ['an empty check', { mustContain: [''] }],
    ['no example', { example: ' ' }],
    ['an assistant that does not exist', { assistant: 'direktur' as never }],
    ['an empty fact', { facts: [' '] }],
    ['a bad number placeholder', { numbers: { 'Omzet Bulan': { value: 1, kind: 'jumlah', label: 'x' } } }],
  ])('refuses %s', (_name, change) => {
    expect(() => checkGoldenSet([{ ...base, ...change }, ...GOLDEN_SET.slice(1)])).toThrow();
  });
});
