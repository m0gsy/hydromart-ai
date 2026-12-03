// HD-AK1b D-01, the depot-day status, and the one rule Ringkasan and the depot page share for "0 transaksi".
// Pure parsing and wording; the read itself is readDayStatus (memoised per page load like the reads in lib/ringkasan/reads.ts).
import { dayMonth, wibClock, wibDate } from './format';
import { PATHS, type Run } from './load';
import type { View } from './status';
import type { Answer } from './types';

export type DepotDay = {
  depotId: string;
  dailyClosed: boolean;
  /** UTC ms of the first / last order of that WIB day; null when the depot had none (yet). */
  firstOrderAt: number | null;
  lastOrderAt: number | null;
  /** "HH:MM" WIB, the depot's usual first order; null when fewer than 7 days of history. */
  usualFirstOrderTime: string | null;
};

/** The warning waits this long past the usual first order before it speaks. */
export const ZERO_AFTER_USUAL_MIN = 60;

const at = (v: unknown): number | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : null);

/** A D-01 answer by depot; null for any answer that is not ok or whose shape is not read. */
export function dayStatusOf(a: Answer | null | undefined): Map<string, DepotDay> | null {
  if (!a || a.status !== 'ok') return null;
  const rows = (a.value as { byDepot?: unknown } | null)?.byDepot;
  if (!Array.isArray(rows)) return null;
  const out = new Map<string, DepotDay>();
  for (const r of rows as Record<string, unknown>[]) {
    if (typeof r?.depotId !== 'string' || typeof r.dailyClosed !== 'boolean') return null;
    const usual = typeof r.usualFirstOrderTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.usualFirstOrderTime) ? r.usualFirstOrderTime : null;
    out.set(r.depotId, { depotId: r.depotId, dailyClosed: r.dailyClosed, firstOrderAt: at(r.firstOrderAt), lastOrderAt: at(r.lastOrderAt), usualFirstOrderTime: usual });
  }
  return out;
}

/**
 * "0 transaksi": the depot has no order today and now is at least 60 minutes past its usual first order.
 * `d` must be today's D-01 entry. Without a usual time there is nothing to compare with, so no warning.
 */
export function zeroTransactions(d: DepotDay, now: number): boolean {
  if (d.firstOrderAt !== null || d.usualFirstOrderTime === null) return false;
  const usual = Date.parse(`${wibDate(now)}T${d.usualFirstOrderTime}:00+07:00`);
  return Number.isFinite(usual) && now >= usual + ZERO_AFTER_USUAL_MIN * 60_000;
}

/** "Pesanan terakhir masuk 16.30 WIB"; null while the depot had no order today. */
export const lastOrderLine = (d: DepotDay): string | null => (d.lastOrderAt === null ? null : `Pesanan terakhir masuk ${wibClock(d.lastOrderAt)}`);

/** "Biasanya transaksi pertama sekitar 07.10"; null without a usual time. */
export const usualLine = (d: DepotDay): string | null => (d.usualFirstOrderTime === null ? null : `Biasanya transaksi pertama sekitar ${d.usualFirstOrderTime.replace(':', '.')}`);

/** "Belum tutup hari 17 Nov" for a day that is over and not closed. */
export const unclosedLine = (d: DepotDay, day: string): string | null => (d.dailyClosed ? null : `Belum tutup hari ${dayMonth(day)}`);

export type DayStatus = { view: View<Answer>; byDepot: Map<string, DepotDay> | null };

/** D-01 for one day, every depot of the scope. */
export function readDayStatus(run: Run, day: string): Promise<DayStatus> {
  return run.memo(`day status ${day}`, async () => {
    const view = run.view(await run.answer('status hari depot (D-01)', PATHS.P, { metric: 'D-01', period: 'day', date: day }), 'status hari depot', 'money');
    // Only a fresh answer feeds the rules: a remembered one (the API was down) may be hours old, and "0 transaksi" or
    // "belum tutup" from it would be a guess.
    const fresh = !view.remembered && (view.status.state === 'normal' || view.status.state === 'partial');
    return { view, byDepot: fresh ? dayStatusOf(view.data) : null };
  });
}
