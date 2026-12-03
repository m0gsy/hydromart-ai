// bucket=day answers (P-01, U-04, U-05 with split=depot): one entry per day, a day that is not ok is a gap, never 0.
import { PATHS, type Run } from './load';
import type { View } from './status';
import type { Answer } from './types';

export type SeriesDay = { date: string; byDepot: Map<string, unknown> } | { date: string; gap: string };

/** The days of a bucketed split answer; null when the answer is not ok or its shape is not read. */
export function seriesDays(a: Answer | null | undefined): SeriesDay[] | null {
  if (!a || a.status !== 'ok') return null;
  const days = (a.value as { days?: unknown } | null)?.days;
  if (!Array.isArray(days)) return null;
  const out: SeriesDay[] = [];
  for (const d of days as Record<string, unknown>[]) {
    if (typeof d?.date !== 'string') return null;
    if (Array.isArray(d.byDepot)) {
      out.push({
        date: d.date,
        byDepot: new Map((d.byDepot as { depotId?: unknown; value?: unknown }[]).flatMap((e) => (typeof e?.depotId === 'string' ? [[e.depotId, e.value] as [string, unknown]] : []))),
      });
    } else out.push({ date: d.date, gap: typeof d.reason === 'string' ? d.reason : 'tidak ada jawaban' });
  }
  return out;
}

/** One depot's value on each of `dates`, in order; null where the day is a gap, absent, or has no row for the depot. */
export function depotValues(days: readonly SeriesDay[], dates: readonly string[], id: string): unknown[] {
  const by = new Map(days.map((d) => [d.date, d]));
  return dates.map((date) => {
    const d = by.get(date);
    return d && 'byDepot' in d ? (d.byDepot.get(id) ?? null) : null;
  });
}

const NAME = { 'P-01': 'omzet', 'U-04': 'kas COD', 'U-05': 'kas kasir' } as const;

export type SeriesRead = { view: View<Answer>; days: SeriesDay[] | null };

/** A metric per day over from..to (at most 62 days), split by depot. */
export function readSeries(run: Run, metric: keyof typeof NAME, from: string, to: string): Promise<SeriesRead> {
  return run.memo(`series ${metric} ${from} ${to}`, async () => {
    const view = run.view(await run.answer(`${NAME[metric]} per hari (${metric})`, PATHS.P, { metric, from, to, bucket: 'day', split: 'depot' }), `${NAME[metric]} per hari`, 'money');
    return { view, days: seriesDays(view.data) };
  });
}
