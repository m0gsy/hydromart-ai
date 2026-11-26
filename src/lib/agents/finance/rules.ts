// AI-31: the rules of the Keuangan agent, in code and deterministic, with fixtures in rules.test.ts.
// The agent only reads: a rule turns figures into a candidate flag (ids and rupiah, nothing else),
// and a person decides. The thresholds are a row of finance_settings that aiTeamManage edits.
import type { FinanceRule } from '@/generated/prisma/client';

export type Settings = {
  /** How many closed days back the cash rules look. */
  windowDays: number;
  /** Shortfall on at least this many of them is "repeated". */
  repeatDays: number;
  /** One day's shortfall above this is a flag on its own. */
  singleShortfallIdr: number;
  /** Payments still waiting 8 days or more, above this rupiah, are a flag. */
  bucket8LimitIdr: number;
  /** An agent spending more than this percent of its pace (cap x share of the month gone) is ahead. */
  paceFactorPercent: number;
};

export const DEFAULT_SETTINGS: Settings = { windowDays: 14, repeatDays: 3, singleShortfallIdr: 50_000, bucket8LimitIdr: 1_000_000, paceFactorPercent: 125 };

export type Candidate = {
  rule: FinanceRule;
  depotId: string | null;
  agentId: string | null;
  /** The days it is about (`a..b`, or one day), or the month. Stable while the evidence is the same. */
  period: string;
  severity: 'HIGH' | 'MEDIUM';
  detail: Record<string, number | string>;
};

/** The ISO week (`2026-W48`) a `YYYY-MM-DD` day is in. */
export function isoWeek(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - dow + 3); // the Thursday of its week
  const year = d.getUTCFullYear();
  const jan4 = Date.UTC(year, 0, 4);
  const week = 1 + Math.round(((d.getTime() - jan4) / 86_400_000 - 3 + ((new Date(jan4).getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** One closed day's cash shortfall (U-04 plus U-05), in whole rupiah; 0 when nothing was short. */
export type DayShortfall = { day: string; shortfallIdr: number };

/**
 * "Selisih berulang per depot": shortfall on >= repeatDays of the last windowDays closed days, or
 * one day's shortfall above singleShortfallIdr. A repeated shortfall is keyed by the ISO week the window
 * ends in, so a continuing streak is one flag a week (a dismissed one does not come back tomorrow);
 * a single large day is keyed by its own day.
 */
export function shortfallRules(days: readonly DayShortfall[], s: Settings, depotId: string | null): Candidate[] {
  const window = [...days].sort((a, b) => a.day.localeCompare(b.day)).slice(-s.windowDays);
  const short = window.filter((d) => d.shortfallIdr > 0);
  const out: Candidate[] = [];
  if (short.length >= s.repeatDays) {
    out.push({
      rule: 'REPEATED_SHORTFALL',
      depotId,
      agentId: null,
      period: isoWeek(window.at(-1)!.day),
      severity: 'MEDIUM',
      detail: { days: short.length, totalIdr: short.reduce((n, d) => n + d.shortfallIdr, 0), windowDays: s.windowDays },
    });
  }
  for (const d of short.filter((x) => x.shortfallIdr > s.singleShortfallIdr)) {
    out.push({ rule: 'LARGE_SHORTFALL', depotId, agentId: null, period: d.day, severity: 'HIGH', detail: { day: d.day, shortfallIdr: d.shortfallIdr, limitIdr: s.singleShortfallIdr } });
  }
  return out;
}

/** U-02: payments still MENUNGGU for 8 days or more above the limit. One flag a month. */
export function paymentAgeRule(x: { month: string; totalIdr: number; count: number }, s: Settings, depotId: string | null): Candidate[] {
  return x.totalIdr > s.bucket8LimitIdr
    ? [{ rule: 'PAYMENT_AGE_8_PLUS', depotId, agentId: null, period: x.month, severity: 'MEDIUM', detail: { totalIdr: x.totalIdr, count: x.count, limitIdr: s.bucket8LimitIdr } }]
    : [];
}

/** An agent whose spend this month is ahead of its pace (cap x the share of the month gone). Not before 10% of the cap is used. */
export function spendPaceRule(x: { agentId: string; month: string; spentIdr: number; capIdr: number; dayOfMonth: number; daysInMonth: number }, s: Settings): Candidate[] {
  if (x.capIdr <= 0 || x.spentIdr < x.capIdr / 10) return [];
  const paceIdr = (x.capIdr * x.dayOfMonth) / x.daysInMonth;
  return x.spentIdr * 100 > paceIdr * s.paceFactorPercent
    ? [
        {
          rule: 'AGENT_SPEND_PACE',
          depotId: null,
          agentId: x.agentId,
          period: x.month,
          severity: x.spentIdr >= x.capIdr ? 'HIGH' : 'MEDIUM',
          detail: { spentIdr: Math.round(x.spentIdr), capIdr: x.capIdr, paceIdr: Math.round(paceIdr) },
        },
      ]
    : [];
}
