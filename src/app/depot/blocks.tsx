// AI-AK6a2: the blocks the depot page adds to the AK-4a ones (ringkasan/depot-blocks.tsx): type and head, the day status
// (D-01), the 14-day omzet (P-01 bucket), the kas card with the 30-day difference (U-04/U-05 bucket), the online orders
// (P-08) and the profit (L-07). Each reads for itself and fails for itself; a number is never made up for a missing one.
import { KpiCard } from '@/components/cards';
import type { DataStatus } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { depotHdHref } from '@/lib/read/hd-link';
import { zeroOrderDepots } from '@/lib/read/depot-day';
import { addDays, dayLabel, dayMonth, monthLabel, percent, rupiah, rupiahJt, weekdayName, wibClock, wibDate } from '@/lib/read/format';
import { holdStopsOnline } from '@/lib/ringkasan/depot-model';
import { PATHS, yesterdayOf, type Run } from '@/lib/read/load';
import { depotValues, readSeries } from '@/lib/read/series';
import type { View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';
import { cashHistory, cashMonth, depotLine, depotSummary, lastOrderLine, omzetTrend, onlineOf, profitOf, sentenceOf, unclosedLine, usualLine } from '@/lib/ringkasan/depot-model';
import { readInbox } from '@/lib/ringkasan/inbox';
import { depotSentence, median, shortfallExplained, vsTarget } from '@/lib/ringkasan/model';
import { readCash, readDepotDay, readHolds, readScope, readSplit, readTargets } from '@/lib/ringkasan/reads';
import { holdDay, type Hold } from '@/lib/ringkasan/stock-model';

import { galonFmt, lastWeekLabel, omzetFmt, sourceLine, targetCard } from '../ringkasan/cards';
import { Q } from '../ringkasan/questions';
import { CardState, Sentence } from '../ringkasan/views';
import { dayBadge, depotCashCard, onlineCard } from './cards';
import { DQ } from './questions';
import { DayStatusView, DepotHeader, TrendView } from './views';

type P = { run: Run; id: string };

const at = (v: { asOf: number | null }, run: Run) => wibClock(v.asOf ?? run.now);
const hasData = (v: View<Answer>) => v.status.state === 'normal' || v.status.state === 'stale' || v.status.state === 'partial';
const missing = (v: View<Answer>, why: string): DataStatus => (hasData(v) ? { state: 'empty', reason: why } : v.status);
const range = (from: string, days: number) => Array.from({ length: days }, (_, i) => addDays(from, i));

/** Name, "code. type. head." and, while the depot is on quality hold, since when; the button to the depot in HYDROMART. */
export async function HeaderBlock({ run, id, webOrigin }: P & { webOrigin: string }) {
  const scope = await readScope(run, yesterdayOf(run.now));
  const depot = scope.depots.find((d) => d.depotId === id);
  const raw = scope.view.data?.depots?.find((d) => d.depotId === id);
  // Q-02 is the source of the hold. Only when it cannot be read does the AI web's own record (kept from HYDROMART's hold events) stand in.
  const q02 = await readHolds(run);
  // A remembered Q-02 says what was true earlier: no chip, and no fall back to the older record either.
  const own = depot && q02.holds === null && !q02.view.remembered ? await prisma.depotHoldState.findUnique({ where: { depotId: id }, select: { status: true, changedAt: true } }).catch(() => null) : null;
  const holdSince = q02.holds ? (q02.holds.has(id) ? holdDay(q02.holds.get(id) as Hold) : null) : own?.status === 'ACTIVE' ? dayMonth(wibDate(own.changedAt)) : null;
  return (
    <DepotHeader
      name={depot?.name ?? 'Depot'}
      line={depotLine(raw?.code ?? null, raw?.ownershipType, raw?.headName)}
      holdSince={holdSince}
      hdHref={depotHdHref(webOrigin, id, run.ctx.role)}
    />
  );
}

/** D-01: one muted sentence ("Pesanan terakhir masuk ... Biasanya ..."), "Belum tutup hari ..." and the "0 transaksi" warning. */
export async function DayStatusBlock({ run, id }: P) {
  const yesterday = yesterdayOf(run.now);
  const [today, before] = await Promise.all([readDepotDay(run, wibDate(run.now)), readDepotDay(run, yesterday)]);
  const now = today.days?.find((d) => d.depotId === id);
  const past = before.days?.find((d) => d.depotId === id);
  // An answer that is not fresh is said to be unread: never a warning, never "sudah tutup". A fresh one without this depot
  // is how HYDROMART answers for a depot that is no longer active and did nothing that day.
  // An answer the API held back (ditahan), had nothing for (belum_ada, an answer so it has asOf) or refused this role keeps
  // the API's own reason; a failed call stays the generic "belum bisa dibaca".
  const said = (v: View<Answer>) => v.status.state === 'hidden' || v.status.state === 'denied' || (v.status.state === 'empty' && v.asOf !== null);
  const told = [today.view, before.view].find(said)?.status;
  const note =
    today.days === null || before.days === null
      ? ((told && 'reason' in told ? told.reason : null) ?? 'Status hari depot belum bisa dibaca. Ini bukan "sudah tutup".')
      : !now || !past
        ? 'Depot ini tidak ada di status hari HYDROMART. Depot yang sudah tidak aktif memang tidak dicantumkan.'
        : undefined;
  const lines = [now ? lastOrderLine(now) : null, now ? usualLine(now) : null, past ? unclosedLine(past, yesterday) : null].filter((l): l is string => l !== null);
  return <DayStatusView model={{ sentence: sentenceOf(lines), zero: now ? zeroOrderDepots([now], run.now).length > 0 : false, note }} />;
}

/** Yesterday's close flag for this depot from a fresh D-01; null when it is not known (then no chip claims anything). */
const closedYesterday = async (run: Run, id: string): Promise<boolean | null> => (await readDepotDay(run, yesterdayOf(run.now))).days?.find((d) => d.depotId === id)?.dailyClosed ?? null;

/** "Omzet kemarin Rp0,44 jt, 49% dari target." and, from today's P-01 and P-04, "Hari ini s.d. 09.30: 17 transaksi, Rp0,11 jt." */
export async function SentenceBlock({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const today = wibDate(run.now);
  const [omzet, tg, nowOmzet, nowOrders, { holds }, online] = await Promise.all([readSplit(run, 'P-01', day), readTargets(run, 'T-01', day), readSplit(run, 'P-01', today), readSplit(run, 'P-04', today), readHolds(run), readOnline(run, day)]);
  if (!omzet.split) return <Sentence sentence={null} status={missing(omzet.view, NOT_THERE)} />;
  const mine = omzet.all?.byDepot.get(id);
  if (mine === undefined) return <Sentence sentence={null} status={{ state: 'empty', reason: NOT_THERE }} />;
  const money = nowOmzet.split?.byDepot.get(id);
  const orders = nowOrders.split?.byDepot.get(id);
  // Today's part only when both answers are ok and have this depot.
  const todayNow = money !== undefined && orders !== undefined ? { at: at(nowOmzet.view, run).replace(' WIB', ''), orders, omzet: money } : null;
  const yesterday = depotSentence(mine, vsTarget(new Map([[id, mine]]), tg.byDepot, day));
  // The hold explains the gap only when P-08 shows the online orders really stopped.
  const why = yesterday && holdStopsOnline(holds?.get(id) ?? null, online.data ? onlineOf(online.data.value, id) : null, day) ? yesterday.replace(/\.$/, ', karena pesanan online berhenti sejak quality hold.') : yesterday;
  return <Sentence sentence={depotSummary(why, todayNow)} />;
}

const NOT_THERE = 'Depot ini tidak ada di jawaban kemarin. Ini bukan nol.';
/** The other depots' values: the "sebanding" median. */
const others = (m: ReadonlyMap<string, number>, id: string) => [...m].filter(([k]) => k !== id).map(([, v]) => v);

/** Omzet kemarin against the daily target, the week before, the median of the other depots, the 7-day line and the day chip. */
export async function OmzetCard({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const from = addDays(day, -13);
  const [cur, past, tg, closed, series] = await Promise.all([
    readSplit(run, 'P-01', day),
    readSplit(run, 'P-01', addDays(day, -7)),
    readTargets(run, 'T-01', day),
    closedYesterday(run, id),
    readSeries(run, 'P-01', from, day),
  ]);
  const label = `Omzet, ${dayLabel(day)}`;
  const mine = cur.all?.byDepot.get(id);
  if (!cur.split || mine === undefined) return <KpiCard question={Q.omzet} label={label} status={missing(cur.view, NOT_THERE)} />;
  const rest = others(cur.split.byDepot, id);
  const med = median(rest);
  // The 7-day line comes from the 14-day answer the chart reads (one call); a gap day is a gap.
  const week = series.days ? depotValues(series.days, range(addDays(day, -6), 7), id).map((v) => (typeof v === 'number' ? v : null)) : undefined;
  return (
    <KpiCard
      {...targetCard({
        question: Q.omzet,
        label,
        status: cur.view.status,
        fmt: omzetFmt,
        value: mine,
        target: vsTarget(new Map([[id, mine]]), tg.byDepot, day)?.target ?? null,
        partialTarget: 'Target depot ini belum tersedia',
        showPct: true,
        pastLabel: lastWeekLabel(weekdayName(day), addDays(day, -7)),
        past: past.split?.byDepot.get(id) ?? null,
        extra: med === null ? [] : [{ label: 'Median depot sebanding', value: omzetFmt(med), note: `${rest.length} depot` }],
        trend: week,
        badge: dayBadge(closed),
        source: sourceLine('P-01, T-01', day, at(cur.view, run)),
      })}
    />
  );
}

/** Galon kemarin (no daily line: G-01 has no day bucket here). */
export async function GalonCard({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const [cur, past, tg, closed] = await Promise.all([readSplit(run, 'G-01', day), readSplit(run, 'G-01', addDays(day, -7)), readTargets(run, 'T-02', day), closedYesterday(run, id)]);
  const label = `Galon, ${dayLabel(day)}`;
  const mine = cur.all?.byDepot.get(id);
  if (!cur.split || mine === undefined) return <KpiCard question={Q.galon} label={label} status={missing(cur.view, NOT_THERE)} />;
  const rest = others(cur.split.byDepot, id);
  const med = median(rest);
  return (
    <KpiCard
      {...targetCard({
        question: Q.galon,
        label,
        status: cur.view.status,
        fmt: galonFmt,
        value: mine,
        target: vsTarget(new Map([[id, mine]]), tg.byDepot, day)?.target ?? null,
        partialTarget: 'Target depot ini belum tersedia',
        showPct: true,
        pastLabel: lastWeekLabel(weekdayName(day), addDays(day, -7)),
        past: past.split?.byDepot.get(id) ?? null,
        extra: med === null ? [] : [{ label: 'Median depot sebanding', value: galonFmt(Math.round(med)), note: `${rest.length} depot` }],
        badge: dayBadge(closed),
        source: sourceLine('G-01, T-02', day, at(cur.view, run)),
      })}
    />
  );
}

/** "Bagaimana omzet 14 hari terakhir?": the last 14 complete days as percent of the day's target (month target over its days). */
export async function TrendBlock({ run, id }: P) {
  const last = yesterdayOf(run.now);
  const dates = range(addDays(last, -13), 14);
  const [series, scope, { holds }] = await Promise.all([readSeries(run, 'P-01', dates[0] as string, last), readScope(run, last), readHolds(run)]);
  if (!series.days) return <CardState title={DQ.trend} status={missing(series.view, 'Omzet per hari belum terbaca. Ini bukan nol.')} />;
  // One T-01 answer per month the 14 days touch (a month's answer is shared with the cards).
  const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
  const targets = new Map(await Promise.all(months.map(async (m) => [m, (await readTargets(run, 'T-01', dates.find((d) => d.startsWith(m)) as string)).byDepot] as const)));
  const trend = omzetTrend(dates, depotValues(series.days, dates, id), (d) => targets.get(d.slice(0, 7))?.get(id) ?? null);
  const known = trend.points.filter((p): p is number => p !== null);
  if (known.length === 0) {
    const why = trend.gaps === dates.length ? 'Omzet 14 hari depot ini belum terbaca. Ini bukan nol.' : 'Target depot ini belum tersedia, jadi persen target belum bisa dihitung.';
    return <CardState title={DQ.trend} status={{ state: 'empty', reason: why }} />;
  }
  const end = trend.points.findLastIndex((p) => p !== null);
  const [first, to] = [dates[0] as string, dates[dates.length - 1] as string];
  const span = first.slice(0, 7) === to.slice(0, 7) ? `${Number(first.slice(8))} s.d. ${dayMonth(to)}` : `${dayMonth(first)} s.d. ${dayMonth(to)}`;
  const code = scope.view.data?.depots?.find((d) => d.depotId === id)?.code ?? 'depot ini';
  const caption = [
    `Penjualan harian ${code}, ${span}${trend.target === null ? '' : `, persen target harian ${rupiahJt(trend.target)}`}.`,
    trend.gaps > 0 ? `${trend.gaps} hari tanpa data, bukan nol.` : null,
    series.view.status.state === 'stale' ? series.view.status.label : null,
  ]
    .filter((s): s is string => s !== null)
    .join(' ');
  // The hold's start is drawn as a dated marker when it falls inside these 14 days.
  const hold = holds?.get(id);
  const heldAt = hold ? dates.indexOf(wibDate(hold.startedAt)) : -1;
  return (
    <TrendView
      marker={hold && heldAt >= 0 ? { at: heldAt, label: `Quality hold, ${holdDay(hold)}` } : undefined}
      points={trend.points}
      ticks={[0, 7, 13].map((at) => ({ at, label: dayMonth(dates[at] as string) }))}
      last={`${percent(known[known.length - 1] as number)}, ${dayMonth(dates[end] as string)}`}
      summary={`Persen target harian ${span}: terendah ${percent(Math.min(...known))}, tertinggi ${percent(Math.max(...known))}, terakhir ${percent(known[known.length - 1] as number)}. Pita target 90 sampai 110 persen.`}
      caption={caption}
    />
  );
}

/** "Apakah kas kemarin disetor penuh?": the day, the same weekday a week before, and the 30 days (U-04 and U-05 per day). */
export async function KasCard({ run, session, id }: P & { session: Session }) {
  const day = yesterdayOf(run.now);
  const dates = range(addDays(day, -29), 30);
  const [cash, inbox, closed, u04, u05] = await Promise.all([readCash(run, day), readInbox(run, session), closedYesterday(run, id), readSeries(run, 'U-04', dates[0] as string, day), readSeries(run, 'U-05', dates[0] as string, day)]);
  const question = Q.kasDepot;
  const label = `Kas tunai, ${dayLabel(day)}`;
  const mine = cash.cash?.byDepot.get(id);
  if (!mine) return <KpiCard question={question} label={label} status={missing(cash.view, 'Kas depot ini belum terbaca. Ini bukan nol.')} />;
  const explained = mine.shortfall > 0 && Array.isArray(inbox.flags) && shortfallExplained(inbox.flags, day, new Set([id]), false);
  // The 30 days need both answers; when either is unreadable the card keeps its day figure and says "belum terbaca".
  const days = u04.days && u05.days ? cashHistory(depotValues(u04.days, dates, id), depotValues(u05.days, dates, id)) : null;
  const weekAgo = days?.[dates.indexOf(addDays(day, -7))] ?? null;
  return (
    <KpiCard
      {...depotCashCard({
        question,
        label,
        status: cash.view.status,
        cash: mine,
        explained,
        closed,
        trend: days?.slice(-7).map((c) => (c ? c.recorded - c.shortfall : null)),
        lastWeek: { label: lastWeekLabel(weekdayName(day), addDays(day, -7)), cash: weekAgo },
        month: days ? cashMonth(days) : null,
        source: sourceLine('U-04, U-05', day, at(cash.view, run)),
      })}
    />
  );
}

/** P-08 of a day split by depot, shared by the sentence and the online card. */
const readOnline = (run: Run, day: string) =>
  run.memo(`p08 ${day}`, async () => run.view(await run.answer('pesanan online (P-08)', PATHS.P, { metric: 'P-08', period: 'day', date: day, split: 'depot' }), 'pesanan online per depot', 'money'));

/** "Berapa pesanan online kemarin?": P-08, the app's orders; the answer is shown as it is, a held one with its reason. */
export async function OnlineCard({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const [view, { holds }] = await Promise.all([readOnline(run, day), readHolds(run)]);
  const label = `Pesanan online, ${dayLabel(day)}`;
  const online = view.data ? onlineOf(view.data.value, id) : null;
  const hold = holds?.get(id) ?? null;
  // Online orders stopped by the hold: "no data", never a 0 that reads as a quiet day (PDF page 9).
  if (holdStopsOnline(hold, online, day)) {
    const started = `${dayMonth(wibDate((hold as Hold).startedAt))} ${wibClock((hold as Hold).startedAt).replace(' WIB', '')}`;
    return <KpiCard question={DQ.online} label={label} status={{ state: 'empty', reason: `Layanan pesanan online depot ini dihentikan sejak ${started} karena quality hold. Sumber: aplikasi ops, data per ${at(view, run).replace(' WIB', '')} WIB.` }} />;
  }
  if (!online) return <KpiCard question={DQ.online} label={label} status={missing(view, 'Depot ini tidak ada di jawaban kemarin. Ini bukan nol.')} />;
  return <KpiCard {...onlineCard({ question: DQ.online, label, status: view.status, online, source: sourceLine('P-08', day, at(view, run)) })} />;
}

/** "Berapa laba depot bulan ini?": L-07 for the month of yesterday. A held or refused answer shows its reason, never a number. */
export async function ProfitCard({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const view = await run.memo(`l07 ${day.slice(0, 7)}`, async () =>
    run.view(await run.answer('laba bersih (L-07)', PATHS.P, { metric: 'L-07', period: 'month', date: day, split: 'depot' }), 'laba bersih per depot', 'money'),
  );
  const label = `Laba, ${monthLabel(day)}`;
  const profit = view.data ? profitOf(view.data.value, id) : null;
  if (!profit) return <KpiCard question={DQ.profit} label={label} status={missing(view, 'Laba depot ini belum terbaca. Ini bukan nol.')} />;
  if (profit.kind === 'none') return <KpiCard question={DQ.profit} label={label} status={{ state: 'empty', reason: profit.reason }} />;
  return <KpiCard question={DQ.profit} label={label} status={view.status} value={rupiah(profit.idr)} source={sourceLine('L-07', day, at(view, run))} />;
}
