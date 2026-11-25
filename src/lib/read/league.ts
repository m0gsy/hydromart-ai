// "% dari biasanya": a depot (and the network) is compared with its own usual = the average of the
// same weekday over the previous four weeks, and the league is ranked by that. A depot that has a
// target for the month (T-01, owner decision 23) is ranked on its pace against the target instead. The web only averages and divides what the API answered; it invents nothing.
import { addDays, wibDate, wibDayFraction } from './format';
import type { Answer } from './types';

/** The same weekday, one to four weeks back. */
export const WEEKS_BACK = 4;
/** Fewer comparison days than this is not a "usual": the depot is not ranked. */
export const MIN_DAYS = 2;

export const comparisonDays = (day: string): string[] =>
  Array.from({ length: WEEKS_BACK }, (_, i) => addDays(day, -7 * (i + 1)));

/** A split=depot answer: the network total and one value per depot. */
export type Split = { total: number; byDepot: Map<string, number> };

/** The split of an answer that is ok; null for belum_ada, ditahan, a missing answer or a bad shape. */
export function splitOf(a: Answer | null | undefined): Split | null {
  if (!a || a.status !== 'ok') return null;
  const v = a.value as { total?: unknown; byDepot?: unknown } | null;
  if (!v || typeof v.total !== 'number' || !Array.isArray(v.byDepot)) return null;
  const byDepot = new Map<string, number>();
  for (const e of v.byDepot as { depotId?: unknown; value?: unknown }[]) {
    if (typeof e?.depotId === 'string' && typeof e.value === 'number') byDepot.set(e.depotId, e.value);
  }
  return { total: v.total, byDepot };
}

/** Month-to-date percent of target by depot, from a T-01 split=depot answer; only depots that have a target. */
export type Targets = Map<string, number>;

export function targetsOf(a: Answer | null | undefined): Targets | null {
  if (!a || a.status !== 'ok') return null;
  const rows = (a.value as { byDepot?: unknown } | null)?.byDepot;
  if (!Array.isArray(rows)) return null;
  const out: Targets = new Map();
  for (const e of rows as { depotId?: unknown; pct?: unknown }[]) {
    if (typeof e?.depotId === 'string' && typeof e.pct === 'number') out.set(e.depotId, e.pct);
  }
  return out;
}

/** Full days of a running month that must be behind us before its target counts: earlier, one day's noise is multiplied ~30x. */
export const MIN_TARGET_DAYS = 3;

/**
 * How much of `day`'s month has gone by at `now` (0..1), the same stretch the T-01 actual covers: a closed month is 1,
 * a running one is the elapsed time through now in WIB (today counts for its part). 100% of target by then = on track.
 * Null while the running month is younger than MIN_TARGET_DAYS full days: the target is not used yet.
 */
export function monthShare(day: string, now: number): number | null {
  const today = wibDate(now);
  if (day.slice(0, 7) < today.slice(0, 7)) return 1;
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  if (d - 1 < MIN_TARGET_DAYS) return null;
  return (d - 1 + wibDayFraction(now)) / new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Whether a T-01 answer for `day` describes a month that is still running at `now`. */
export const isRunningMonth = (day: string, now: number): boolean => day.slice(0, 7) >= wibDate(now).slice(0, 7);

/** The average of the days that have a value; null with fewer than MIN_DAYS of them. */
export function usual(values: (number | null | undefined)[]): { avg: number; days: number } | null {
  const have = values.filter((v): v is number => typeof v === 'number');
  if (have.length < MIN_DAYS) return null;
  return { avg: have.reduce((s, v) => s + v, 0) / have.length, days: have.length };
}

/** Whole-number percent of usual; null when usual is 0 (nothing to compare with, not 0%). */
export const percentOfUsual = (value: number, avg: number): number | null => (avg > 0 ? (value / avg) * 100 : null);

export type LeagueRow = {
  depotId: string;
  name: string;
  value: number | null;
  avg: number | null;
  /** Days of the four that had a value. */
  days: number;
  pct: number | null;
  /** 'target': pct is the pace against the month's target (100 = on track); 'usual': percent of usual. */
  basis: 'target' | 'usual';
  /** With basis 'target': the month's raw percent of target so far. */
  targetPct: number | null;
  /** Why it is not ranked. */
  why: string | null;
  /** Competition rank on the percent as shown: 1, 2, 2, 4. */
  rank: number | null;
};

/** The depots, from the scope answer and from whoever the split named, each once. */
export function leagueRows(
  depots: { depotId: string; name: string }[],
  yesterday: Split,
  past: (Split | null)[],
  targets: Targets | null = null,
  /** monthShare(): without a usable share every depot stays on "% dari biasanya". */
  share: number | null = null,
): LeagueRow[] {
  const names = new Map(depots.map((d) => [d.depotId, d.name]));
  const ids = [...new Set([...names.keys(), ...yesterday.byDepot.keys()])];
  const rows = ids.map((depotId): LeagueRow => {
    const name = names.get(depotId) ?? `Depot ${depotId.slice(0, 8)}`;
    const value = yesterday.byDepot.get(depotId) ?? null;
    const u = usual(past.map((s) => s?.byDepot.get(depotId)));
    const seen = past.filter((s) => s?.byDepot.has(depotId)).length;
    const base = { depotId, name, value, avg: u?.avg ?? null, days: seen, pct: null, basis: 'usual' as const, targetPct: null, rank: null };
    if (value === null) return { ...base, why: 'tidak ada data kemarin' };
    const targetPct = targets?.get(depotId);
    if (targetPct !== undefined && share !== null && Number.isFinite(share) && share > 0) {
      return { ...base, pct: targetPct / share, basis: 'target', targetPct, why: null };
    }
    if (!u) return { ...base, why: `belum ada pembanding (${base.days} dari ${WEEKS_BACK} hari sejenis terbaca)` };
    const pct = percentOfUsual(value, u.avg);
    if (pct === null) return { ...base, why: 'biasanya nol, tidak ada yang dibandingkan' };
    return { ...base, pct, why: null };
  });
  return ranked(rows);
}

/** Ranked rows first (best first, ties by name), then the ones that are not, by name. */
function ranked(rows: LeagueRow[]): LeagueRow[] {
  const by = (a: LeagueRow, b: LeagueRow) => a.name.localeCompare(b.name, 'id');
  const inLeague = rows.filter((r) => r.pct !== null).sort((a, b) => Math.round(b.pct!) - Math.round(a.pct!) || by(a, b));
  inLeague.forEach((r, i) => {
    const before = inLeague[i - 1];
    r.rank = before && Math.round(before.pct!) === Math.round(r.pct!) ? before.rank : i + 1;
  });
  return [...inLeague, ...rows.filter((r) => r.pct === null).sort(by)];
}

/** Three best and three worst, never the same depot twice (worst first). */
export function topBottom(rows: LeagueRow[]): { top: LeagueRow[]; bottom: LeagueRow[] } {
  const inLeague = rows.filter((r) => r.pct !== null);
  return { top: inLeague.slice(0, 3), bottom: inLeague.slice(Math.max(3, inLeague.length - 3)).reverse() };
}

/** The whole network against its own usual (the totals of the same days). */
export function networkUsual(yesterday: Split, past: (Split | null)[]) {
  const u = usual(past.map((s) => s?.total));
  return { value: yesterday.total, avg: u?.avg ?? null, days: u?.days ?? 0, pct: u ? percentOfUsual(yesterday.total, u.avg) : null };
}
