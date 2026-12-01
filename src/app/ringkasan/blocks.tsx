// AK-4a: the live blocks of Ringkasan. Each is a server component that reads what it needs (shared per page
// through Run.memo), builds a view model (lib/ringkasan, cards.ts) and hands it to the presentational view. Each
// sits in its own Suspense (the body), and a read that failed, is held or is denied is that block's state: never a
// crash, and never a 0 that was not read.
import { assistantKeyReady, ASSISTANTS } from '@/lib/assistants/registry';
import { KpiCard } from '@/components/cards';
import { DataState, NORMAL, type DataStatus } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { RULE } from '@/lib/agents/labels';
import { addDays, change, count, dayLabel, dayMonth, monthLabel, tanggalHeader, wibClock, wibDate, waktuPendek, weekdayName } from '@/lib/read/format';
import { yesterdayOf, type Run } from '@/lib/read/load';
import { staleLabel, STALE_AFTER_MS, type View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';
import { QUEUES, webLink } from '@/app/screens';
import { median, networkSentence, orderDecisions, rankVsTarget, shortfallExplained, vsTarget, type AiDecision, type HdDecision } from '@/lib/ringkasan/model';
import { readInbox } from '@/lib/ringkasan/inbox';
import { numberOf, readCash, readCashWeek, readPeople, readPeopleTarget, readPending, readScope, readSplit, readTargets, readTotal, readWeek, settledMonth } from '@/lib/ringkasan/reads';

import { cashCard, galonFmt, lastWeekLabel, omzetFmt, pesananFmt, sourceLine, targetCard } from './cards';
import { Q } from './questions';
import { AlertsView, AskView, CardState, Counters, DataBar, DecisionsView, RankView, Sentence, TodayView, type AlertRow, type DecisionRow } from './views';

type Props = { run: Run };
type WithSession = Props & { session: Session; webOrigin: string };

const SOURCE = 'Sumber: Aplikasi Ops HYDROMART';
const at = (v: { asOf: number | null }, run: Run) => wibClock(v.asOf ?? run.now);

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
  await Promise.all([readSplit(run, 'P-01', day), readScope(run, day)]);
  // Nothing read: no "data per" time to claim, and the clock is not one.
  if (run.asOfs.length === 0) return <DataBar stale label="Data belum terbaca" />;
  const readAt = run.dataAt;
  const stale = run.now - readAt >= STALE_AFTER_MS;
  return <DataBar stale={stale} label={stale ? staleLabel(readAt, run.now) : `Data per ${wibClock(readAt)}, ${tanggalHeader(run.now)}`} />;
}

/** "Perlu keputusan" and "Peringatan": a count that cannot be read is a dash, never 0. */
export async function CountersBlock({ run, session }: Props & { session: Session }) {
  const [inbox, pending] = await Promise.all([readInbox(run, session), readPending(run)]);
  const queues = pending.data?.queues ?? null;
  const hd = queues && queues.every((q) => q.count !== null && !q.error) ? queues.reduce((s, q) => s + (q.count ?? 0), 0) : null;
  const ai = inbox.ai === 'failed' ? null : inbox.ai.length;
  return (
    <Counters
      items={[
        { value: ai === null || hd === null ? null : ai + hd, label: 'Perlu keputusan' },
        { value: typeof inbox.flagCount === 'number' ? inbox.flagCount : null, label: 'Peringatan', warn: true },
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
  const hd: HdDecision[] = [];
  // Denied, held or down: that state is shown (with "Minta akses" where it applies), not only a line of text.
  if (!pending.data) states.push(pending.status);
  else {
    for (const q of pending.data.queues) {
      if (q.error || q.count === null) notes.push(`Antrean ${QUEUES[q.key] ?? q.key} belum bisa dibaca`);
      else if (q.count > 0 && webLink(webOrigin, q.href)) hd.push({ kind: 'hd', key: q.key, count: q.count, oldestAt: q.oldestAt ? Date.parse(q.oldestAt) : null, href: webLink(webOrigin, q.href) as string });
    }
  }
  const rows: DecisionRow[] = orderDecisions(ai, hd).map((d) =>
    d.kind === 'ai'
      ? { key: d.id, title: d.title, body: d.overdue ? 'Lewat jatuh tempo.' : undefined, meta: d.meta, action: { label: 'Periksa di inbox', href: d.href } }
      : {
          key: d.key,
          title: `${count(d.count, 'permintaan')} ${QUEUES[d.key] ?? d.key}`,
          body: d.oldestAt ? `Yang paling lama diajukan ${dayMonth(wibDate(d.oldestAt))}.` : undefined,
          meta: `${SOURCE} · data per ${at(pending, run)}`,
          action: { label: 'Setujui di HYDROMART', href: d.href },
        },
  );
  return <DecisionsView rows={rows} notes={notes} states={states} />;
}

/** "Apa yang perlu ditindaklanjuti?": one card per open Keuangan flag. Nothing to show, nothing rendered. */
export async function FollowUpBlock({ run, session }: Props & { session: Session }) {
  const { flags } = await readInbox(run, session);
  if (flags === 'none' || (Array.isArray(flags) && flags.length === 0)) return null;
  const rows: AlertRow[] =
    flags === 'failed'
      ? []
      : flags.map((f) => ({
          key: f.id,
          title: RULE[f.rule] ?? f.rule,
          body: `Periode ${f.period}. ${f.severity === 'HIGH' ? 'Prioritas tinggi.' : 'Prioritas sedang.'}`,
          source: `Sumber: tanda Keuangan, dibuka ${waktuPendek(f.createdAt)}`,
          action: { label: 'Buka di Inbox', href: '/inbox' },
        }));
  return <AlertsView rows={rows} note={flags === 'failed' ? 'Tanda Keuangan belum bisa dibaca' : undefined} />;
}

/** Today so far, always "belum lengkap". */
export async function TodayBlock({ run }: Props) {
  const today = wibDate(run.now);
  const [sales, orders] = await Promise.all([readTotal(run, 'P-01', today), readTotal(run, 'P-04', today)]);
  const omzet = numberOf(sales);
  const n = numberOf(orders);
  const clock = wibClock(sales.asOf ?? run.now);
  if (omzet === null || n === null) return <CardState title={Q.today(clock.replace(' WIB', ''))} status={missing(omzet === null ? sales : orders)} />;
  // A running day is partial by nature and says so itself; only an old remembered answer needs the basi chip.
  const stale = sales.status.state === 'stale' ? sales.status : NORMAL;
  return (
    <DataState status={stale}>
      <TodayView model={{ omzet: omzetFmt(omzet), orders: count(n, 'transaksi'), at: clock }} />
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
  const [cur, past, tg, week] = await Promise.all([readSplit(run, 'P-01', day), readSplit(run, 'P-01', addDays(day, -7)), readTargets(run, 'T-01', day), readWeek(run, 'P-01', day)]);
  const question = Q.omzet;
  const label = `Omzet, ${dayLabel(day)}`;
  if (!cur.split) return noNumber(question, label, cur.view);
  const vs = vsTarget(cur.split.byDepot, tg.byDepot, day);
  return (
    <KpiCard
      {...targetCard({
        question,
        label,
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
  const [cur, past, tg] = await Promise.all([readSplit(run, 'P-04', day), readSplit(run, 'P-04', addDays(day, -7)), readTargets(run, 'T-03', day)]);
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
  const [cur, past, before, tg] = await Promise.all([readSplit(run, 'G-01', day), readSplit(run, 'G-01', addDays(day, -7)), readSplit(run, 'G-01', lastYear), readTargets(run, 'T-02', day)]);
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

/** Pelanggan baru of the last closed month (answered from the 8th), against that month's target. */
export async function PelangganCard({ run }: Props) {
  const month = settledMonth(run);
  const [people, tg] = await Promise.all([readPeople(run, month), readPeopleTarget(run, month)]);
  const n = numberOf(people);
  const label = `Pelanggan baru, ${monthLabel(month)}`;
  const status = n === null ? missing(people) : people.status;
  return (
    <KpiCard
      {...(n === null
        ? { question: Q.pelanggan, label, status }
        : targetCard({
            question: Q.pelanggan,
            label,
            status,
            fmt: (v) => count(v, 'orang'),
            value: n,
            target: tg.target,
            partialTarget: 'Target belum tersedia',
            source: `Aplikasi Ops HYDROMART (C-01, T-04), ${monthLabel(month)}. Data per ${at(people, run)}.`,
          }))}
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
  const [omzet, tg, scope] = await Promise.all([readSplit(run, 'P-01', day), readTargets(run, 'T-01', day), readScope(run, day)]);
  if (!omzet.split) return <CardState title={Q.rank} status={missing(omzet.view)} />;
  if (!tg.view.data) return <CardState title={Q.rank} status={missing(tg.view, 'Target omzet belum terbaca. Ini bukan nol.')} />;
  const model = rankVsTarget(scope.depots, omzet.split.byDepot, tg.byDepot, day);
  return <RankView model={model} source={`${SOURCE}, ${dayLabel(day)}. Data per ${at(omzet.view, run)}. Target harian = target bulanan dibagi jumlah hari bulan itu.`} />;
}

/** The Asisten's question box; Mati while its key is not set. A role the assistant is not for sees no box. */
export async function AskBlock({ session, depot }: { session: Pick<Session, 'role'>; depot?: string }) {
  const assistant = ASSISTANTS.supervisor;
  if (!assistant.roles.includes(session.role)) return null;
  return <AskView ready={await assistantKeyReady(assistant)} depot={depot} />;
}
