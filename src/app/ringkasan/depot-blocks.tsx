// AK-4a: the blocks of one depot's page (Desain Akrab pages 9 and 10). They share the reads of Ringkasan
// (lib/ringkasan/reads.ts), narrowed to one depot, and the same views.
import { DataPanel, KpiCard } from '@/components/cards';
import type { DataStatus } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { addDays, dayLabel, dayMonth, waktuPendek, weekdayName, wibClock, wibDate } from '@/lib/read/format';
import { yesterdayOf, type Run } from '@/lib/read/load';
import type { View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';
import { depotSentence, median, rankVsTarget, vsTarget } from '@/lib/ringkasan/model';
import { readInbox } from '@/lib/ringkasan/inbox';
import { readCash, readScope, readSplit, readTargets } from '@/lib/ringkasan/reads';

import { cashCard, galonFmt, lastWeekLabel, omzetFmt, sourceLine, targetCard } from './cards';
import { DecisionsView, DepotHeader, RankView, Sentence, type DecisionRow } from './views';

type P = { run: Run; id: string };

const at = (v: { asOf: number | null }, run: Run) => wibClock(v.asOf ?? run.now);
const missing = (v: View<Answer>, why: string): DataStatus => (v.status.state === 'normal' || v.status.state === 'stale' || v.status.state === 'partial' ? { state: 'empty', reason: why } : v.status);
const NOT_THERE = 'Depot ini tidak ada di jawaban kemarin. Ini bukan nol.';
const CASH_FLAGS = ['REPEATED_SHORTFALL', 'LARGE_SHORTFALL'];

/** Name, code and, while the depot is on quality hold, since when. A database that does not answer shows no chip. */
export async function HeaderBlock({ run, id }: P) {
  const scope = await readScope(run, yesterdayOf(run.now));
  const depot = scope.depots.find((d) => d.depotId === id);
  const code = scope.view.data?.depots?.find((d) => d.depotId === id)?.code ?? null;
  const hold = depot ? await prisma.depotHoldState.findUnique({ where: { depotId: id }, select: { status: true, changedAt: true } }).catch(() => null) : null;
  return <DepotHeader name={depot?.name ?? 'Depot'} code={code} holdSince={hold?.status === 'ACTIVE' ? dayMonth(wibDate(hold.changedAt)) : null} />;
}

/** "Omzet kemarin RpX, Y% dari target." */
export async function SentenceBlock({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const [omzet, tg] = await Promise.all([readSplit(run, 'P-01', day), readTargets(run, 'T-01', day)]);
  if (!omzet.split) return <Sentence sentence={null} status={missing(omzet.view, NOT_THERE)} />;
  const mine = omzet.split.byDepot.get(id);
  if (mine === undefined) return <Sentence sentence={null} status={{ state: 'empty', reason: NOT_THERE }} />;
  return <Sentence sentence={depotSentence(mine, vsTarget(new Map([[id, mine]]), tg.byDepot, day))} />;
}

/** AI inbox items tied to this depot (Keuangan flags carry a depotId); omitted when there are none. */
export async function DecideBlock({ run, session, id }: P & { session: Session }) {
  const { ai } = await readInbox(run, session);
  const title = 'Apa yang perlu Anda putuskan untuk depot ini?';
  if (ai === 'failed') return <DecisionsView title={title} rows={[]} notes={['Inbox AI belum bisa dibaca']} />;
  const rows: DecisionRow[] = ai
    .filter((i) => i.depotId === id)
    .slice(0, 3)
    .map((i) => ({
      key: `${i.kind}:${i.id}`,
      title: i.title,
      body: i.overdue ? 'Lewat jatuh tempo.' : undefined,
      meta: `Diajukan ${waktuPendek(i.createdAt)} · jatuh tempo ${waktuPendek(i.dueAt)}`,
      action: { label: 'Periksa di inbox', href: '/inbox' },
    }));
  return rows.length === 0 ? null : <DecisionsView title={title} rows={rows} />;
}

/** The other depots' values: the "sebanding" median. */
const others = (m: ReadonlyMap<string, number>, id: string) => [...m].filter(([k]) => k !== id).map(([, v]) => v);

export async function OmzetCard({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const [cur, past, tg] = await Promise.all([readSplit(run, 'P-01', day), readSplit(run, 'P-01', addDays(day, -7)), readTargets(run, 'T-01', day)]);
  const question = 'Apakah omzet kemarin mencapai target?';
  const label = `Omzet, ${dayLabel(day)}`;
  const mine = cur.split?.byDepot.get(id);
  if (!cur.split || mine === undefined) return <KpiCard question={question} label={label} status={missing(cur.view, NOT_THERE)} />;
  const rest = others(cur.split.byDepot, id);
  const med = median(rest);
  return (
    <KpiCard
      {...targetCard({
        question,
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
        source: sourceLine('P-01, T-01', day, at(cur.view, run)),
      })}
    />
  );
}

export async function GalonCard({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const [cur, past, tg] = await Promise.all([readSplit(run, 'G-01', day), readSplit(run, 'G-01', addDays(day, -7)), readTargets(run, 'T-02', day)]);
  const question = 'Berapa galon terisi kemarin?';
  const label = `Galon, ${dayLabel(day)}`;
  const mine = cur.split?.byDepot.get(id);
  if (!cur.split || mine === undefined) return <KpiCard question={question} label={label} status={missing(cur.view, NOT_THERE)} />;
  const rest = others(cur.split.byDepot, id);
  const med = median(rest);
  return (
    <KpiCard
      {...targetCard({
        question,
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
        source: sourceLine('G-01, T-02', day, at(cur.view, run)),
      })}
    />
  );
}

export async function KasCard({ run, session, id }: P & { session: Session }) {
  const day = yesterdayOf(run.now);
  const [cash, inbox] = await Promise.all([readCash(run, day), readInbox(run, session)]);
  const question = 'Apakah kas kemarin disetor penuh?';
  const label = `Kas tunai, ${dayLabel(day)}`;
  const mine = cash.cash?.byDepot.get(id);
  if (!mine) return <KpiCard question={question} label={label} status={missing(cash.view, 'Kas depot ini belum terbaca. Ini bukan nol.')} />;
  const explained = Array.isArray(inbox.flags) ? inbox.flags.some((f) => f.depotId === id && CASH_FLAGS.includes(f.rule)) : null;
  // "Selisih 30 hari" waits for AI-AK6 (it needs a month of daily answers).
  return <KpiCard {...cashCard({ question, label, status: cash.view.status, cash: mine, explained, source: sourceLine('U-04, U-05', day, at(cash.view, run)) })} />;
}

/** "Di mana posisi depot ini di jaringan?": the league against the daily target with this depot marked. */
export async function RankBlock({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const [omzet, tg, scope] = await Promise.all([readSplit(run, 'P-01', day), readTargets(run, 'T-01', day), readScope(run, day)]);
  if (!omzet.split) return <DataPanel status={missing(omzet.view, 'Jawaban tidak memuat angkanya. Ini bukan nol.')} />;
  if (!tg.view.data) return <DataPanel status={missing(tg.view, 'Target omzet belum terbaca. Ini bukan nol.')} />;
  const model = { ...rankVsTarget(scope.depots, omzet.split.byDepot, tg.byDepot, day), current: id };
  return <RankView model={model} source={`Sumber: Aplikasi Ops HYDROMART, ${dayLabel(day)}. Data per ${at(omzet.view, run)}. Target harian = target bulanan dibagi jumlah hari bulan itu.`} />;
}
