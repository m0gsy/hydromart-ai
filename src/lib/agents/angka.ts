// AK-9a: the approval figures of the Tim AI screens, pure so every rule is tested without a database. A decision is one item
// of an agent that a person decided: approved, rejected, or asked to be revised. Days are WIB dates and only complete days
// count (today is not over yet), so a figure never moves under the reader's eyes.
import { addDays, wibDate } from '@/lib/read/format';
import { mondayOf } from '@/lib/crm/queries';

/** The only day a daily snapshot is for: yesterday (WIB), the day that just ended. */
export const snapshotDay = (now: Date | number): string => addDays(wibDate(now), -1);

export type Result = 'approved' | 'rejected' | 'revisi';
export type Decision = { agentId: string; at: Date; result: Result };
export type Counts = { approved: number; rejected: number; revisi: number };

/** The design's target, and the two lines under it. */
export const TARGET = 85;
export const OFTEN_REJECTED = 70;
/** Fewer decisions than this say "Data belum cukup". */
export const MIN_DECISIONS = 5;
/** Weeks the trend looks at, and how many must have data before it says anything. */
export const TREND_WEEKS = 6;
export const WINDOW_DAYS = 30;

export const decided = (c: Counts): number => c.approved + c.rejected + c.revisi;
export const countOf = (rows: readonly Decision[]): Counts => ({
  approved: rows.filter((d) => d.result === 'approved').length,
  rejected: rows.filter((d) => d.result === 'rejected').length,
  revisi: rows.filter((d) => d.result === 'revisi').length,
});

/** approved / (approved + rejected + revisi) as a whole percent; null under MIN_DECISIONS ("Data belum cukup"). */
export function rateOf(c: Counts): number | null {
  const n = decided(c);
  return n < MIN_DECISIONS ? null : Math.round((c.approved / n) * 100);
}

export type Window = { from: string; to: string };
/** The 30 complete days before today, and the 30 before those: `to` is the last day, inclusive (19 Okt s.d. 17 Nov on 18 Nov). */
export function windows(now: Date | number): { current: Window; before: Window } {
  const today = wibDate(now);
  return { current: { from: addDays(today, -WINDOW_DAYS), to: addDays(today, -1) }, before: { from: addDays(today, -2 * WINDOW_DAYS), to: addDays(today, -WINDOW_DAYS - 1) } };
}
const within = (rows: readonly Decision[], w: Window): Decision[] => rows.filter((d) => wibDate(d.at) >= w.from && wibDate(d.at) <= w.to);

export type AgentApproval = { counts: Counts; percent: number | null; before: number | null };
/** One agent's (or, with `agentId` omitted, the whole team's) figure for the last 30 days and the 30 before. */
export function approvalOf(rows: readonly Decision[], now: Date | number, agentId?: string): AgentApproval {
  const mine = agentId ? rows.filter((d) => d.agentId === agentId) : rows;
  const w = windows(now);
  const counts = countOf(within(mine, w.current));
  return { counts, percent: rateOf(counts), before: rateOf(countOf(within(mine, w.before))) };
}

/** "Naik 5 poin dari 30 hari sebelumnya"; null when either side lacks data. */
export function movement(now: number | null, before: number | null): string | null {
  if (now === null || before === null) return null;
  const d = now - before;
  return d === 0 ? 'Sama dengan 30 hari sebelumnya' : `${d > 0 ? 'Naik' : 'Turun'} ${Math.abs(d)} poin dari 30 hari sebelumnya`;
}

export type Week = { monday: string; percent: number; of: number };
export type Trend = { weeks: Week[]; enough: boolean; verdict: 'naik' | 'turun' | 'datar' | null };

/**
 * The weekly approval rate (Monday weeks) over the last TREND_WEEKS weeks, the current one up to yesterday. A week with any
 * decision is "with data"; fewer than TREND_WEEKS of them is "Data belum cukup" and the weeks that exist are still given.
 */
export function trendOf(rows: readonly Decision[], now: Date | number, agentId: string): Trend {
  const today = wibDate(now);
  const first = addDays(mondayOf(today), -7 * (TREND_WEEKS - 1));
  const last = addDays(today, -1);
  const byWeek = new Map<string, Decision[]>();
  for (const d of rows) {
    const day = wibDate(d.at);
    if (d.agentId !== agentId || day < first || day > last) continue;
    const m = mondayOf(day);
    byWeek.set(m, [...(byWeek.get(m) ?? []), d]);
  }
  const weeks = [...byWeek]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([monday, list]): Week => ({ monday, percent: Math.round((countOf(list).approved / list.length) * 100), of: list.length }));
  const enough = weeks.length >= TREND_WEEKS;
  const diff = enough ? (weeks[weeks.length - 1]?.percent ?? 0) - (weeks[0]?.percent ?? 0) : 0;
  return { weeks, enough, verdict: !enough ? null : diff >= 3 ? 'naik' : diff <= -3 ? 'turun' : 'datar' };
}

/** Spent as a share of the cap at which "Hampir habis" shows, and at which an agent needs a check. */
export const NEAR_CAP = 85;
export const CHECK_CAP = 90;

/** "Hampir habis": spent is at least NEAR_CAP percent of the cap. */
export const isNearCap = (spentPercent: number | null): boolean => spentPercent !== null && spentPercent >= NEAR_CAP;
/** "Sering ditolak": a rate under OFTEN_REJECTED. A rate that is not there (too few decisions) is never "sering ditolak". */
export const isOftenRejected = (approval: number | null): boolean => approval !== null && approval < OFTEN_REJECTED;
