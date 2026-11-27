import { scan } from '../../../scripts/repo-rules.mjs';
import type { LlmRequest, LlmResult } from './call';
import { parseRoute } from './config';
import golden from './golden-set.json';
import { type AssistantId, ASSISTANTS, factsPrompt } from '@/lib/assistants/registry';
import { checkSlots, type NumberSlots } from './numbers';

/**
 * AI-8: the evaluation harness (owner decision 24 Nov 2026: "pakai semacam harness"). Each
 * `vendor:model` named is asked every case of the golden set through the path the app uses
 * (askLlm: the kill switches and the monthly cap under the purpose `eval`, the personal-data
 * filter, decision 8's numbers, the provider, the cost), within a budget of its own besides, and
 * scored on what the answer must and must
 * not contain and on the house rules every text here obeys (scripts/repo-rules.mjs: no emoji, no
 * long dash, "calon mitra"). Only aggregate numbers come out: no answer is kept or printed.
 *
 * CI runs it against a stand-in vendor (eval.test.ts); the owner runs it against real ones with
 * `npm run llm:eval` (README, "LLM (AI-8)").
 */
export interface GoldenCase {
  id: string;
  /** AI-21: asked under this role assistant's system prompt (and its facts) instead of Tanya AI's. */
  assistant?: AssistantId;
  /** AI-21: the facts the assistant is given, with placeholders and no digit outside them. */
  facts?: string[];
  question: string;
  numbers: NumberSlots;
  /** Each item must appear (case aside); an array is alternatives, any one of which will do. */
  mustContain: (string | string[])[];
  mustNotContain: string[];
  /**
   * A good answer as the model would write it, placeholders and all. Never sent to a vendor: CI's
   * stand-in answers with it, which proves the case can be passed.
   */
  example: string;
}

export const GOLDEN_SET = golden.cases as unknown as GoldenCase[];

/** The system prompt every case is asked under: the house rules for Tanya AI. */
export const EVAL_SYSTEM = [
  'Kamu asisten data internal HYDROMART untuk tim kantor pusat dan depot.',
  'Jawab dalam bahasa Indonesia yang wajar, paling banyak tiga kalimat, langsung ke pokoknya.',
  'Pakai hanya data yang diberikan di sini. Bila data yang ditanyakan tidak ada, katakan datanya belum tersedia; jangan menebak.',
  'Sebut orang yang ingin membuka depot waralaba "calon mitra".',
  'Jangan memakai emoji, tanda pisah panjang, atau format markdown.',
].join('\n');

/** Room for a model that thinks before it answers: a cut-off answer would count against it. */
const EVAL_MAX_OUTPUT_TOKENS = 4096;

export interface Score {
  target: string;
  cases: number;
  passed: number;
  /** Failed checks by name, and calls that failed by reason in lower case. */
  failures: Record<string, number>;
  tokensIn: number;
  tokensOut: number;
  costMicroIdr: bigint;
  latencyMs: { p50: number; max: number };
}

export function checkGoldenSet(cases: readonly GoldenCase[]): void {
  const ids = new Set<string>();
  const text = (value: unknown) => typeof value === 'string' && value.trim() !== '';
  for (const c of cases) {
    if (!/^[a-z0-9-]{1,64}$/.test(c.id) || ids.has(c.id)) throw new Error(`golden set: bad or repeated id ${JSON.stringify(c.id)}`);
    ids.add(c.id);
    checkSlots(c.numbers);
    const wanted = c.mustContain.flat();
    if (c.assistant !== undefined && !Object.hasOwn(ASSISTANTS, c.assistant)) throw new Error(`golden set: ${c.id} names an assistant that does not exist`);
    if (!(c.facts ?? []).every(text)) throw new Error(`golden set: ${c.id} has an empty fact`);
    if (!text(c.question) || !text(c.example) || !wanted.every(text) || !c.mustNotContain.every(text)) {
      throw new Error(`golden set: ${c.id} needs a question, an example and non-empty checks`);
    }
  }
}

/** The checks an answer failed: empty when it passed. */
export function checkAnswer(c: GoldenCase, answer: string): string[] {
  const lower = answer.toLowerCase();
  const has = (word: string) => lower.includes(word.toLowerCase());
  const failed: string[] = [];
  if (!c.mustContain.every((want) => (Array.isArray(want) ? want.some(has) : has(want)))) failed.push('must_contain');
  if (c.mustNotContain.some(has)) failed.push('must_not_contain');
  if (scan('answer.txt', answer).length > 0) failed.push('house_rules');
  return failed;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.floor((sorted.length - 1) / 2)]!;
};

/** One call to a route (vendor:model), by way of the guard: eval.live.ts's is askLlm. */
export type Ask = (request: LlmRequest, route: string) => Promise<LlmResult>;

/** Every case for every target, one at a time, each call through ask. */
export async function runEval(
  cases: readonly GoldenCase[],
  targets: readonly string[],
  ask: Ask,
): Promise<Score[]> {
  checkGoldenSet(cases);
  for (const target of targets) parseRoute(target);
  const scores: Score[] = [];
  for (const target of targets) {
    const failures: Record<string, number> = {};
    const latencies: number[] = [];
    const score = { target, cases: cases.length, passed: 0, failures, tokensIn: 0, tokensOut: 0, costMicroIdr: 0n };
    for (const c of cases) {
      const result = await ask(
        {
          purpose: 'eval',
          system: c.assistant ? factsPrompt(ASSISTANTS[c.assistant].system, c.facts ?? []) : EVAL_SYSTEM,
          messages: [{ role: 'user', content: c.question }],
          maxOutputTokens: EVAL_MAX_OUTPUT_TOKENS,
          temperature: 0,
          // Made-up data only: nothing in the golden set is anyone's.
          personalData: false,
          numbers: c.numbers,
        },
        target,
      );
      const failed = result.ok ? checkAnswer(c, result.text) : [result.reason.toLowerCase()];
      if (failed.length === 0) score.passed += 1;
      for (const name of failed) failures[name] = (failures[name] ?? 0) + 1;
      score.tokensIn += result.tokensIn ?? 0;
      score.tokensOut += result.tokensOut ?? 0;
      score.costMicroIdr += result.costMicroIdr ?? 0n;
      if (result.latencyMs !== undefined) latencies.push(result.latencyMs);
    }
    scores.push({ ...score, latencyMs: { p50: median(latencies), max: Math.max(0, ...latencies) } });
  }
  return scores;
}

/** The scores as a table of names and numbers: no question, no answer. */
export function formatScores(scores: readonly Score[]): string {
  const rows = scores.map((s) => [
    s.target,
    `${s.passed}/${s.cases}`,
    Object.entries(s.failures)
      .map(([name, n]) => `${name} ${n}`)
      .join(', ') || '-',
    `${s.tokensIn}/${s.tokensOut}`,
    `Rp${(Number(s.costMicroIdr) / 1_000_000).toFixed(2).replace('.', ',')}`,
    `${s.latencyMs.p50}/${s.latencyMs.max} ms`,
  ]);
  const head = ['model', 'passed', 'failed', 'tokens in/out', 'cost', 'latency p50/max'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i]!.length)));
  return [head, ...rows].map((row) => row.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd()).join('\n');
}
