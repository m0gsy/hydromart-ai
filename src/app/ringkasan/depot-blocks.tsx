// AK-4a: the blocks of one depot's page (Desain Akrab pages 9 and 10). They share the reads of Ringkasan
// (lib/ringkasan/reads.ts), narrowed to one depot, and the same views.
import type { DataStatus } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { count, dayLabel, waktuPendek, wibClock, wibDate } from '@/lib/read/format';
import { yesterdayOf, type Run } from '@/lib/read/load';
import type { View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';
import { rankVsTarget } from '@/lib/ringkasan/model';
import { readInbox } from '@/lib/ringkasan/inbox';
import { readHolds, readLab, readPending, readRunningDepots, readSplit, readStock, readStopped, readTargets } from '@/lib/ringkasan/reads';
import { depotLab, depotStock, holdDay, HOLD_REASON } from '@/lib/ringkasan/stock-model';
import { orderDecisions, type AiDecision } from '@/lib/ringkasan/model';

import { hdDecisions, hdRow } from './decide';
import { Q } from './questions';
import { DepotStockLabView, StoppedView } from './stock-views';
import { CardState, DecisionsView, RankView, type DecisionRow } from './views';

type P = { run: Run; id: string };

const at = (v: { asOf: number | null }, run: Run) => wibClock(v.asOf ?? run.now);
const missing = (v: View<Answer>, why: string): DataStatus => (v.status.state === 'normal' || v.status.state === 'stale' || v.status.state === 'partial' ? { state: 'empty', reason: why } : v.status);

const sopUrl = (): string | null => {
  const u = process.env.QUALITY_HOLD_SOP_URL;
  return u && URL.canParse(u) && new URL(u).protocol === 'https:' ? u : null;
};

/** What waits for a decision about this depot: AI items (Keuangan flags carry a depotId) and HYDROMART items of the depot, then the note that sales go on during a hold. Omitted when there is nothing. */
export async function DecideBlock({ run, session, id, webOrigin }: P & { session: Session; webOrigin: string }) {
  const [inbox, pending, { holds }, orders] = await Promise.all([readInbox(run, session), readPending(run), readHolds(run), readSplit(run, 'P-04', wibDate(run.now))]);
  const notes: string[] = [];
  const ai: AiDecision[] = [];
  if (inbox.ai === 'failed') notes.push('Inbox AI belum bisa dibaca');
  else {
    for (const i of inbox.ai) {
      if (i.depotId === id) ai.push({ kind: 'ai', id: `${i.kind}:${i.id}`, title: i.title, meta: `Diajukan ${waktuPendek(i.createdAt)} · jatuh tempo ${waktuPendek(i.dueAt)}`, dueAt: i.dueAt.getTime(), overdue: i.overdue, href: '/inbox' });
    }
  }
  // Only items that name this depot: a queue-wide row has no depot and belongs on Ringkasan.
  const hd = hdDecisions(pending, webOrigin).hd.filter((d) => d.item?.depotId === id);
  const rows: DecisionRow[] = orderDecisions(ai, hd).map((d) =>
    d.kind === 'ai' ? { key: d.id, title: d.title, body: d.overdue ? 'Lewat jatuh tempo.' : undefined, meta: d.meta, action: { label: 'Periksa di inbox', href: d.href } } : hdRow(d, at(pending, run)),
  );
  // A depot on hold still sells at its counter: said while Q-02 says "hold" and P-04 shows sales today.
  const hold = holds?.get(id);
  const today = orders.split?.byDepot.get(id);
  if (hold && typeof today === 'number' && today > 0) {
    const sop = sopUrl();
    rows.push({
      key: 'hold-sales',
      title: 'Penjualan langsung di depot tetap berjalan selama quality hold',
      body: `${HOLD_REASON[hold.reasonCode] ?? HOLD_REASON.OTHER}, quality hold sejak ${holdDay(hold)}, tetapi transaksi di depot masih tercatat hari ini (${count(today, 'transaksi')}). Pastikan SOP quality hold mengizinkannya.`,
      meta: `Sumber: status depot dan penjualan hari ini. Data per ${at(orders.view, run)}.`,
      action: sop ? { label: 'Buka SOP quality hold', href: sop } : undefined,
    });
  }
  return rows.length === 0 && notes.length === 0 ? null : <DecisionsView depot rows={rows} notes={notes} />;
}

/** "Di mana posisi depot ini di jaringan?": the league against the daily target with this depot marked. */
export async function RankBlock({ run, id }: P) {
  const day = yesterdayOf(run.now);
  const [omzet, tg, depots, { holds }] = await Promise.all([readSplit(run, 'P-01', day), readTargets(run, 'T-01', day), readRunningDepots(run, day), readHolds(run)]);
  if (!omzet.split) return <CardState title={Q.rankDepot} status={missing(omzet.view, 'Jawaban tidak memuat angkanya. Ini bukan nol.')} />;
  if (!tg.view.data) return <CardState title={Q.rankDepot} status={missing(tg.view, 'Target omzet belum terbaca. Ini bukan nol.')} />;
  const hold = holds?.get(id);
  const model = { ...rankVsTarget(depots, omzet.split.byDepot, tg.byDepot, day), current: id, notes: hold ? { [id]: `quality hold sejak ${holdDay(hold)}` } : undefined };
  return <RankView model={model} source={`Sumber: Aplikasi Ops HYDROMART, ${dayLabel(day)}. Data per ${at(omzet.view, run)}. Target harian = target bulanan dibagi jumlah hari bulan itu.`} />;
}

/** "Apakah stok dan uji lab aman?" for this depot: its lab tests (Q-01) and its stock with the days it lasts (S-01, S-07). */
export async function StockLabBlock({ run, id }: P) {
  const [stock, lab] = await Promise.all([readStock(run), readLab(run)]);
  const mine = lab.lab?.get(id);
  const items = stock.stock.get(id);
  const calm = stock.view.remembered;
  return (
    <DepotStockLabView
      calm={calm}
      lab={{
        calm: lab.view.remembered,
        status: lab.lab ? undefined : missing(lab.view, 'Uji lab air belum terbaca. Ini bukan nol.'),
        rows: depotLab(mine ?? []),
        caption: `Catatan uji lab HQ.${lab.view.asOf === null ? '' : ` Data per ${at(lab.view, run)}.`}`,
      }}
      stock={{
        status: items ? undefined : missing(stock.view, 'Stok depot ini belum terbaca. Ini bukan nol.'),
        rows: depotStock(items),
        caption: `Gudang depot.${stock.view.asOf === null ? '' : ` ${stock.view.status.state === 'stale' ? stock.view.status.label : `Data per ${at(stock.view, run)}`}.`}`,
      }}
    />
  );
}

/** "Pelanggan rutin mana yang berhenti membeli?" (C-11): labels and gallons, never a name; held or not yet judged says the API's reason. */
export async function StoppedBlock({ run, id }: P) {
  const { view, stopped } = await readStopped(run, id);
  if (!stopped) return <CardState title={Q.stopped} status={missing(view, 'Pelanggan rutin yang berhenti belum terbaca. Ini bukan nol.')} />;
  return <StoppedView s={stopped} caption={`Nama dan nomor hanya di HYDROMART. Riwayat pesanan depot ini, 4 minggu sebelum dan sesudah tanggal itu.${view.asOf === null ? '' : ` Data per ${at(view, run)}.`}`} />;
}
