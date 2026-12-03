// AK-4a: the live blocks of Ringkasan. Each is a server component that reads what it needs (shared per page
// through Run.memo), builds a view model (lib/ringkasan, cards.ts) and hands it to the presentational view. Each
// sits in its own Suspense (the body), and a read that failed, is held or is denied is that block's state: never a
// crash, and never a 0 that was not read.
import { assistantKeyReady, ASSISTANTS } from '@/lib/assistants/registry';
import { KpiCard } from '@/components/cards';
import { DataState, NORMAL, type DataStatus } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { completeness, lastOrderOf, usualText, zeroOrderDepots } from '@/lib/read/depot-day';
import { depotHdHref } from '@/lib/read/hd-link';
import { RULE } from '@/lib/agents/labels';
import { addDays, change, count, dayLabel, dayMonth, monthLabel, percent, rupiahKira, tanggalHeader, wibClock, wibDate, waktuPendek, weekdayName } from '@/lib/read/format';
import { yesterdayOf, type Run } from '@/lib/read/load';
import { staleLabel, STALE_AFTER_MS, type View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';
import { chartSummary, depotTrend, monthChart, readWindow, withoutSpike } from '@/lib/ringkasan/days';
import { visibleNotes } from '@/lib/ringkasan/notes';
import { CASH_FLAG_RULES, dailyTarget, median, networkSentence, orderDecisions, periodText, rankVsTarget, shortfallExplained, vsTarget, type AiDecision } from '@/lib/ringkasan/model';
import { readInbox, readTeam } from '@/lib/ringkasan/inbox';
import { holdDay, LAB_RETEST_TITLE, labSummary, labTable, tutupTable } from '@/lib/ringkasan/stock-model';
import { numberOf, readCash, readHeat, readHolds, readLab, readStock, readCashWeek, readDays, readDepotDay, readNotes, readPeople, readPeopleDays, readPeopleTarget, readPending, readScope, readSplit, readTargets, readTotal, readUntil, readWeek } from '@/lib/ringkasan/reads';

import { hdDecisions, hdRow } from './decide';
import { cashCard, galonFmt, lastWeekLabel, omzetFmt, pesananFmt, sourceLine, targetCard, type CardProps } from './cards';
import { Q } from './questions';
import { AlertsView, AskView, CardState, ChartView, Counters, DataBar, DecisionsView, RankView, Sentence, TodayView, TrendView, type AlertRow, type DecisionRow } from './views';
import { HeatView, StockLabView } from './stock-views';

type Props = { run: Run };
type WithSession = Props & { session: Session; webOrigin: string };

const SOURCE = 'Sumber: Aplikasi Ops HYDROMART';
const at = (v: { asOf: number | null }, run: Run) => wibClock(v.asOf ?? run.now);
/** "09.30" for an instant. */
const hhmm = (ms: number) => wibClock(ms).replace(' WIB', '');

/** What the chart and the omzet card read of the month, in one call (see readWindow). */
const windowOf = (run: Run) => readWindow(wibDate(run.now));

/** "Belum lengkap, 9 dari 10 depot" under a card of yesterday, when a depot has not closed that day; nothing while D-01 cannot be read. */
async function incompleteBadge(run: Run): Promise<CardProps['badge']> {
  const { days } = await readDepotDay(run, yesterdayOf(run.now));
  const c = days ? completeness(days) : null;
  return c && c.done < c.of ? { kind: 'partial', text: `Belum lengkap, ${c.done} dari ${c.of} depot` } : undefined;
}

/** The ids of the depots this reader may read: the notes of any other depot are not theirs to see. */
const scopeIds = async (run: Run, day: string) => new Set((await readScope(run, day)).depots.map((d) => d.depotId));

const depotNames = async (run: Run, day: string) => new Map((await readScope(run, day)).depots.map((d) => [d.depotId, d.name]));

/** An answer that came back without the number: its own state, or "bukan nol" when the state is normal. */
const missing = (v: View<Answer>, why = 'Jawaban tidak memuat angkanya. Ini bukan nol.'): DataStatus =>
  v.status.state === 'normal' || v.status.state === 'stale' || v.status.state === 'partial' ? { state: 'empty', reason: why } : v.status;

/** Yesterday's sentence under the title. */
export async function SentenceBlock({ run }: Props) {
  const day = yesterdayOf(run.now);
  const [omzet, tg, scope] = await Promise.all([readSplit(run, 'P-01', day), readTargets(run, 'T-01', day), readScope(run, day)]);
  if (!omzet.split) return <Sentence sentence={null} status={missing(omzet.view)} />;
  return <Sentence sentence={networkSentence(omzet.split.total, vsTarget(omzet.split.byDepot, tg.byDepot, day), scope.depots.length)} />;
}

/** "Data per HH.MM WIB, <date>" from the oldest answer shown. */
export async function BarBlock({ run }: Props) {
  const day = yesterdayOf(run.now);
  const [, , d01] = await Promise.all([readSplit(run, 'P-01', day), readScope(run, day), readDepotDay(run, day)]);
  // Nothing read: no "data per" time to claim, and the clock is not one.
  if (run.asOfs.length === 0) return <DataBar stale label="Data belum terbaca" />;
  const readAt = run.dataAt;
  const stale = run.now - readAt >= STALE_AFTER_MS;
  const c = d01.days ? completeness(d01.days) : null;
  const label = stale ? staleLabel(readAt, run.now) : `Data per ${wibClock(readAt)}, ${tanggalHeader(run.now)}`;
  return <DataBar stale={stale} label={c ? `${label}. Data kemarin: ${c.done} dari ${c.of} depot lengkap.` : label} />;
}

/** Only warning-type cards count: the open Keuangan flags (0 for a role that does not see them) and the depots with 0 orders; the info card does not. Unreadable: null. */
const warnings = (flags: number | 'failed' | 'none', zero: number | null): number | null => (zero === null || flags === 'failed' ? null : (flags === 'none' ? 0 : flags) + zero);

/** "Perlu keputusan" and "Peringatan": a count that cannot be read is a dash, never 0. */
export async function CountersBlock({ run, session }: Props & { session: Session }) {
  const [inbox, pending, today, yesterday] = await Promise.all([readInbox(run, session), readPending(run), readDepotDay(run, wibDate(run.now)), readDepotDay(run, yesterdayOf(run.now))]);
  const queues = pending.data?.queues ?? null;
  const hd = queues && queues.every((q) => q.count !== null && !q.error) ? queues.reduce((s, q) => s + (q.count ?? 0), 0) : null;
  const ai = inbox.ai === 'failed' ? null : inbox.ai.length;
  return (
    <Counters
      items={[
        { value: ai === null || hd === null ? null : ai + hd, label: 'Perlu keputusan' },
        { value: warnings(inbox.flagCount, today.days ? zeroOrderDepots(today.days, run.now).length : null), label: 'Peringatan', warn: true },
        { value: yesterday.days ? `${completeness(yesterday.days).done} dari ${completeness(yesterday.days).of}` : null, label: 'Depot lengkap kemarin' },
      ]}
    />
  );
}

/** "Apa yang perlu Anda putuskan?": AI inbox items and HYDROMART queues, at most 3, most urgent first. */
export async function DecideBlock({ run, session, webOrigin }: WithSession) {
  const [inbox, pending] = await Promise.all([readInbox(run, session), readPending(run)]);
  const notes: string[] = [];
  const states: DataStatus[] = [];
  const ai: AiDecision[] = [];
  if (inbox.ai === 'failed') notes.push('Inbox AI belum bisa dibaca');
  else {
    for (const i of inbox.ai) {
      ai.push({ kind: 'ai', id: `${i.kind}:${i.id}`, title: i.title, meta: `Diajukan ${waktuPendek(i.createdAt)} · jatuh tempo ${waktuPendek(i.dueAt)}`, dueAt: i.dueAt.getTime(), overdue: i.overdue, href: '/inbox' });
    }
  }
  const read = hdDecisions(pending, webOrigin);
  notes.push(...read.notes);
  states.push(...read.states);
  const rows: DecisionRow[] = orderDecisions(ai, read.hd).map((d) =>
    d.kind === 'ai'
      ? { key: d.id, title: d.title, body: d.overdue ? 'Lewat jatuh tempo.' : undefined, meta: d.meta, action: { label: 'Periksa di inbox', href: d.href }, second: /^(CONTENT|IKLAN):/.test(d.id) ? { label: 'Minta revisi', href: `/inbox?item=${encodeURIComponent(d.id)}` } : undefined }
      : hdRow(d, at(pending, run)),
  );
  return <DecisionsView rows={rows} notes={notes} states={states} />;
}

/** "Apa yang perlu ditindaklanjuti?": warning cards (open Keuangan flags, depots with 0 orders), then the info cards (a depot that has not closed yesterday). Nothing to show, nothing rendered. */
export async function FollowUpBlock({ run, session, webOrigin }: Props & { session: Session; webOrigin: string }) {
  const day = yesterdayOf(run.now);
  const [{ flags }, today, yesterday, names] = await Promise.all([readInbox(run, session), readDepotDay(run, wibDate(run.now)), readDepotDay(run, day), depotNames(run, day)]);
  const hd = (id: string) => depotHdHref(webOrigin, id, session.role);
  const name = (id: string, code: string | null) => names.get(id) ?? `Depot ${code ?? id.slice(0, 8)}`;
  const rows: AlertRow[] = Array.isArray(flags)
    ? flags.map((f) => ({
        key: f.id,
        title: RULE[f.rule] ?? f.rule,
        // The flag holds ids, a rule, a period and a severity, no amount: the sentence says what is known.
        body: `${CASH_FLAG_RULES.includes(f.rule) ? 'Selisih pada' : 'Periode'} ${periodText(f.period)}. ${f.severity === 'HIGH' ? 'Prioritas tinggi.' : 'Prioritas sedang.'}`,
        source: `Sumber: tanda Keuangan, dibuka ${waktuPendek(f.createdAt)}`,
        action: { label: 'Buka di Inbox', href: '/inbox' },
      }))
    : [];
  const unread: string[] = flags === 'failed' ? ['Tanda Keuangan'] : [];
  if (today.days) {
    const last = lastOrderOf(today.days);
    for (const d of zeroOrderDepots(today.days, run.now)) {
      rows.push({
        key: `nol-${d.depotId}`,
        title: `${name(d.depotId, d.code)}: 0 transaksi hari ini s.d. ${hhmm(run.now)}`,
        body: `Biasanya transaksi pertama sekitar ${usualText(d.usualFirstOrderTime as string)}. ${last === null ? 'Belum ada pesanan di jaringan hari ini.' : `Pesanan terakhir di jaringan masuk ${hhmm(last)} WIB, jadi angka nol ini nyata.`}`,
        source: `Sumber: status hari depot (D-01), hari ini. Data per ${at(today.view, run)}`,
        action: hd(d.depotId) ? { label: 'Hubungi lewat HYDROMART', href: hd(d.depotId) as string } : undefined,
      });
    }
  } else unread.push('Status hari depot hari ini');
  if (yesterday.days) {
    const c = completeness(yesterday.days);
    for (const d of yesterday.days.filter((x) => !x.dailyClosed)) {
      const n = name(d.depotId, d.code);
      rows.push({
        key: `buka-${d.depotId}`,
        title: `Data ${n} ${dayMonth(day)} belum lengkap`,
        body: `Belum tutup hari ${dayMonth(day)}. Angka kemarin dihitung dari ${c.done} depot yang lengkap; ${n} tidak diperingkat.`,
        source: `Sumber: status hari depot (D-01), ${dayMonth(day)}. Data per ${at(yesterday.view, run)}`,
        action: hd(d.depotId) ? { label: 'Lihat depot di HYDROMART', href: hd(d.depotId) as string } : undefined,
        info: true,
      });
    }
  } else unread.push('Status hari depot kemarin');
  if (rows.length === 0 && unread.length === 0) return null;
  return <AlertsView linked actions rows={rows} note={unread.length > 0 ? `${unread.join(' dan ')} belum bisa dibaca` : undefined} />;
}

/** Today so far, always "belum lengkap", beside yesterday up to the same clock time and the last order that came in. */
export async function TodayBlock({ run }: Props) {
  const today = wibDate(run.now);
  const until = hhmm(run.now).replace('.', ':');
  const [sales, orders, ySales, yOrders, d01, names] = await Promise.all([
    readTotal(run, 'P-01', today),
    readTotal(run, 'P-04', today),
    readUntil(run, 'P-01', yesterdayOf(run.now), until),
    readUntil(run, 'P-04', yesterdayOf(run.now), until),
    readDepotDay(run, today),
    depotNames(run, yesterdayOf(run.now)),
  ]);
  const omzet = numberOf(sales);
  const n = numberOf(orders);
  const clock = wibClock(sales.asOf ?? run.now);
  if (omzet === null || n === null) return <CardState title={Q.today(clock.replace(' WIB', ''))} status={missing(omzet === null ? sales : orders)} />;
  // A running day is partial by nature and says so itself; only an old remembered answer needs the basi chip.
  const stale = sales.status.state === 'stale' ? sales.status : NORMAL;
  const yo = numberOf(ySales);
  const yn = numberOf(yOrders);
  const last = d01.days ? lastOrderOf(d01.days) : null;
  return (
    <DataState status={stale}>
      <TodayView
        model={{
          omzet: omzetFmt(omzet),
          orders: d01.days ? `${count(n, 'transaksi')}, ${d01.days.filter((d) => d.firstOrderAt !== null).length} depot` : count(n, 'transaksi'),
          at: clock,
          zero: d01.days ? zeroOrderDepots(d01.days, run.now).map((d) => ({ name: names.get(d.depotId) ?? `Depot ${d.code ?? d.depotId.slice(0, 8)}`, usual: usualText(d.usualFirstOrderTime as string) })) : undefined,
          compare: yo === null || yn === null ? 'Pembanding: jam yang sama kemarin belum terbaca' : `Pembanding: jam yang sama kemarin ${omzetFmt(yo)}, ${count(yn, 'transaksi')}`,
          last: d01.days ? (last === null ? 'Penjualan hari ini. Belum ada pesanan masuk.' : `Penjualan hari ini. Pesanan terakhir masuk ${hhmm(last)} WIB.`) : undefined,
        }}
      />
    </DataState>
  );
}

/** A year before `day`, same calendar date (29 Feb falls back to 28 Feb). */
const yearBefore = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const back = new Date(Date.UTC(y - 1, m - 1, d));
  return back.getUTCMonth() === m - 1 ? back.toISOString().slice(0, 10) : `${y - 1}-${String(m).padStart(2, '0')}-28`;
};

const noNumber = (question: string, label: string, v: View<Answer>) => <KpiCard question={question} label={label} status={missing(v)} />;

export async function OmzetCard({ run }: Props) {
  const day = yesterdayOf(run.now);
  const w = windowOf(run);
  const [cur, past, tg, week, badge, days, notes] = await Promise.all([readSplit(run, 'P-01', day), readSplit(run, 'P-01', addDays(day, -7)), readTargets(run, 'T-01', day), readWeek(run, 'P-01', day), incompleteBadge(run), readDays(run, 'P-01', w.from, w.today), readNotes(run, day, day)]);
  const mine = await scopeIds(run, day);
  const question = Q.omzet;
  const label = `Omzet, ${dayLabel(day)}`;
  if (!cur.split) return noNumber(question, label, cur.view);
  const vs = vsTarget(cur.split.byDepot, tg.byDepot, day);
  // Only an ACARA note changes a figure; without the notes or the weeks behind it nothing is adjusted.
  const calm = days.rows && notes ? withoutSpike(days.rows, visibleNotes(notes, mine), day) : null;
  const fullTarget = vs && vs.used === vs.of ? vs.target : null;
  return (
    <KpiCard
      {...targetCard({
        question,
        label,
        badge,
        extra: calm ? [{ label: 'Tanpa lonjakan acara', value: omzetFmt(calm.total), note: fullTarget ? `${percent((calm.total / fullTarget) * 100)} target` : undefined }] : [],
        status: cur.view.status,
        fmt: omzetFmt,
        value: cur.split.total,
        target: vs && vs.used === vs.of ? vs.target : null,
        partialTarget: vs ? `Hanya ${vs.used} dari ${vs.of} depot punya target` : 'Target belum tersedia',
        pastLabel: lastWeekLabel(weekdayName(day), addDays(day, -7)),
        past: past.split?.total ?? null,
        trend: week,
        source: sourceLine('P-01, T-01', day, at(cur.view, run)),
      })}
    />
  );
}

export async function PesananCard({ run }: Props) {
  const day = yesterdayOf(run.now);
  const [cur, past, tg, badge] = await Promise.all([readSplit(run, 'P-04', day), readSplit(run, 'P-04', addDays(day, -7)), readTargets(run, 'T-03', day), incompleteBadge(run)]);
  const question = Q.pesanan;
  const label = `Pesanan, ${dayLabel(day)}`;
  if (!cur.split) return noNumber(question, label, cur.view);
  const vs = vsTarget(cur.split.byDepot, tg.byDepot, day);
  const med = median([...cur.split.byDepot.values()]);
  return (
    <KpiCard
      {...targetCard({
        question,
        label,
        badge,
        status: cur.view.status,
        fmt: pesananFmt,
        value: cur.split.total,
        target: vs && vs.used === vs.of ? vs.target : null,
        partialTarget: vs ? `Hanya ${vs.used} dari ${vs.of} depot punya target` : 'Target belum tersedia',
        pastLabel: lastWeekLabel(weekdayName(day), addDays(day, -7)),
        past: past.split?.total ?? null,
        extra: med === null ? [] : [{ label: 'Median depot', value: `${count(Math.round(med), 'pesanan')} per depot` }],
        source: sourceLine('P-04, T-03', day, at(cur.view, run)),
      })}
    />
  );
}

export async function GalonCard({ run }: Props) {
  const day = yesterdayOf(run.now);
  const lastYear = yearBefore(day);
  const [cur, past, before, tg, badge] = await Promise.all([readSplit(run, 'G-01', day), readSplit(run, 'G-01', addDays(day, -7)), readSplit(run, 'G-01', lastYear), readTargets(run, 'T-02', day), incompleteBadge(run)]);
  const question = Q.galon;
  const label = `Galon, ${dayLabel(day)}`;
  if (!cur.split) return noNumber(question, label, cur.view);
  const vs = vsTarget(cur.split.byDepot, tg.byDepot, day);
  // Only the depots in both answers: a depot that did not exist a year ago would otherwise read as growth.
  const both = before.split ? [...cur.split.byDepot].filter(([id]) => before.split?.byDepot.has(id)) : [];
  const now = both.reduce((s, [, v]) => s + v, 0);
  const then = both.reduce((s, [id]) => s + (before.split?.byDepot.get(id) ?? 0), 0);
  const year = Number(lastYear.slice(0, 4));
  return (
    <KpiCard
      {...targetCard({
        question,
        label,
        badge,
        status: cur.view.status,
        fmt: galonFmt,
        value: cur.split.total,
        target: vs && vs.used === vs.of ? vs.target : null,
        partialTarget: vs ? `Hanya ${vs.used} dari ${vs.of} depot punya target` : 'Target belum tersedia',
        pastLabel: lastWeekLabel(weekdayName(day), addDays(day, -7)),
        past: past.split?.total ?? null,
        extra: both.length === 0 ? [] : [{ label: `${dayMonth(lastYear)} ${year}, depot sebanding`, value: galonFmt(then), note: change(now, then) ?? undefined }],
        source: sourceLine('G-01, T-02', day, at(cur.view, run)),
      })}
    />
  );
}

const orang = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString('id-ID', { maximumFractionDigits: 1 })} orang`;

/**
 * "Berapa pelanggan baru kemarin?": C-01 for yesterday ("angka sementara"), the daily target (T-04 over the days of the
 * month; HYDROMART holds T-04 until the month is closed, so it is often missing: then none is shown), the average of the
 * last 7 days from ONE call over the range (never an average of daily answers) and the official figure of last month.
 */
export async function PelangganCard({ run }: Props) {
  const day = yesterdayOf(run.now);
  const today = wibDate(run.now);
  const lastMonth = addDays(`${today.slice(0, 7)}-01`, -1);
  const official = Number(today.slice(8)) >= 8;
  const [yd, week, tg, month, badge] = await Promise.all([readPeopleDays(run, day), readPeopleDays(run, addDays(day, -6), day), readPeopleTarget(run, day), official ? readPeople(run, lastMonth) : Promise.resolve(null), incompleteBadge(run)]);
  const n = numberOf(yd);
  const label = `Pelanggan baru, ${dayLabel(day)} (angka sementara)`;
  const w = numberOf(week);
  const m = month ? numberOf(month) : null;
  const held = (v: View<Answer> | null) => (v?.status.state === 'hidden' ? 'ditahan, kurang dari 3 orang' : 'belum terbaca');
  // The delta against yesterday only when both answers are ok (a held or unread one gives none).
  const delta = n !== null && w !== null ? Math.round(n - w / 7) : 0;
  const extra = [
    { label: 'Rata-rata 7 hari', value: w === null ? held(week) : orang(w / 7), note: delta === 0 ? undefined : `${delta > 0 ? '+' : String.fromCharCode(0x2212)}${Math.abs(delta)} orang` },
    { label: 'Bulan lalu (resmi)', value: !official ? 'belum resmi' : m === null ? held(month) : count(m, 'orang'), note: official ? undefined : 'dijawab mulai tanggal 8' },
  ];
  if (n === null) return <KpiCard question={Q.pelanggan} label={label} status={missing(yd)} />;
  return (
    <KpiCard
      {...targetCard({
        question: Q.pelanggan,
        label,
        status: yd.status,
        fmt: orang,
        value: n,
        target: tg.target === null ? null : dailyTarget(tg.target, day),
        // HYDROMART answers T-04 only for a closed month: while it does not, its own reason stands here, nothing is computed around it.
        partialTarget: (tg.view.status as { reason?: string }).reason ?? 'Target belum tersedia',
        extra,
        badge,
        source: `Aplikasi Ops HYDROMART (C-01, T-04), ${dayLabel(day)}. Data per ${at(yd, run)}.`,
      })}
    />
  );
}

export async function KasCard({ run, session }: Props & { session: Session }) {
  const day = yesterdayOf(run.now);
  const [cash, week, inbox] = await Promise.all([readCash(run, day), readCashWeek(run, day), readInbox(run, session)]);
  const question = Q.kas;
  const label = `Kas tunai, ${dayLabel(day)}`;
  if (!cash.cash?.total) return <KpiCard question={question} label={label} status={cash.view.status.state === 'normal' ? { state: 'empty', reason: 'Salah satu sumber kas belum terbaca. Ini bukan nol.' } : cash.view.status} />;
  // Only an open cash flag of yesterday on a depot that came up short explains the shortfall; unreadable flags explain nothing.
  const short = new Set([...cash.cash.byDepot].filter(([, c]) => c.shortfall > 0).map(([id]) => id));
  const explained = Array.isArray(inbox.flags) && shortfallExplained(inbox.flags, day, short, true);
  return (
    <KpiCard
      {...cashCard({
        question,
        label,
        status: cash.view.status,
        cash: cash.cash.total,
        shortDepots: short.size,
        explained,
        trend: week.map((c) => (c ? c.shortfall : null)),
        source: sourceLine('U-04, U-05', day, at(cash.view, run)),
      })}
    />
  );
}

/** "Depot mana yang di atas dan di bawah target?": percent of the daily target, and the gap in rupiah. */
export async function RankBlock({ run }: Props) {
  const day = yesterdayOf(run.now);
  const [omzet, tg, scope, d01, { holds }] = await Promise.all([readSplit(run, 'P-01', day), readTargets(run, 'T-01', day), readScope(run, day), readDepotDay(run, day), readHolds(run)]);
  if (!omzet.split) return <CardState title={Q.rank} status={missing(omzet.view)} />;
  if (!tg.view.data) return <CardState title={Q.rank} status={missing(tg.view, 'Target omzet belum terbaca. Ini bukan nol.')} />;
  // A depot that has not closed yesterday is left out, with its name under the ranking.
  const open = new Set(d01.days ? completeness(d01.days).open : []);
  const model = {
    ...rankVsTarget(scope.depots.filter((d) => !open.has(d.depotId)), omzet.split.byDepot, tg.byDepot, day),
    incomplete: scope.depots.filter((d) => open.has(d.depotId)).map((d) => d.name),
    // Q-02: a depot on hold says so under its bar.
    notes: Object.fromEntries([...(holds ?? [])].map(([id]) => [id, 'quality hold'])),
  };
  return <RankView model={model} source={`${SOURCE}, ${dayLabel(day)}. Data per ${at(omzet.view, run)}. Target harian = target bulanan dibagi jumlah hari bulan itu.`} />;
}

/** "Jam berapa depot paling ramai?": gallons by weekday and hour, the last 4 weeks, all depots in scope. */
export async function HeatBlock({ run }: Props) {
  const { view, heat } = await readHeat(run, yesterdayOf(run.now));
  if (!heat) return <CardState title={Q.heat} status={missing(view, 'Jumlah galon per jam belum terbaca. Ini bukan nol.')} />;
  return <HeatView values={heat} />;
}

/** "Apakah stok dan uji lab aman?": tutup galon with the least cover, and the lab tests that failed, are on hold or fall due within 7 days. */
export async function StockLabBlock({ run, session }: Props & { session: Session }) {
  const day = yesterdayOf(run.now);
  const [stock, lab, { holds }, scope, inbox, pending] = await Promise.all([readStock(run), readLab(run), readHolds(run), readScope(run, day), readInbox(run, session), readPending(run)]);
  // An open decision about a lab retest of a depot (an AI item or a HYDROMART one) is what "menunggu persetujuan" says.
  const retest = LAB_RETEST_TITLE;
  const waiting = new Set<string>([
    ...(inbox.ai === 'failed' ? [] : inbox.ai.filter((i) => i.depotId && retest.test(i.title)).map((i) => i.depotId as string)),
    ...(pending.data?.queues ?? []).flatMap((q) => (q.items ?? []).filter((i) => i.depotId && retest.test(i.title)).map((i) => i.depotId as string)),
  ]);
  const tutup = tutupTable(scope.depots, stock.stock);
  const stale = stock.view.status.state === 'stale' ? stock.view.status.label : undefined;
  const lt = lab.lab ? labTable(scope.depots.filter((d) => lab.lab?.has(d.depotId)).map((d) => labSummary(d.depotId, d.name, lab.lab?.get(d.depotId) ?? [])), new Set(holds?.keys() ?? []), waiting, wibDate(run.now)) : null;
  return (
    <StockLabView
      tutup={{
        status: tutup.rows.length === 0 && tutup.others === 0 && tutup.unread === 0 ? missing(stock.view, 'Stok tutup galon belum terbaca. Ini bukan nol.') : undefined,
        rows: tutup.rows,
        others: tutup.others,
        unread: tutup.unread,
        caption: `Gudang depot.${stock.view.asOf === null ? '' : ` ${stale ?? `Data per ${at(stock.view, run)}`}.`}`,
        stale,
        calm: stock.view.remembered,
      }}
      lab={{
        status: lt ? undefined : missing(lab.view, 'Uji lab air belum terbaca. Ini bukan nol.'),
        rows: lt?.rows ?? [],
        others: lt?.others ?? { count: 0, next: null },
        untested: lt?.untested ?? 0,
        calm: lab.view.remembered,
        caption: `Catatan uji lab HQ.${lab.view.asOf === null ? '' : ` Data per ${at(lab.view, run)}.`}`,
      }}
    />
  );
}

/** The Asisten's question box; Mati while its key is not set. A role the assistant is not for sees no box. */
export async function AskBlock({ session, depot }: { session: Pick<Session, 'role'>; depot?: string }) {
  const assistant = ASSISTANTS.supervisor;
  if (!assistant.roles.includes(session.role)) return null;
  return <AskView ready={await assistantKeyReady(assistant)} depot={depot} />;
}

/** "Bagaimana omzet harian <bulan> dibanding target?": the month so far (today dotted), the daily target, and HQ's notes. */
export async function ChartBlock({ run, session }: Props & { session: Session }) {
  const w = windowOf(run);
  const title = Q.chart(monthLabel(w.today));
  const day = yesterdayOf(run.now);
  const [days, tg, notes, team, mine, today] = await Promise.all([readDays(run, 'P-01', w.from, w.today), readTargets(run, 'T-01', w.today), readNotes(run, w.first, w.today), readTeam(run, session), scopeIds(run, day), readDepotDay(run, w.today)]);
  if (!days.rows) return <CardState title={title} status={missing(days.view)} />;
  const { days: series, target } = monthChart(days.rows, w.today, tg.total);
  const last = series.length - 1;
  const names = await depotNames(run, day);
  const open = today.days ? completeness(today.days).open.map((id) => names.get(id) ?? id.slice(0, 8)) : null;
  const marks = visibleNotes(notes ?? [], mine).slice(-3).map((n) => ({ at: Number(n.date.slice(8)) - 1, date: dayMonth(n.date), text: n.text }));
  return (
    <ChartView
      title={title}
      link={team.kind === 'ok' ? { label: 'Catatan grafik', href: '/ringkasan/catatan' } : undefined}
      note={notes === null ? 'Catatan grafik belum bisa dibaca' : target === null ? 'Target omzet belum tersedia, garis target tidak digambar' : undefined}
      model={{
        values: series.map((d) => d.value),
        target,
        partialLast: series[last]?.value !== null,
        partialLabel: `${dayMonth(w.today)} belum lengkap`,
        labels: series.map((d) => dayMonth(d.date)),
        marks,
        targetLabel: target === null ? '' : `target ${rupiahKira(target)}/hari`,
        gapLabel: (g) => rupiahKira(g, true),
      }}
      summary={chartSummary(series, target, open)}
      caption={`${SOURCE.replace('Sumber: ', '')}, 1 s.d. ${dayMonth(w.today)}, juta rupiah per hari.${target === null ? '' : ` Garis putus-putus: target ${rupiahKira(target)} per hari.`} Hari ini belum lengkap. Hari yang tidak terbaca dibiarkan kosong, bukan nol. Data per ${at(days.view, run)}.`}
    />
  );
}

/** "Bagaimana tren tiap depot 14 hari terakhir?": omzet as percent of each depot's own daily target, one small chart each. */
export async function TrendBlock({ run }: Props) {
  const w = windowOf(run);
  const day = yesterdayOf(run.now);
  const dates = [addDays(day, -13), day];
  const [days, scope, today, yesterday, notes, { holds }, ...targets] = await Promise.all([
    readDays(run, 'P-01', w.from, w.today),
    readScope(run, day),
    readDepotDay(run, w.today),
    readDepotDay(run, day),
    readNotes(run, day, day),
    readHolds(run),
    ...dates.map((d) => readTargets(run, 'T-01', d)),
  ]);
  if (!days.rows) return <CardState title={Q.trend} status={missing(days.view)} />;
  const mine = new Set(scope.depots.map((d) => d.depotId));
  const byMonth = new Map(dates.map((d, i) => [d.slice(0, 7), (targets[i] as { byDepot: Map<string, number | null> }).byDepot]));
  const open = new Set(yesterday.days ? completeness(yesterday.days).open : []);
  const zero = new Set((today.days ? zeroOrderDepots(today.days, run.now) : []).map((d) => d.depotId));
  const trend = depotTrend(days.rows, day, scope.depots, (d) => byMonth.get(d.slice(0, 7)) ?? new Map());
  const items = trend.map((t) => {
    const note = visibleNotes(notes ?? [], mine).find((n) => n.kind === 'ACARA' && (n.depotId === t.depotId || n.depotId === null));
    const incomplete = open.has(t.depotId);
    const hold = holds?.get(t.depotId);
    const extra = [hold ? `quality hold sejak ${holdDay(hold)}` : null, zero.has(t.depotId) ? `0 transaksi hari ini s.d. ${hhmm(run.now)}` : null, note ? `catatan acara: ${note.text}` : null].filter(Boolean).join(', ');
    return {
      name: t.name,
      points: incomplete ? [...t.points.slice(0, -1), null] : t.points,
      // Ink, with the percent in bold; only "kemarin belum lengkap" is amber.
      strong: incomplete || t.last === null ? undefined : percent(t.last),
      last: `${incomplete ? 'kemarin belum lengkap' : t.last === null ? 'belum ada angka kemarin' : 'kemarin'}${extra ? `, ${extra}` : ''}`,
      below: incomplete,
    };
  });
  return <TrendView items={items} caption={`Omzet sebagai persen target harian tiap depot, ${dayMonth(dates[0] as string)} s.d. ${dayMonth(day)}. Pita biru: 90 s.d. 110% target. ${SOURCE}. Data per ${at(days.view, run)}.`} />;
}
