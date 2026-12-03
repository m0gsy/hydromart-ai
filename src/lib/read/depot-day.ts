// AI-AK6a1: D-01, the depot-day status of HYDROMART (HD-AK1b), and the rules built on it. Shared by Ringkasan and the
// Depot page (AI-AK6a2 reuses `zeroOrderDepots`: the one place that says when "0 transaksi" is a warning).
import { wibClock } from './format';
import type { Answer } from './types';

export type DepotDay = {
  depotId: string;
  code: string | null;
  /** A daily close exists for that business day and was not reopened. */
  dailyClosed: boolean;
  firstOrderAt: number | null;
  lastOrderAt: number | null;
  /** "HH:MM" WIB: the median first-order time of the 28 days before; null with fewer than 7 such days. */
  usualFirstOrderTime: string | null;
};

const at = (v: unknown): number | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : null);
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The depots of a D-01 answer that is ok; null for any other answer or a bad shape. */
export function depotDaysOf(a: Answer | null | undefined): DepotDay[] | null {
  if (!a || a.status !== 'ok') return null;
  const list = (a.value as { byDepot?: unknown } | null)?.byDepot;
  if (!Array.isArray(list)) return null;
  const out: DepotDay[] = [];
  for (const e of list as Record<string, unknown>[]) {
    if (typeof e?.depotId !== 'string' || typeof e.dailyClosed !== 'boolean') return null;
    out.push({
      depotId: e.depotId,
      code: typeof e.code === 'string' ? e.code : null,
      dailyClosed: e.dailyClosed,
      firstOrderAt: at(e.firstOrderAt),
      lastOrderAt: at(e.lastOrderAt),
      usualFirstOrderTime: typeof e.usualFirstOrderTime === 'string' && CLOCK.test(e.usualFirstOrderTime) ? e.usualFirstOrderTime : null,
    });
  }
  return out;
}

/** "N dari M depot lengkap": a depot is complete for a day when its daily close stands. */
export function completeness(days: readonly DepotDay[]): { done: number; of: number; open: string[] } {
  return { done: days.filter((d) => d.dailyClosed).length, of: days.length, open: days.filter((d) => !d.dailyClosed).map((d) => d.depotId) };
}

/** "07.10" from "07:10". */
export const usualText = (usual: string): string => usual.replace(':', '.');

/**
 * Depots with 0 orders today although it is 60 minutes or more past their usual first-order time. A depot without a usual
 * time (fewer than 7 days of history) is never listed: there is nothing to be late against. `today` must be D-01 of today.
 */
export function zeroOrderDepots(today: readonly DepotDay[], now: number): DepotDay[] {
  // The WIB clock as whole minutes (09.30 WIB -> 570): no float compare, so exactly usual + 60 minutes at :00 counts.
  const [nh, nm] = wibClock(now).slice(0, 5).split('.').map(Number) as [number, number];
  const minutes = nh * 60 + nm;
  return today.filter((d) => {
    if (d.usualFirstOrderTime === null || d.firstOrderAt !== null) return false;
    const [h, m] = d.usualFirstOrderTime.split(':').map(Number) as [number, number];
    return minutes >= h * 60 + m + 60;
  });
}

/** The latest order of the network today, if any depot had one. */
export const lastOrderOf = (today: readonly DepotDay[]): number | null => {
  const all = today.flatMap((d) => (d.lastOrderAt === null ? [] : [d.lastOrderAt]));
  return all.length === 0 ? null : Math.max(...all);
};
