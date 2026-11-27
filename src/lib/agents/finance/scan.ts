// AI-31: the daily scan of the Keuangan agent. It READS the AI read API (money group: U-04, U-05,
// U-02, each with split=depot) as the AI web's own machine account (src/lib/agents/machine.ts) and
// its own spend ledger, applies the rules of rules.ts, and writes only finance_flags: a depot, a
// rule, a period and a severity, never an amount (the figures are read where the person is scoped
// to see them). It has no tool that moves money. Without a read identity the route skips the scan.
import type { PrismaClient } from '@/generated/prisma/client';
import type { Reader } from '@/lib/read/client';
import { addDays, wibDate } from '@/lib/read/format';
import type { Answer } from '@/lib/read/types';

import { queueAgentNotice } from '../notice';
import { fromMicro } from '../rules';
import { logWork, monthSpendByAgent } from '../spend';
import { DEFAULT_SETTINGS, paymentAgeRule, shortfallRules, spendPaceRule, type Candidate, type DayShortfall, type Settings } from './rules';

export const MONEY_PATH = '/dashboard/api/v1/ai/read/money';
const CHUNK = 7;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** The per-depot rows of a split answer: `value: { total, byDepot: [{ depotId, value }] }`, or null when it is not one. */
export function depotRows(a: Answer): { depotId: string; value: unknown }[] | null {
  if (a.status !== 'ok' || !isObject(a.value) || !Array.isArray(a.value.byDepot)) return null;
  const rows: { depotId: string; value: unknown }[] = [];
  for (const r of a.value.byDepot) {
    if (!isObject(r) || typeof r.depotId !== 'string' || !UUID.test(r.depotId)) return null;
    rows.push({ depotId: r.depotId.toLowerCase(), value: r.value });
  }
  return rows;
}

/** U-04's shortfall (whole rupiah) of one depot's value, or null when it cannot be read. */
export const u04Shortfall = (value: unknown): number | null => (isObject(value) ? num(value.shortfallIdr) : null);

/** U-05's till shortfall of one depot's value: null when shiftVariance cannot be read (never taken as 0). */
export const u05Shortfall = (value: unknown): number | null => (isObject(value) && isObject(value.shiftVariance) ? num(value.shiftVariance.shortfallIdr) : null);

/** U-02's bucket 8+ (total rupiah and count) of one depot's value, whichever of the two shapes it takes. */
export function u02Bucket8(value: unknown): { totalIdr: number; count: number } | null {
  if (!isObject(value) || !isObject(value.byAge)) return null;
  const b = value.byAge['8+'];
  if (num(b) !== null) return { totalIdr: b as number, count: 0 };
  // HD's tally() writes { amountIdr, count }; totalIdr is the older spelling this scan was first written against.
  const amount = isObject(b) ? (num(b.amountIdr) ?? num(b.totalIdr)) : null;
  return amount !== null ? { totalIdr: amount, count: num((b as Record<string, unknown>).count) ?? 0 } : null;
}

/** `unreadable`: days (U-04, U-05) or answers (U-02) that could not be read, per source: a partial read is not a quiet day. */
export type ScanResult = { created: number; unreadable: { u04: number; u05: number; u02: number } };

const monthDays = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
const okData = (o: { kind: string; data?: Answer }): Answer | null => (o.kind === 'ok' || o.kind === 'cached' ? (o.data ?? null) : null);

/**
 * Stores the candidates that are new, as ids, rule, period and severity only. The same rule, depot,
 * agent and period is never raised twice, whatever its status: a unique index holds that (NULLs equal),
 * and ON CONFLICT DO NOTHING makes two scans at once raise one flag.
 */
async function store(db: PrismaClient, found: Candidate[]): Promise<number> {
  let created = 0;
  for (const c of found) {
    const { count } = await db.financeFlag.createMany({
      data: [{ rule: c.rule, depotId: c.depotId, agentId: c.agentId, period: c.period, severity: c.severity, detail: {} }],
      skipDuplicates: true,
    });
    created += count;
  }
  return created;
}

export async function scanFinance(db: PrismaClient, reader: Pick<Reader, 'answer'>, now: Date = new Date()): Promise<ScanResult> {
  const s: Settings = (await db.financeSettings.findUnique({ where: { id: 1 } })) ?? DEFAULT_SETTINGS;
  const today = wibDate(now);
  const month = today.slice(0, 7);
  const found: Candidate[] = [];
  const unreadable = { u04: 0, u05: 0, u02: 0 };

  const days = Array.from({ length: s.windowDays }, (_, i) => addDays(today, -(s.windowDays - i)));
  const perDepot = new Map<string, DayShortfall[]>();
  let anyRead = false;
  for (let i = 0; i < days.length; i += CHUNK) {
    const answers = await Promise.all(
      days.slice(i, i + CHUNK).map(async (day) => {
        const [a, b] = await Promise.all(['U-04', 'U-05'].map((metric) => reader.answer(MONEY_PATH, { metric, period: 'day', date: day, split: 'depot' })));
        const cod = a ? okData(a) : null;
        const till = b ? okData(b) : null;
        return { day, cod: cod ? depotRows(cod) : null, till: till ? depotRows(till) : null };
      }),
    );
    for (const { day, cod, till } of answers) {
      if (!cod) unreadable.u04 += 1;
      if (!till) unreadable.u05 += 1;
      if (!cod && !till) continue;
      anyRead = true;
      const sums = new Map<string, number>();
      for (const r of cod ?? []) {
        const v = u04Shortfall(r.value);
        if (v !== null) sums.set(r.depotId, (sums.get(r.depotId) ?? 0) + v);
      }
      for (const r of till ?? []) {
        const v = u05Shortfall(r.value);
        if (v !== null) sums.set(r.depotId, (sums.get(r.depotId) ?? 0) + v);
      }
      for (const [depotId, shortfallIdr] of sums) perDepot.set(depotId, [...(perDepot.get(depotId) ?? []), { day, shortfallIdr }]);
    }
  }
  // Every day unreadable is a read that failed, not a quiet week.
  if (!anyRead) throw new Error('the money metrics could not be read for any day');
  for (const [depotId, series] of perDepot) found.push(...shortfallRules(series, s, depotId));

  const yesterday = addDays(today, -1);
  const aged = okData(await reader.answer(MONEY_PATH, { metric: 'U-02', from: `${month}-01`, to: yesterday < `${month}-01` ? `${month}-01` : yesterday, split: 'depot' }));
  const agedRows = aged ? depotRows(aged) : null;
  if (!agedRows) unreadable.u02 += 1;
  for (const r of agedRows ?? []) {
    const bucket = u02Bucket8(r.value);
    if (bucket) found.push(...paymentAgeRule({ month, ...bucket }, s, r.depotId));
  }

  const [spend, caps] = await Promise.all([monthSpendByAgent(db, now), db.agentSpendCap.findMany()]);
  for (const cap of caps) {
    found.push(
      ...spendPaceRule(
        { agentId: cap.agentId, month, spentIdr: fromMicro(spend.get(cap.agentId) ?? 0n), capIdr: fromMicro(cap.monthlyCapMicroIdr), dayOfMonth: Number(today.slice(8)), daysInMonth: monthDays(month) },
        s,
      ),
    );
  }

  const created = await store(db, found);
  await logWork(db, { agentId: 'keuangan', kind: 'SCAN', summary: `flags=${created} unreadable_u04=${unreadable.u04} u05=${unreadable.u05} u02=${unreadable.u02}`, outcome: 'DONE' });
  if (created > 0) {
    const agent = await db.agent.findUnique({ where: { id: 'keuangan' } });
    if (agent) await queueAgentNotice(db, { kind: 'FLAG', agentId: agent.id, agentName: agent.name, bossRole: agent.bossRole, key: `flag:${agent.id}:${today}` }, now);
  }
  return { created, unreadable };
}
