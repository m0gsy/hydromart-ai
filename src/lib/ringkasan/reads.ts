// AK-4a: the reads behind the Ringkasan and Depot blocks, each shared per page load (Run.memo) so that
// the header sentence, the cards and the league ask for one answer and the API is called once.
// Paths and params are the read API's own; every answer comes back as a View in its state.
import type { Group } from '@/lib/access-request/target';
import { prisma } from '@/lib/db';
import { depotDaysOf, type DepotDay } from '@/lib/read/depot-day';
import { addDays, lastSettledMonth, wibDate } from '@/lib/read/format';
import { splitOf, type Split } from '@/lib/read/league';
import { PATHS, STOCK_PATH, yesterdayOf, type Run } from '@/lib/read/load';
import type { DataStatus } from '@/components/data-state';
import type { View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';

import { dayRowsOf, type DayRow } from './days';
import { cashByDepot, cashDay, type Cash } from './model';
import { notesBetween, type Note } from './notes';
import { heatOf, holdsOf, labOf, stockOf, stoppedOf, type Hold, type LabTest, type StockItem, type Stopped } from './stock-model';

const SPLIT_PATH = { 'P-01': PATHS.P, 'P-04': PATHS.P, 'G-01': PATHS.G } as const;
const GROUP: Record<string, Group> = { 'P-01': 'money', 'P-04': 'money', 'G-01': 'gallons', 'U-04': 'money', 'U-05': 'money', 'T-01': 'money', 'T-02': 'gallons', 'T-03': 'money', 'T-04': 'customers', 'C-01': 'customers' };
const WHAT: Record<string, string> = { 'P-01': 'omzet', 'P-04': 'pesanan', 'G-01': 'galon terisi', 'U-04': 'kas COD', 'U-05': 'kas kasir', 'T-01': 'target omzet', 'T-02': 'target galon', 'T-03': 'target pesanan', 'T-04': 'target pelanggan baru', 'C-01': 'pelanggan baru', 'D-01': 'status hari depot' };

/** `all` is the answer as it came, for a closed depot's own page: its 0 is a real 0. */
export type SplitRead = { view: View<Answer>; split: Split | null; all: Split | null };

/** A metric for one day, split by depot (P-01, P-04, G-01). Yesterday's leaves out the depots that are closed (see running). */
export function readSplit(run: Run, metric: keyof typeof SPLIT_PATH, date: string): Promise<SplitRead> {
  return run.memo(`split ${metric} ${date}`, async () => {
    const view = run.view(await run.answer(`${WHAT[metric]} (${metric})`, SPLIT_PATH[metric], { metric, period: 'day', date, split: 'depot' }), `${WHAT[metric]} per depot`, GROUP[metric] as Group);
    const all = splitOf(view.data);
    return { view, split: all && date === yesterdayOf(run.now) ? running(await readListed(run, date), all) : all, all };
  });
}

/** The depots D-01 lists for a day: all in scope, less those closed now that did nothing that day. Null while it cannot be read. */
export async function readListed(run: Run, day: string): Promise<ReadonlySet<string> | null> {
  const { days } = await readDepotDay(run, day);
  return days && new Set(days.map((d) => d.depotId));
}

/** A split less the closed depots. Only an entry of 0 is dropped, so the total beside it stays the sum of the rest. */
export const running = (listed: ReadonlySet<string> | null, split: Split): Split =>
  listed ? { ...split, byDepot: new Map([...split.byDepot].filter(([id, value]) => value !== 0 || listed.has(id))) } : split;

/** A metric for one day, one number for the whole scope. */
export function readTotal(run: Run, metric: 'P-01' | 'P-04' | 'G-01', date: string): Promise<View<Answer>> {
  return run.memo(`total ${metric} ${date}`, async () =>
    run.view(await run.answer(`${WHAT[metric]} (${metric})`, SPLIT_PATH[metric], { metric, period: 'day', date }), WHAT[metric] as string, GROUP[metric] as Group),
  );
}

export const numberOf = (v: View<Answer>): number | null => (v.data && typeof v.data.value === 'number' ? v.data.value : null);

export type TargetRead = { view: View<Answer>; byDepot: Map<string, number | null>; total: number | null };

/** A month's target (T-01 omzet, T-02 galon, T-03 pesanan) per depot; a depot without one is null, never 0. Monthly: see dailyTarget. */
export function readTargets(run: Run, metric: 'T-01' | 'T-02' | 'T-03', day: string): Promise<TargetRead> {
  return run.memo(`target ${metric} ${day.slice(0, 7)}`, async () => {
    const view = run.view(await run.answer(`${WHAT[metric]} (${metric})`, PATHS.T, { metric, period: 'month', date: day, split: 'depot' }), WHAT[metric] as string, GROUP[metric] as Group);
    const v = view.data?.value as { target?: unknown; byDepot?: unknown } | null | undefined;
    const byDepot = new Map<string, number | null>();
    if (Array.isArray(v?.byDepot)) {
      for (const e of v.byDepot as { depotId?: unknown; target?: unknown }[]) {
        if (typeof e?.depotId === 'string') byDepot.set(e.depotId, typeof e.target === 'number' && e.target > 0 ? e.target : null);
      }
    }
    return { view, byDepot, total: typeof v?.target === 'number' ? v.target : null };
  });
}

/** The month's target of these depots together: HYDROMART's own total counts the closed ones too. Null when one of them has none. */
export function targetOf(tg: TargetRead, depots: readonly { depotId: string }[]): number | null {
  if (depots.length === 0) return tg.total;
  const each = depots.map((d) => tg.byDepot.get(d.depotId) ?? null);
  return each.includes(null) ? null : each.reduce<number>((sum, t) => sum + (t ?? 0), 0);
}

/** The people target of a closed month (T-04, one number for the network). */
export function readPeopleTarget(run: Run, month: string): Promise<{ view: View<Answer>; target: number | null }> {
  return run.memo(`target T-04 ${month}`, async () => {
    const view = run.view(await run.answer('target pelanggan baru (T-04)', PATHS.T, { metric: 'T-04', period: 'month', date: month }), 'target pelanggan baru', 'customers');
    const t = (view.data?.value as { target?: unknown } | null | undefined)?.target;
    return { view, target: typeof t === 'number' && t > 0 ? t : null };
  });
}

export function readPeople(run: Run, month: string): Promise<View<Answer>> {
  return run.memo(`people ${month}`, async () => run.view(await run.answer('pelanggan baru (C-01)', PATHS.C, { metric: 'C-01', period: 'month', date: month }), 'pelanggan baru bulan lalu', 'customers'));
}

export const settledMonth = (run: Run): string => lastSettledMonth(wibDate(run.now));

const WORSE: DataStatus['state'][] = ['normal', 'partial', 'stale', 'empty', 'hidden', 'denied'];

/** The state of two answers shown as one: the more serious one wins, so a held answer is never hidden behind a stale one. */
export const worseOf = (a: DataStatus, b: DataStatus): DataStatus => (WORSE.indexOf(b.state) > WORSE.indexOf(a.state) ? b : a);

/** U-04 and U-05 for one day, split by depot. `view` is the worse of the two for the state shown. */
export function readCash(run: Run, date: string) {
  return run.memo(`cash ${date}`, async () => {
    const [a, b] = await Promise.all(
      (['U-04', 'U-05'] as const).map(async (metric) => run.view(await run.answer(`${WHAT[metric]} (${metric})`, PATHS.P, { metric, period: 'day', date, split: 'depot' }), `${WHAT[metric]} per depot`, 'money')),
    ) as [View<Answer>, View<Answer>];
    const view = { ...a, status: worseOf(a.status, b.status) };
    return { view, cash: cashByDepot(a.data, b.data) };
  });
}

/** The network's cash for each of the 7 days ending at `day`, oldest first; null for a day not read. */
export function readCashWeek(run: Run, day: string): Promise<(Cash | null)[]> {
  const read = async (metric: 'U-04' | 'U-05', date: string) => {
    const o = await run.answer(`${WHAT[metric]} (${metric})`, PATHS.P, { metric, period: 'day', date });
    return o.kind === 'ok' || o.kind === 'cached' ? o.data : null;
  };
  return run.memo(`cashweek ${day}`, () =>
    Promise.all(Array.from({ length: 7 }, (_, i) => addDays(day, i - 6)).map(async (date) => cashDay(...(await Promise.all([read('U-04', date), read('U-05', date)]))))),
  );
}

/** The last seven days of one metric, oldest first; a day that cannot be read is a gap (null). */
export function readWeek(run: Run, metric: 'P-01', day: string): Promise<(number | null)[]> {
  return run.memo(`week ${metric} ${day}`, async () =>
    Promise.all(
      Array.from({ length: 7 }, (_, i) => addDays(day, i - 6)).map(async (date) => {
        const o = await run.answer(`${WHAT[metric]} (${metric})`, SPLIT_PATH[metric], { metric, period: 'day', date });
        return (o.kind === 'ok' || o.kind === 'cached') && o.data.status === 'ok' && typeof o.data.value === 'number' ? o.data.value : null;
      }),
    ),
  );
}

export const readScope = (run: Run, day: string) => run.memo(`scope ${day}`, () => run.scope(day));
export const readPending = (run: Run) => run.memo('pending', () => run.pending());

/** A money metric per day of from..to (at most 62 days), split by depot: one call. A day that is not ok is a gap in `rows`. */
export function readDays(run: Run, metric: 'P-01' | 'P-04', from: string, to: string): Promise<{ view: View<Answer>; rows: DayRow[] | null }> {
  return run.memo(`days ${metric} ${from} ${to}`, async () => {
    const view = run.view(await run.answer(`${WHAT[metric]} per hari (${metric})`, PATHS.P, { metric, bucket: 'day', from, to, split: 'depot' }), `${WHAT[metric]} per hari`, 'money');
    return { view, rows: dayRowsOf(view.data) };
  });
}

/** Today's and yesterday's figure up to the same clock time (HH:MM WIB): P-01 or P-04 with untilTime. */
export function readUntil(run: Run, metric: 'P-01' | 'P-04', date: string, until: string): Promise<View<Answer>> {
  return run.memo(`until ${metric} ${date} ${until}`, async () => run.view(await run.answer(`${WHAT[metric]} (${metric}) sampai ${until}`, PATHS.P, { metric, period: 'day', date, untilTime: until }), WHAT[metric] as string, 'money'));
}

/** D-01 of one day: closed or not, first and last order, the usual first-order time, per depot. */
export function readDepotDay(run: Run, date: string): Promise<{ view: View<Answer>; days: DepotDay[] | null }> {
  return run.memo(`d01 ${date}`, async () => {
    const view = run.view(await run.answer('status hari depot (D-01)', PATHS.P, { metric: 'D-01', period: 'day', date }), 'status hari depot', 'money');
    // Only a fresh answer: a remembered one (or a stale one) says what the depot did earlier, and comparing its "no order yet"
    // with the clock now would raise a warning that is not true. Unreadable is a dash and the usual state, never a card.
    const fresh = !view.remembered && (view.status.state === 'normal' || view.status.state === 'partial');
    return { view, days: fresh ? depotDaysOf(view.data) : null };
  });
}

/** The depots in scope to show for a day, less the closed ones; every depot in scope while D-01 cannot be read. */
export async function readRunningDepots(run: Run, day: string) {
  const [{ depots }, listed] = await Promise.all([readScope(run, day), readListed(run, day)]);
  return listed ? depots.filter((d) => listed.has(d.depotId)) : depots;
}

/** C-01 for one day (`to` omitted) or a range of at most 7 days: a provisional figure, held under 3 people. */
export function readPeopleDays(run: Run, from: string, to?: string): Promise<View<Answer>> {
  return run.memo(`peopledays ${from} ${to ?? ''}`, async () =>
    run.view(await run.answer('pelanggan baru (C-01)', PATHS.C, to ? { metric: 'C-01', from, to } : { metric: 'C-01', period: 'day', date: from }), 'pelanggan baru', 'customers'),
  );
}

/** The chart notes of a range of days; null when the database cannot be read (the chart then says so and adjusts nothing). */
export function readNotes(run: Run, from: string, to: string): Promise<Note[] | null> {
  return run.memo(`notes ${from} ${to}`, async () => {
    try {
      return await notesBetween(prisma, from, to);
    } catch {
      return null;
    }
  });
}

// ---- AI-AK6b: stock, lab tests, the quality hold, the busiest hours, regular customers who stopped ----
// S-01, S-07, Q-01 and Q-02 are about NOW (the stock group answers today whatever period is sent), so no date is sent.

const nowRead = (run: Run, metric: string, what: string, params: Record<string, string> = {}) =>
  run.memo(`stock ${metric}`, async () => run.view(await run.answer(`${what} (${metric})`, STOCK_PATH, { metric, ...params }), what, 'stock'));

/** Tutup, segel and galon per depot (S-01 split=depot) with the cover days of S-07. Either answer may be unread: `view` is the worse state of the two. */
export function readStock(run: Run): Promise<{ view: View<Answer>; stock: Map<string, StockItem[]> }> {
  return run.memo('stock both', async () => {
    const [a, b] = await Promise.all([nowRead(run, 'S-01', 'stok per depot', { split: 'depot' }), nowRead(run, 'S-07', 'stok cukup untuk berapa hari')]);
    const view = { ...a, status: worseOf(a.status, b.status), asOf: a.asOf === null || b.asOf === null ? (a.asOf ?? b.asOf) : Math.min(a.asOf, b.asOf) };
    return { view, stock: stockOf(a.data, b.data) };
  });
}

export function readLab(run: Run): Promise<{ view: View<Answer>; lab: Map<string, LabTest[]> | null }> {
  return run.memo('lab', async () => {
    const view = await nowRead(run, 'Q-01', 'uji lab air');
    return { view, lab: labOf(view.data) };
  });
}

/** The depots on an active quality hold. `holds` null = Q-02 not read: nothing is claimed either way. */
export function readHolds(run: Run): Promise<{ view: View<Answer>; holds: Map<string, Hold> | null }> {
  return run.memo('holds', async () => {
    const view = await nowRead(run, 'Q-02', 'quality hold');
    // A remembered answer says what was true earlier: it never starts or ends a hold on the page.
    return { view, holds: view.remembered ? null : holdsOf(view.data) };
  });
}

/** The 4 complete weeks before today: gallons by weekday x hour, averaged per week. */
export function readHeat(run: Run, last: string): Promise<{ view: View<Answer>; heat: number[][] | null }> {
  // The window is fixed at 28 days (from = last - 27) = 4 weeks of each weekday: heatOf divides by 4, so a change here must change that divisor.
  const from = addDays(last, -27);
  return run.memo(`heat ${from} ${last}`, async () => {
    const view = run.view(await run.answer('galon per jam (P-13)', PATHS.P, { metric: 'P-13', from, to: last }), 'galon per jam', 'money');
    return { view, heat: heatOf(view.data, 4) };
  });
}

/** C-11 of one depot, as of today. */
export function readStopped(run: Run, depotId: string): Promise<{ view: View<Answer>; stopped: Stopped | null }> {
  return run.memo(`stopped ${depotId}`, async () => {
    const view = run.view(await run.answer('pelanggan rutin yang berhenti (C-11)', PATHS.C, { metric: 'C-11', depotId }), 'pelanggan rutin yang berhenti', 'customers');
    return { view, stopped: stoppedOf(view.data) };
  });
}
