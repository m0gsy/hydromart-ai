// AI-AK6a1: the daily series of HYDROMART (bucket=day with split=depot) and what Ringkasan builds from it: the month's
// chart and its "selisih", "Tanpa lonjakan acara", and the 14-day trend per depot. Pure. A day that is not ok is a gap
// (null), never 0; a figure that cannot be made from what was read is null, never a guess.
import { addDays, dayMonth, rupiahKira } from '@/lib/read/format';
import type { Answer } from '@/lib/read/types';

import { dailyTarget, median } from './model';

export type DayRow = { date: string; ok: true; total: number; byDepot: Map<string, number> } | { date: string; ok: false };

/** The days of a bucket=day answer; null when the answer is not ok or is not that shape. */
export function dayRowsOf(a: Answer | null | undefined): DayRow[] | null {
  if (!a || a.status !== 'ok') return null;
  const days = (a.value as { days?: unknown } | null)?.days;
  if (!Array.isArray(days)) return null;
  const out: DayRow[] = [];
  for (const e of days as Record<string, unknown>[]) {
    if (typeof e?.date !== 'string') return null;
    if (typeof e.total === 'number' && Array.isArray(e.byDepot)) {
      const byDepot = new Map<string, number>();
      for (const x of e.byDepot as { depotId?: unknown; value?: unknown }[]) if (typeof x?.depotId === 'string' && typeof x.value === 'number') byDepot.set(x.depotId, x.value);
      out.push({ date: e.date, ok: true, total: e.total, byDepot });
    } else out.push({ date: e.date, ok: false });
  }
  return out;
}

const rowOf = (rows: readonly DayRow[], date: string) => rows.find((r) => r.date === date);
export const totalOn = (rows: readonly DayRow[], date: string): number | null => {
  const r = rowOf(rows, date);
  return r?.ok ? r.total : null;
};

// ---- "Tanpa lonjakan acara" ----

export type NoteLite = { date: string; depotId: string | null; kind: string };
/** The same weekday of this many previous weeks counts for the usual; fewer known days than this and the day is not adjusted. */
export const SPIKE_WEEKS = 4;
export const SPIKE_MIN_WEEKS = 2;

/**
 * The network total of `date` with each depot-day that carries an ACARA note replaced by the median of that depot's same
 * weekday in the 4 weeks before (PDF: 9,43 - 1,54 + 0,51 = 8,40). A note without a depot covers every depot of the day.
 * Only ACARA notes count. Null when no depot-day is covered, or when any covered depot has fewer than 2 known baseline days
 * (then nothing is replaced: a half-adjusted total would be a number nobody can explain).
 */
export function withoutSpike(rows: readonly DayRow[], notes: readonly NoteLite[], date: string): { total: number; replaced: { depotId: string; actual: number; baseline: number }[] } | null {
  const day = rowOf(rows, date);
  if (!day?.ok) return null;
  const acara = notes.filter((n) => n.kind === 'ACARA' && n.date === date);
  if (acara.length === 0) return null;
  const covered = acara.some((n) => n.depotId === null) ? [...day.byDepot.keys()] : [...new Set(acara.flatMap((n) => (n.depotId !== null && day.byDepot.has(n.depotId) ? [n.depotId] : [])))];
  if (covered.length === 0) return null;
  const replaced: { depotId: string; actual: number; baseline: number }[] = [];
  for (const depotId of covered) {
    const past: number[] = [];
    for (let w = 1; w <= SPIKE_WEEKS; w += 1) {
      const r = rowOf(rows, addDays(date, -7 * w));
      const v = r?.ok ? r.byDepot.get(depotId) : undefined;
      if (v !== undefined) past.push(v);
    }
    const baseline = past.length >= SPIKE_MIN_WEEKS ? median(past) : null;
    if (baseline === null) return null;
    replaced.push({ depotId, actual: day.byDepot.get(depotId) as number, baseline });
  }
  return { total: Math.round(day.total - replaced.reduce((s, r) => s + r.actual, 0) + replaced.reduce((s, r) => s + r.baseline, 0)), replaced };
}

// ---- the month's chart ----

export type ChartDay = { date: string; value: number | null; /** Today: so far, drawn dotted and light. */ partial: boolean; /** value - the day's target; null without either. */ gap: number | null };

/** The days from the 1st to `today` of the month, each with its omzet (null for a gap) and its gap to the daily target. */
export function monthChart(rows: readonly DayRow[], today: string, monthlyTarget: number | null): { days: ChartDay[]; target: number | null } {
  const target = monthlyTarget !== null && monthlyTarget > 0 ? dailyTarget(monthlyTarget, today) : null;
  const first = `${today.slice(0, 7)}-01`;
  const days: ChartDay[] = [];
  for (let date = first; date <= today; date = addDays(date, 1)) {
    const value = totalOn(rows, date);
    days.push({ date, value, partial: date === today, gap: value === null || target === null ? null : value - target });
  }
  return { days, target };
}

// ---- 14 days per depot ----

export type TrendDepot = { depotId: string; name: string; /** Percent of the depot's daily target, oldest first, null = gap. */ points: (number | null)[]; /** Yesterday's percent. */ last: number | null };

/**
 * One line per depot over the 14 complete days ending `yesterday`: omzet as a percent of that depot's own daily target
 * (`monthly(date)` = its monthly targets for the month of that day). A depot without a target has only gaps.
 */
export function depotTrend(
  rows: readonly DayRow[],
  yesterday: string,
  depots: readonly { depotId: string; name: string }[],
  monthly: (date: string) => ReadonlyMap<string, number | null>,
): TrendDepot[] {
  const dates = Array.from({ length: 14 }, (_, i) => addDays(yesterday, i - 13));
  return depots.map(({ depotId, name }) => {
    const points = dates.map((date) => {
      const r = rowOf(rows, date);
      const m = monthly(date).get(depotId);
      const v = r?.ok ? r.byDepot.get(depotId) : undefined;
      return v === undefined || typeof m !== 'number' || m <= 0 ? null : (v / dailyTarget(m, date)) * 100;
    });
    return { depotId, name, points, last: points.at(-1) ?? null };
  });
}

// ---- what one page load reads ----

/**
 * The days one bucket=day call covers: from the 1st of this month (the chart) or 28 days before yesterday (the fourth
 * same weekday behind yesterday, for "Tanpa lonjakan acara"), whichever is earlier, up to today. Never more than 62 days.
 */
export function readWindow(today: string): { today: string; first: string; from: string } {
  const first = `${today.slice(0, 7)}-01`;
  const back = addDays(addDays(today, -1), -SPIKE_WEEKS * 7);
  return { today, first, from: back < first ? back : first };
}

/**
 * The phone's sentence under the chart (PDF page 8): the target line, the running day with the depots that have not come in,
 * and the lowest and highest day (over the days that are ok and complete only).
 */
export function chartSummary(days: readonly ChartDay[], target: number | null, open: readonly string[] | null): string {
  const last = days.at(-1);
  const done = days.filter((d): d is ChartDay & { value: number } => d.value !== null && !d.partial);
  const parts: string[] = [];
  if (target !== null) parts.push(`Garis putus-putus hitam: target ${rupiahKira(target)} per hari.`);
  if (last?.partial && last.value !== null) {
    const who = open === null || open.length === 0 ? '' : ` ${open.length <= 3 ? open.join(', ') : `${open.length} depot`} belum masuk`;
    parts.push(`Titik terakhir (${dayMonth(last.date)}) belum lengkap${who ? `:${who}` : ''}.`);
  }
  if (done.length > 0) {
    const low = done.reduce((a, b) => (b.value < a.value ? b : a));
    const high = done.reduce((a, b) => (b.value > a.value ? b : a));
    parts.push(`Terendah ${dayMonth(low.date)} (${rupiahKira(low.value)}), tertinggi ${dayMonth(high.date)} (${rupiahKira(high.value)}).`);
  }
  return parts.join(' ');
}
