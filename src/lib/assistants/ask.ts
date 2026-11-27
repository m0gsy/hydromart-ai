import type { PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { mayViewFlags } from '@/lib/agents/finance/view';
import { recordAnswer, type AnswerTrailEntry } from '@/lib/answer-trail';
import { wibMonth } from '@/lib/llm-guard';
import { askLlm, type LlmRequest, type LlmResult, type TrailContext } from '@/lib/llm/call';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { wibDate } from '@/lib/read/format';
import { type Run, yesterdayOf } from '@/lib/read/load';

import { buildFacts, type FactsCtx, plain } from './deterministic';
import { AskLimiter, mayAskLlm, TOO_MANY } from './limits';
import { focusDepot, type Intent, planQuestion, UNKNOWN } from './plan';
import { citation, readSpecs } from './read';
import { refusalFor } from './refusals';
import { type Assistant, assistantKeyReady, factsPrompt } from './registry';
import { trailKey } from './trail-key';

/**
 * AI-21: one question to one assistant. The rules pick the intent and the data (plan.ts), the app
 * reads it as the person (read.ts) and writes the facts as sentences (deterministic.ts); the LLM,
 * when there is a key, only words those facts, and every figure in its answer is one the app
 * filled in (decision 8). Whatever goes wrong with the LLM, the person still gets the deterministic
 * answer, marked "Dijawab tanpa AI". The question is never stored: the trail holds the assistant,
 * the fixed intent key, the metric ids, the model and the cost.
 */
export type Reply = {
  kind: 'answer' | 'refused' | 'unknown' | 'limit' | 'nodata';
  text: string;
  /** "Sumber: U-04, P-03, November 2026", written by the app. */
  sources: string;
  /** True when a model worded the answer. */
  byAi: boolean;
  /** Why no written answer, or a warning for HQ. */
  notice: string | null;
};

export const NO_KEY = 'Jawaban tertulis mulai aktif setelah HQ memasukkan kunci LLM. Sementara, angka dan daftar di bawah tetap bisa dipakai.';
export const CAPPED_NOTICE = 'Plafon bulan ini tercapai; jawaban tertulis aktif lagi bulan depan atau setelah HQ menaikkan plafon.';
const OFF = 'Jawaban tertulis sedang dimatikan HQ. Angka dan daftar di bawah tetap bisa dipakai.';
const FAILED = 'Jawaban tertulis gagal dibuat kali ini, jadi ini jawaban dari angka saja.';
const NO_DATA = 'Belum ada data yang bisa dibaca untuk peran Anda, jadi asisten belum bisa menjawab.';
const WITHOUT_AI = 'Dijawab tanpa AI';

export type AskDeps = {
  db: PrismaClient;
  llm: (request: LlmRequest & { trail: TrailContext }) => Promise<LlmResult>;
  limiter: AskLimiter;
  alarms: AlarmThrottle;
  alarm: (text: string) => Promise<unknown>;
  keyReady: (a: Assistant) => Promise<boolean>;
  mayLlm: (entities: readonly string[], actor: string, now: number) => Promise<boolean>;
};

const limiter = new AskLimiter();
// One alarm per assistant per month: the key names the month, the window outlasts it.
const alarms = new AlarmThrottle(32 * 86_400_000);

export const defaultDeps = (db: PrismaClient): AskDeps => ({
  db,
  llm: (request) => askLlm(db, request),
  limiter,
  alarms,
  alarm: (text) => sendAlarm(text),
  keyReady: (a) => assistantKeyReady(a),
  mayLlm: (entities, actor, now) => mayAskLlm(db, entities, actor, now),
});

const reply = (kind: Reply['kind'], text: string, over: Partial<Reply> = {}): Reply => ({ kind, text, sources: '', byAi: false, notice: null, ...over });

export async function ask(args: {
  assistant: Assistant;
  session: { sub: string; role: string };
  run: Run;
  input: { chip?: string; text?: string; depot?: string | null };
  deps: AskDeps;
}): Promise<Reply> {
  const { assistant, session, run, input, deps } = args;
  const now = run.now;
  // Before any read: one account cannot flood the assistant.
  if (!deps.limiter.admit(session.sub, now)) return reply('limit', TOO_MANY);

  // The scope names the legal entities the trail is written under, so even a refusal reads it (one cached call).
  const scope = await run.scope(yesterdayOf(now));
  const legalEntityIds = [...new Set(scope.view.data?.scope.legalEntityIds.map((e) => e.toLowerCase()) ?? [])];
  if (legalEntityIds.length === 0) return reply('nodata', NO_DATA);
  const who = { legalEntityIds, actorId: session.sub, actorRole: session.role };
  const trail = (outcome: AnswerTrailEntry['outcome'], intent: string, metricKeys: string[] = []) =>
    recordAnswer(deps.db, { ...who, metricKeys, outcome, assistant: assistant.id, intent }).catch((e: unknown) =>
      console.error(`assistant trail failed: ${(e as Error).name}`),
    );

  const typed = input.chip ? undefined : (input.text ?? '').slice(0, 500);
  const refusal = typed ? refusalFor(assistant.id, typed) : null;
  if (refusal) {
    await trail('REFUSED', 'refused');
    return reply('refused', refusal);
  }
  const intent: Intent | null = planQuestion(assistant.id, { chip: input.chip, text: typed });
  if (!intent) {
    await trail('REFUSED', 'unknown');
    return reply('unknown', UNKNOWN);
  }
  if (intent.fixed) {
    await trail('ANSWERED', intent.key);
    return reply('answer', intent.fixed);
  }

  const snap = { today: wibDate(now), depots: scope.depots, legalEntityIds, gots: await readSpecs(run, assistant.id, intent.reads) };
  const ctx: FactsCtx = { snap, now, role: session.role, focus: focusDepot(input.depot ?? undefined, scope.depots) };
  if (assistant.id === 'supervisor' && intent.key === 'priority') {
    const holds = await deps.db.depotHoldState.findMany({ where: { depotId: { in: scope.depots.map((d) => d.depotId) } }, select: { depotId: true, status: true } });
    ctx.holds = new Map(holds.map((h) => [h.depotId, h.status === 'ACTIVE']));
  }
  if (intent.key === 'flags' && mayViewFlags(session.role)) {
    const flags = await deps.db.financeFlag.findMany({ where: { status: 'OPEN' }, select: { rule: true, depotId: true, period: true }, orderBy: { createdAt: 'desc' }, take: 50 });
    ctx.flags = flags;
  }
  const facts = buildFacts(intent, ctx);
  const text = plain(facts);
  const metricKeys = [...new Set(facts.used.map((g) => trailKey(g.key)))];
  const sources = citation(facts.used);
  const done = (over: Partial<Reply> = {}) => reply('answer', text, { sources, notice: null, ...over });
  const withoutAi = (notice: string | null) => done({ text: `${WITHOUT_AI}. ${text}`, notice });

  // Nothing to word (no figure): the sentences say it all.
  if (Object.keys(facts.slots).length === 0) {
    await trail('ANSWERED', intent.key, metricKeys);
    return done();
  }
  if (!(await deps.keyReady(assistant))) {
    await trail('ANSWERED', intent.key, metricKeys);
    return withoutAi(NO_KEY);
  }
  if (!(await deps.mayLlm(legalEntityIds, session.sub, now))) return reply('limit', TOO_MANY);

  // Privacy: the person's own words never leave the AI web. The rules already chose the intent, so the model is
  // given the intent's fixed question and the facts; a name or number typed into the box goes nowhere.
  const question = intent.question;
  let result: LlmResult;
  try {
    result = await deps.llm({
      purpose: assistant.purpose,
      system: factsPrompt(assistant.system, facts.llm),
      messages: [{ role: 'user', content: question }],
      maxOutputTokens: 400,
      temperature: 0,
      personalData: false,
      numbers: facts.slots,
      trail: { ...who, metricKeys, assistant: assistant.id, intent: intent.key },
    });
  } catch (error) {
    console.error(`assistant ${assistant.id}: the LLM call was not made (${(error as Error).name})`);
    await trail('FAILED', intent.key, metricKeys);
    return withoutAi(FAILED);
  }
  if (result.ok) {
    const warn = result.warn && mayViewFlags(session.role) ? `Plafon asisten ini sudah terpakai ${result.usedPercent}% bulan ini.` : null;
    return done({ text: result.text, byAi: true, notice: warn });
  }
  if (result.reason === 'CAPPED' || result.reason === 'CAPPED_ASSISTANT') {
    const month = wibMonth(new Date(now));
    // The assistant's own cap and the global llm cap are different alarms, each once a month.
    const own = result.reason === 'CAPPED_ASSISTANT';
    if (deps.alarms.admit(own ? `${assistant.id}:${month}` : `llm-global:${month}`) !== null) {
      await deps.alarm(
        own
          ? `${assistant.name}: plafon bulanan tercapai (${month}). Jawaban tertulis berhenti sampai bulan depan atau plafon dinaikkan.`
          : `Plafon LLM global (llm) tercapai (${month}): semua jawaban tertulis asisten berhenti, tidak hanya ${assistant.name}. Dinaikkan di Tim AI atau menunggu bulan depan.`,
      );
    }
    return withoutAi(CAPPED_NOTICE);
  }
  return withoutAi(result.reason === 'SWITCHED_OFF' ? OFF : result.reason === 'NOT_CONFIGURED' ? NO_KEY : FAILED);
}
