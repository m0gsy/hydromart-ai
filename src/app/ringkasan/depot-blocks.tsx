// AK-4a: the blocks of one depot's page (Desain Akrab pages 9 and 10). They share the reads of Ringkasan
// (lib/ringkasan/reads.ts), narrowed to one depot, and the same views.
import type { DataStatus } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { dayLabel, waktuPendek, wibClock } from '@/lib/read/format';
import { yesterdayOf, type Run } from '@/lib/read/load';
import type { View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';
import { rankVsTarget } from '@/lib/ringkasan/model';
import { readInbox } from '@/lib/ringkasan/inbox';
import { readScope, readSplit, readTargets } from '@/lib/ringkasan/reads';

import { Q } from './questions';
import { CardState, DecisionsView, RankView, type DecisionRow } from './views';

type P = { run: Run; id: string };

const at = (v: { asOf: number | null }, run: Run) => wibClock(v.asOf ?? run.now);
const missing = (v: View<Answer>, why: string): DataStatus => (v.status.state === 'normal' || v.status.state === 'stale' || v.status.state === 'partial' ? { state: 'empty', reason: why } : v.status);

/** AI inbox items tied to this depot (Keuangan flags carry a depotId); omitted when there are none. */
export async function DecideBlock({ run, session, id }: P & { session: Session }) {
  const { ai } = await readInbox(run, session);
  if (ai === 'failed') return <DecisionsView depot rows={[]} notes={['Inbox AI belum bisa dibaca']} />;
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
  return rows.length === 0 ? null : <DecisionsView depot rows={rows} />;
}

/** "Di mana posisi depot ini di jaringan?": the league against the daily target with this depot marked. */
export async function RankBlock({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const [omzet, tg, scope] = await Promise.all([readSplit(run, 'P-01', day), readTargets(run, 'T-01', day), readScope(run, day)]);
  if (!omzet.split) return <CardState title={Q.rankDepot} status={missing(omzet.view, 'Jawaban tidak memuat angkanya. Ini bukan nol.')} />;
  if (!tg.view.data) return <CardState title={Q.rankDepot} status={missing(tg.view, 'Target omzet belum terbaca. Ini bukan nol.')} />;
  const model = { ...rankVsTarget(scope.depots, omzet.split.byDepot, tg.byDepot, day), current: id };
  return <RankView model={model} source={`Sumber: Aplikasi Ops HYDROMART, ${dayLabel(day)}. Data per ${at(omzet.view, run)}. Target harian = target bulanan dibagi jumlah hari bulan itu.`} />;
}
