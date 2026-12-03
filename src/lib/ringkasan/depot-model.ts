// AI-AK6a2: view models of the depot page that the first depot page (AK-4a) did not have: type and head in the
// header, the 14-day percent of target, and the 30-day cash difference. Pure: raw bucket values in, numbers out.
import { usualText, type DepotDay } from '@/lib/read/depot-day';
import { count, dayMonth, rupiahJt, wibClock, wibDate } from '@/lib/read/format';

import { cashOf, dailyTarget, type Cash } from './model';

/** The depot types depot-service holds; any other value (or none) is no chip. */
export const ownershipLabel = (t: string | null | undefined): string | null => (t === 'WARALABA' ? 'Waralaba' : t === 'HKP' ? 'Milik HKP' : null);

export const headLine = (name: string | null | undefined): string => (name ? `Kepala depot: ${name}` : 'Kepala depot belum tercatat');

/** "D09. Waralaba. Kepala depot: Budi Santoso." Each part is left out when unknown, the head always says something. */
export const depotLine = (code: string | null, type: string | null | undefined, head: string | null | undefined): string =>
  [code, ownershipLabel(type), headLine(head)]
    .filter((p): p is string => p !== null && p !== '')
    .map((p) => `${p}.`)
    .join(' ');

export type Trend = {
  /** Percent of that day's target; null for a gap (no answer, or no target that month). */
  points: (number | null)[];
  /** Days whose omzet could not be read. */
  gaps: number;
  /** The last day's daily target in rupiah; null when it has none. */
  target: number | null;
};

/** Omzet per day against the daily target (the month's target over its days), for the "Omzet 14 hari" chart. */
export function omzetTrend(dates: readonly string[], values: readonly unknown[], monthly: (date: string) => number | null): Trend {
  let gaps = 0;
  const points = dates.map((date, i) => {
    const v = values[i];
    if (typeof v !== 'number') {
      gaps += 1;
      return null;
    }
    const m = monthly(date);
    return m !== null && m > 0 ? (v / dailyTarget(m, date)) * 100 : null;
  });
  const lastDay = dates[dates.length - 1];
  const lastMonthly = lastDay === undefined ? null : monthly(lastDay);
  return { points, gaps, target: lastDay !== undefined && lastMonthly !== null && lastMonthly > 0 ? dailyTarget(lastMonthly, lastDay) : null };
}

/** One depot's cash on each day from its U-04 and U-05 values; null where either is not read. */
export const cashHistory = (u04: readonly unknown[], u05: readonly unknown[]): (Cash | null)[] => u04.map((v, i) => cashOf(v, u05[i]));

export type CashMonth = {
  shortfall: number;
  /** Days that came up short. */
  events: number;
  /** Days with no data: never counted as 0. */
  gaps: number;
};

export function cashMonth(days: readonly (Cash | null)[]): CashMonth {
  const known = days.filter((d): d is Cash => d !== null);
  return { shortfall: known.reduce((s, d) => s + d.shortfall, 0), events: known.filter((d) => d.shortfall > 0).length, gaps: days.length - known.length };
}

// ---- P-08 and L-07, one depot's row of a split answer ----

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const rowOf = (value: unknown, id: string): unknown => {
  const list = obj(value)?.byDepot;
  const row = Array.isArray(list) ? list.find((e) => obj(e)?.depotId === id) : undefined;
  return row === undefined ? undefined : obj(row)?.value;
};

export type Online = { app: { orders: number; revenue: number }; counter: { orders: number; revenue: number } };

/** This depot's P-08 row: the app (delivery) and the counter; null when the depot has no row or the shape is not read. */
export function onlineOf(value: unknown, id: string): Online | null {
  const v = obj(rowOf(value, id));
  const part = (k: string) => {
    const o = obj(v?.[k]);
    const orders = num(o?.orders);
    const revenue = num(o?.revenueIdr);
    return orders === null || revenue === null ? null : { orders, revenue };
  };
  const app = part('app');
  const counter = part('counter');
  return app && counter ? { app, counter } : null;
}

export type Profit = { kind: 'value'; idr: number } | { kind: 'none'; reason: string };

/** This depot's L-07 row: its net profit, or the reason it cannot be given ({status: belum_ada, reason} inside); null = no row. */
export function profitOf(value: unknown, id: string): Profit | null {
  const v = rowOf(value, id);
  const idr = num(v);
  if (idr !== null) return { kind: 'value', idr };
  const o = obj(v);
  return o && typeof o.reason === 'string' ? { kind: 'none', reason: o.reason } : null;
}

// ---- the header summary ----

/** "Hari ini s.d. 09.30: 17 transaksi, Rp0,11 jt." */
export const todayPart = (t: { at: string; orders: number; omzet: number }): string => `Hari ini s.d. ${t.at}: ${count(t.orders, 'transaksi')}, ${rupiahJt(t.omzet)}.`;

/** The yesterday sentence and, when today's orders and omzet were both read, today's part after it; null when neither. */
export const depotSummary = (yesterday: string | null, today: { at: string; orders: number; omzet: number } | null): string | null =>
  [yesterday, today ? todayPart(today) : null].filter((p): p is string => p !== null).join(' ') || null;

/** One muted sentence from the D-01 lines: "Pesanan terakhir masuk 09.12 WIB. Biasanya transaksi pertama sekitar 07.10." */
export const sentenceOf = (lines: readonly string[]): string | null => (lines.length === 0 ? null : lines.map((l) => `${l}.`).join(' '));

// ---- D-01 lines (the rule "0 transaksi" itself is zeroOrderDepots in lib/read/depot-day.ts) ----

/** "Pesanan terakhir masuk 16.30 WIB"; null while the depot had no order today. */
export const lastOrderLine = (d: DepotDay): string | null => (d.lastOrderAt === null ? null : `Pesanan terakhir masuk ${wibClock(d.lastOrderAt)}`);

/** "Biasanya transaksi pertama sekitar 07.10"; null without a usual time. */
export const usualLine = (d: DepotDay): string | null => (d.usualFirstOrderTime === null ? null : `Biasanya transaksi pertama sekitar ${usualText(d.usualFirstOrderTime)}`);

/** "Belum tutup hari 17 Nov" for a day that is over and not closed. */
export const unclosedLine = (d: DepotDay, day: string): string | null => (d.dailyClosed ? null : `Belum tutup hari ${dayMonth(day)}`);

/**
 * Whether a depot's quality hold is why its online orders stopped: the hold began on or before `yesterday` (a hold of today
 * explains nothing about yesterday), and P-08 shows no app order yesterday.
 */
export const holdStopsOnline = (hold: { startedAt: number } | null | undefined, online: Online | null, yesterday: string): boolean =>
  hold !== null && hold !== undefined && online !== null && online.app.orders === 0 && wibDate(hold.startedAt) <= yesterday;
