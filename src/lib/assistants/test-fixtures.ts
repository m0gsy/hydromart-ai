// Tests only: the read API, a person, a database and an LLM stand-in for the assistants.
import type { PrismaClient } from '@/generated/prisma/client';
import { checkAnswerTrailEntry, recordAnswer } from '@/lib/answer-trail';
import { type LlmRequest, runLlm, type SpendLedger, type TrailContext } from '@/lib/llm/call';
import { standIn, TEST_ENV } from '@/lib/llm/test-vendors';
import { createReader, LastGood } from '@/lib/read/client';
import { Run } from '@/lib/read/load';
import { D1, D2, D3, DEPOTS, envelope, fakeApi, NOW, type Route, SCOPE } from '@/lib/read/test-api';
import type { Answer } from '@/lib/read/types';

import { AskLimiter } from './limits';
import type { AskDeps } from './ask';
import { AlarmThrottle } from '@/lib/n8n-failure';

export { D1, D2, D3, NOW };
export const ENTITY = '00000000-0000-4000-8000-0000000000e1';
export const ACTOR = '00000000-0000-4000-8000-0000000000a1';
const BASE = '/dashboard/api/v1/ai/read';
export const MONEY = `${BASE}/money`;
export const HR = `${BASE}/hr`;
export const VISITS = `${BASE}/visits`;
export const TARGETS = `${BASE}/targets`;

/** One metric answer. `ID` answers any period, `ID@2026-10` only that month's date. */
export type Metrics = Record<string, Partial<Answer> | { status: number } | undefined>;

export const metric = (metricId: string, value: unknown, over: Partial<Answer> = {}): Partial<Answer> => ({ metricId, value, ...over });

const SCOPED = DEPOTS.slice(0, 3);

/** The AI read API with these metrics; an unknown metric of a path in the table is a 404. */
export function routesFor(metrics: Metrics): Record<string, Route> {
  const byMetric: Route = (q) => {
    const id = q.get('metric') ?? '';
    const date = q.get('date') ?? q.get('to') ?? '';
    const hit = metrics[`${id}@${date.slice(0, 7)}`] ?? metrics[id];
    if (!hit) return { status: 404, body: {} };
    if ('status' in hit && typeof hit.status === 'number') return { status: hit.status, body: {} };
    return { body: envelope({ metricId: id, period: { unit: q.get('period') ?? 'range', from: date, to: date }, ...(hit as Partial<Answer>) }) };
  };
  return {
    [MONEY]: byMetric,
    [HR]: byMetric,
    [VISITS]: byMetric,
    [TARGETS]: byMetric,
    [SCOPE]: (q) => ({
      body: envelope({
        metricId: 'meta.scope',
        period: { unit: 'day', from: q.get('date') ?? '', to: q.get('date') ?? '' },
        scope: { depotIds: SCOPED.map((d) => d.depotId), legalEntityIds: [ENTITY] },
        unit: 'depot',
        value: SCOPED.length,
        depots: SCOPED,
      }),
    }),
  };
}

export function runFor(metrics: Metrics, role = 'HEAD_OFFICE', routes: Record<string, Route> = routesFor(metrics)) {
  const api = fakeApi(routes);
  const reader = createReader({ apiUrl: 'https://api.example.test', token: 'jwt-of-the-person', account: `${ACTOR}|${role}|`, fetchImpl: api.impl, now: () => NOW, cache: new LastGood(), fresh: new LastGood() });
  return { run: new Run(reader, NOW, role, '/asisten/x'), calls: api.calls };
}

export const session = (role = 'HEAD_OFFICE') => ({ sub: ACTOR, role, depotId: null, exp: 0, token: 'jwt-of-the-person' });

/** A database that remembers the trail rows and answers the few reads the assistants make. */
export function fakeDb(over: { holds?: { depotId: string; status: string }[]; flags?: { rule: string; depotId: string | null; period: string }[]; cap?: bigint | null; spent?: bigint } = {}) {
  const rows: Record<string, unknown>[] = [];
  const tx = {
    $executeRaw: async () => 0,
    answerTrail: { create: async ({ data }: { data: Record<string, unknown> }) => (rows.push(data), { id: 'row' }), count: async () => 0 },
  };
  const db = {
    $transaction: async (work: (t: typeof tx) => unknown) => work(tx),
    depotHoldState: { findMany: async () => over.holds ?? [] },
    financeFlag: { findMany: async () => over.flags ?? [] },
    assistantSpendCap: { findUnique: async () => (over.cap === null ? null : { monthlyCapMicroIdr: over.cap ?? 300_000_000_000n }) },
    $queryRaw: async () => (over.spent ? [{ purpose: 'assistant:keuangan', spent: String(over.spent) }, { purpose: 'assistant:supervisor', spent: String(over.spent) }, { purpose: 'assistant:sdm', spent: String(over.spent) }] : []),
  } as unknown as PrismaClient;
  return { db, rows };
}

/** The real LLM path (runLlm) over a stand-in vendor and a ledger that always has room, writing the trail like askLlm. */
export function llmStandIn(db: PrismaClient, answer: Parameters<typeof standIn>[0], ledger: Partial<SpendLedger> = {}) {
  const vendor = standIn(answer);
  const full: SpendLedger = {
    reserve: async () => ({ ok: true, id: 'r1', usedPercent: 10, warn: false }),
    settle: async () => true,
    release: async () => true,
    ...ledger,
  };
  const llm = async (request: LlmRequest & { trail: TrailContext }) => {
    const { trail, ...rest } = request;
    checkAnswerTrailEntry({ ...trail, outcome: 'REFUSED' });
    return runLlm(rest, {
      ledger: full,
      record: (outcome) => recordAnswer(db, { ...trail, ...outcome }),
      routes: async () => 'anthropic:claude-haiku-5-5',
      env: TEST_ENV,
      fetchImpl: vendor.impl,
    });
  };
  return { llm, sent: vendor.sent };
}

export function depsFor(db: PrismaClient, over: Partial<AskDeps> = {}): AskDeps {
  return {
    db,
    llm: async () => {
      throw new Error('no LLM call expected');
    },
    limiter: new AskLimiter(),
    alarms: new AlarmThrottle(),
    alarm: async () => true,
    keyReady: async () => true,
    mayLlm: async () => true,
    ...over,
  };
}

const rows = (list: Record<string, unknown>[]) => ({ total: 0, byDepot: list });
export const byDepot = (list: Record<string, unknown>[]) => rows(list);

/** A healthy Supervisor day: Galaxy is far behind, Bintara fine, Kemang never visited. */
export const SUPERVISOR_METRICS: Metrics = {
  'V-01': metric('V-01', { total: 5, byDepot: [{ depotId: D1, value: 1 }, { depotId: D2, value: 4 }, { depotId: D3, value: 0 }] }, { unit: 'kunjungan' }),
  'V-02': metric('V-02', { byDepot: [{ depotId: D1, days: 21 }, { depotId: D2, days: 3 }, { depotId: D3, days: null }] }, { unit: 'hari' }),
  'V-03': metric('V-03', { byDepot: [{ depotId: D1, open: 4, overdue: 2 }, { depotId: D2, open: 0, overdue: 0 }, { depotId: D3, open: 1, overdue: 0 }] }, { unit: 'tindak lanjut' }),
  'V-04': metric('V-04', { total: 3, byDepot: [{ depotId: D1, value: 2 }, { depotId: D2, value: 1 }, { depotId: D3, value: 0 }] }, { unit: 'temuan' }),
  'T-01': metric('T-01', { byDepot: [{ depotId: D1, target: 100, actual: 20, pct: 20 }, { depotId: D2, target: 100, actual: 60, pct: 60 }, { depotId: D3, target: null, actual: 0, pct: null }] }, { unit: 'persen' }),
  'U-04': metric('U-04', { total: { shortfallIdr: 50000 }, byDepot: [{ depotId: D1, value: { shortfallIdr: 50000 } }, { depotId: D2, value: { shortfallIdr: 0 } }, { depotId: D3, value: { shortfallIdr: 0 } }] }),
};

export const KEUANGAN_METRICS: Metrics = {
  'P-03': metric('P-03', 90_000_000, { unit: 'Rp' }),
  'P-02': metric('P-02', 1_000_000, { unit: 'Rp' }),
  'U-02': metric('U-02', { total: { totalIdr: 5_000_000, count: 9, byAge: { '0-1': { amountIdr: 1_000_000, count: 4 }, '8+': { amountIdr: 2_500_000, count: 3 } } }, byDepot: [] }),
  'U-04': metric('U-04', { total: { collectedIdr: 20_000_000, depositedIdr: 18_000_000, undepositedIdr: 1_500_000, expectedIdr: 20_000_000, shortfallIdr: 500_000, surplusIdr: 0 }, byDepot: [{ depotId: D1, value: { shortfallIdr: 400_000 } }, { depotId: D2, value: { shortfallIdr: 100_000 } }] }),
  'U-05': metric('U-05', { cashIdr: 3_000_000, shiftVariance: { shifts: 4, shortfallIdr: 20_000, surplusIdr: 0 } }),
  'L-06': metric('L-06', 30_000_000, { label: 'laba kotor: omzet dikurangi HPP' }),
  'L-07': { metricId: 'L-07', status: 'belum_ada', value: null, reason: 'Gaji bulan ini belum selesai digaji, atau data gaji tidak terbaca.' },
  'L-08': { metricId: 'L-08', status: 'belum_ada', value: null, reason: 'Margin kosong: laba bersih belum terbaca.' },
  'L-09': { metricId: 'L-09', status: 'belum_ada', value: null, reason: 'Arus kas belum lengkap.' },
  'L-06@2026-10': metric('L-06', 28_000_000),
  'L-07@2026-10': metric('L-07', 9_000_000),
  'L-08@2026-10': metric('L-08', 10.5, { unit: 'persen' }),
};

export const SDM_METRICS: Metrics = {
  'H-01': metric('H-01', { total: 42, byDepot: [] }, { unit: 'orang' }),
  'H-02@2026-10': metric('H-02', { present: 500, late: 30, absent: 10, leave: 12, pending: 0, scheduledDays: 552, rate: { status: 'ok', value: 96.0, unit: 'persen' } }),
  'H-02@2026-09': metric('H-02', { present: 480, late: 30, absent: 20, leave: 10, pending: 0, scheduledDays: 540, rate: { status: 'ok', value: 94.4, unit: 'persen' } }),
  'H-07': { metricId: 'H-07', status: 'belum_ada', value: null, reason: 'Turnover belum dihitung di mana pun.' },
};
