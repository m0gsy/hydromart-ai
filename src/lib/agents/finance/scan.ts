// AI-31: the daily scan of the Keuangan agent. It READS the AI read API (money group: U-04, U-05,
// U-02) with the token it is given and its own spend ledger, applies the rules of rules.ts, and
// writes only finance_flags (ids and figures) and one notice per day when something new was raised.
// It has no tool that moves money. Without a token only the spend rule runs.
//
// The read API answers U-04, U-05 and U-02 for the whole scope of the token and has no per-depot
// split for them yet, so a flag is about the scope (depotId null) unless the scope is one depot.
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

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** U-04's shortfall (whole rupiah) of an answer, or null when it cannot be read. */
export function u04Shortfall(a: Answer): number | null {
  return a.status === 'ok' && isObject(a.value) ? num(a.value.shortfallIdr) : null;
}

/** U-05's till shortfall: null when the answer or its shiftVariance cannot be read (never taken as 0). */
export function u05Shortfall(a: Answer): number | null {
  if (a.status !== 'ok' || !isObject(a.value) || !isObject(a.value.shiftVariance)) return null;
  return num(a.value.shiftVariance.shortfallIdr);
}

/** U-02's bucket 8+ (total rupiah and count), whichever of the two shapes the answer takes. */
export function u02Bucket8(a: Answer): { totalIdr: number; count: number } | null {
  if (a.status !== 'ok' || !isObject(a.value) || !isObject(a.value.byAge)) return null;
  const b = a.value.byAge['8+'];
  if (num(b) !== null) return { totalIdr: b as number, count: 0 };
  return isObject(b) && num(b.totalIdr) !== null ? { totalIdr: b.totalIdr as number, count: num(b.count) ?? 0 } : null;
}

export type ScanResult = { created: number; unreadableDays: number; readSkipped: boolean };

const monthDays = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/** Stores the candidates that are new: the same rule, scope and period is never raised twice, whatever its status. */
async function store(db: PrismaClient, found: Candidate[]): Promise<number> {
  let created = 0;
  for (const c of found) {
    const have = await db.financeFlag.count({ where: { rule: c.rule, depotId: c.depotId, agentId: c.agentId, period: c.period } });
    if (have > 0) continue;
    await db.financeFlag.create({ data: { rule: c.rule, depotId: c.depotId, agentId: c.agentId, period: c.period, severity: c.severity, detail: c.detail } });
    created += 1;
  }
  return created;
}

export async function scanFinance(db: PrismaClient, reader: Pick<Reader, 'answer'> | null, now: Date = new Date()): Promise<ScanResult> {
  const settingsRow = await db.financeSettings.findUnique({ where: { id: 1 } });
  const s: Settings = settingsRow ?? DEFAULT_SETTINGS;
  const today = wibDate(now);
  const month = today.slice(0, 7);
  const found: Candidate[] = [];
  let unreadableDays = 0;

  if (reader) {
    const days = Array.from({ length: s.windowDays }, (_, i) => addDays(today, -(s.windowDays - i)));
    const shortfalls: DayShortfall[] = [];
    let depotId: string | null = null;
    for (let i = 0; i < days.length; i += CHUNK) {
      const chunk = days.slice(i, i + CHUNK);
      const answers = await Promise.all(
        chunk.map(async (day) => {
          const [a, b] = await Promise.all(['U-04', 'U-05'].map((metric) => reader.answer(MONEY_PATH, { metric, period: 'day', date: day })));
          return { day, a: a?.kind === 'ok' || a?.kind === 'cached' ? a.data : null, b: b?.kind === 'ok' || b?.kind === 'cached' ? b.data : null };
        }),
      );
      for (const { day, a, b } of answers) {
        const cod = a ? u04Shortfall(a) : null;
        const till = b ? u05Shortfall(b) : null;
        if (cod === null && till === null) {
          unreadableDays += 1;
          continue;
        }
        shortfalls.push({ day, shortfallIdr: (cod ?? 0) + (till ?? 0) });
        const ids = a?.scope.depotIds ?? b?.scope.depotIds ?? [];
        if (ids.length === 1) depotId = ids[0]!;
      }
    }
    // Every day unreadable is a read that failed, not a quiet week.
    if (shortfalls.length === 0) throw new Error('the money metrics could not be read for any day');
    found.push(...shortfallRules(shortfalls, s, depotId));

    const aged = await reader.answer(MONEY_PATH, { metric: 'U-02', from: `${month}-01`, to: addDays(today, -1) < `${month}-01` ? `${month}-01` : addDays(today, -1) });
    const bucket = aged.kind === 'ok' || aged.kind === 'cached' ? u02Bucket8(aged.data) : null;
    if (bucket) found.push(...paymentAgeRule({ month, ...bucket }, s, depotId));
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
  await logWork(db, { agentId: 'keuangan', kind: 'SCAN', summary: `flags=${created} unreadable_days=${unreadableDays}`, outcome: 'DONE' });
  if (created > 0) {
    const agent = await db.agent.findUnique({ where: { id: 'keuangan' } });
    if (agent) await queueAgentNotice(db, { kind: 'FLAG', agentId: agent.id, agentName: agent.name, bossRole: agent.bossRole, key: `flag:${agent.id}:${today}` }, now);
  }
  return { created, unreadableDays, readSkipped: reader === null };
}
