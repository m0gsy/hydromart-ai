// AI-AK6a2: the blocks the depot page adds to the AK-4a ones (ringkasan/depot-blocks.tsx): type and head, the day status
// (D-01), the 14-day omzet (P-01 bucket), the kas card with the 30-day difference (U-04/U-05 bucket), the online orders
// (P-08) and the profit (L-07). Each reads for itself and fails for itself; a number is never made up for a missing one.
import { KpiCard } from '@/components/cards';
import type { DataStatus } from '@/components/data-state';
import { webLink } from '@/app/screens';
import type { Session } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { lastOrderLine, readDayStatus, unclosedLine, usualLine, zeroTransactions } from '@/lib/read/day-status';
import { addDays, dayLabel, dayMonth, monthLabel, percent, rupiah, rupiahJt, weekdayName, wibClock, wibDate } from '@/lib/read/format';
import { PATHS, yesterdayOf, type Run } from '@/lib/read/load';
import { depotValues, readSeries } from '@/lib/read/series';
import type { View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';
import { cashHistory, cashMonth, depotLine, omzetTrend, onlineOf, profitOf } from '@/lib/ringkasan/depot-model';
import { readInbox } from '@/lib/ringkasan/inbox';
import { shortfallExplained } from '@/lib/ringkasan/model';
import { readCash, readScope, readTargets } from '@/lib/ringkasan/reads';

import { lastWeekLabel, sourceLine } from '../ringkasan/cards';
import { Q } from '../ringkasan/questions';
import { CardState } from '../ringkasan/views';
import { depotCashCard, onlineCard } from './cards';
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
  const hold = depot ? await prisma.depotHoldState.findUnique({ where: { depotId: id }, select: { status: true, changedAt: true } }).catch(() => null) : null;
  return (
    <DepotHeader
      name={depot?.name ?? 'Depot'}
      line={depotLine(raw?.code ?? null, raw?.ownershipType, raw?.headName)}
      holdSince={hold?.status === 'ACTIVE' ? dayMonth(wibDate(hold.changedAt)) : null}
      hdHref={webLink(webOrigin, `/hq/depots/detail?id=${id}`)}
    />
  );
}

/** D-01: "Pesanan terakhir masuk ...", "Belum tutup hari ...", "Biasanya transaksi pertama sekitar ...", and "0 transaksi". */
export async function DayStatusBlock({ run, id }: P) {
  const yesterday = yesterdayOf(run.now);
  const [today, before] = await Promise.all([readDayStatus(run, wibDate(run.now)), readDayStatus(run, yesterday)]);
  const now = today.byDepot?.get(id);
  const past = before.byDepot?.get(id);
  const lines = [now ? lastOrderLine(now) : null, past ? unclosedLine(past, yesterday) : null, now ? usualLine(now) : null].filter((l): l is string => l !== null);
  return (
    <DayStatusView
      model={{
        lines,
        zero: now ? zeroTransactions(now, run.now) : false,
        note: today.byDepot === null || before.byDepot === null ? 'Status hari depot belum bisa dibaca. Ini bukan "sudah tutup".' : undefined,
      }}
    />
  );
}

/** "Bagaimana omzet 14 hari terakhir?": the last 14 complete days as percent of the day's target (month target over its days). */
export async function TrendBlock({ run, id }: P) {
  const last = yesterdayOf(run.now);
  const dates = range(addDays(last, -13), 14);
  const [series, scope] = await Promise.all([readSeries(run, 'P-01', dates[0] as string, last), readScope(run, last)]);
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
  return (
    <TrendView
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
  const [cash, inbox, u04, u05] = await Promise.all([readCash(run, day), readInbox(run, session), readSeries(run, 'U-04', dates[0] as string, day), readSeries(run, 'U-05', dates[0] as string, day)]);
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
        trend: days?.slice(-7).map((c) => (c ? c.recorded - c.shortfall : null)),
        lastWeek: { label: lastWeekLabel(weekdayName(day), addDays(day, -7)), cash: weekAgo },
        month: days ? cashMonth(days) : null,
        source: sourceLine('U-04, U-05', day, at(cash.view, run)),
      })}
    />
  );
}

/** "Berapa pesanan online kemarin?": P-08, the app's orders; the answer is shown as it is, a held one with its reason. */
export async function OnlineCard({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const view = await run.memo(`p08 ${day}`, async () =>
    run.view(await run.answer('pesanan online (P-08)', PATHS.P, { metric: 'P-08', period: 'day', date: day, split: 'depot' }), 'pesanan online per depot', 'money'),
  );
  const label = `Pesanan online, ${dayLabel(day)}`;
  const online = view.data ? onlineOf(view.data.value, id) : null;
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
