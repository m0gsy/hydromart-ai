// AK-4d: the two figures of "Hasil kerja tim kemarin" that need their own read: the leads of yesterday that carry a score
// (CRM, through the person's legal entities) and what the agent team cost yesterday against this month's daily average.
import type { PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';

import { fromMicro } from './rules';
import { teamSpendByDay } from './spend';

const wibStart = (day: string) => new Date(`${day}T00:00:00+07:00`);

export type Scored = { day: string; n: number; lastWeek: { day: string; n: number } };

/** Leads that came in on yesterday (WIB) and have a score, against the same weekday a week earlier. */
export async function scoredLeads(db: PrismaClient, ids: readonly string[], now: Date): Promise<Scored> {
  const day = addDays(wibDate(now), -1);
  const before = addDays(day, -7);
  const [n, lastWeek] = await withLegalEntities(db, ids, (tx) =>
    Promise.all([day, before].map((d) => tx.prospect.count({ where: { scoreValue: { not: null }, createdAt: { gte: wibStart(d), lt: wibStart(addDays(d, 1)) } } }))),
  );
  return { day, n: n as number, lastWeek: { day: before, n: lastWeek as number } };
}

export type DayCost = { day: string; yesterdayIdr: number; /** This month's days before today, averaged; null on the 1st. */ monthAvgIdr: number | null };

export async function teamCostYesterday(db: Pick<PrismaClient, '$queryRaw'>, now: Date): Promise<DayCost> {
  const today = wibDate(now);
  const day = addDays(today, -1);
  const monthStart = `${today.slice(0, 7)}-01`;
  const from = wibStart(day < monthStart ? day : monthStart);
  const perDay = await teamSpendByDay(db, from, wibStart(today));
  const gone = Number(today.slice(8, 10)) - 1;
  const sum = [...perDay].filter(([d]) => d >= monthStart).reduce((s, [, v]) => s + v, 0n);
  return { day, yesterdayIdr: fromMicro(perDay.get(day) ?? 0n), monthAvgIdr: gone > 0 ? Math.round(fromMicro(sum) / gone) : null };
}
