// AI-AK6b: the stock, lab, hot-hours and stopped-customer cards of Ringkasan and the depot page (Desain Akrab pages 7 to 10),
// drawn from ready view models by the live blocks and the kit's samples alike.
import { DenseTable, type Column } from '@/components/cards';
import { HeatGrid } from '@/components/charts';
import { Chip, DataState, type DataStatus } from '@/components/data-state';
import { count, dayMonth } from '@/lib/read/format';
import { coverText, HEAT_DAYS, HEAT_HOURS, rate, sinceText, type DepotStockRow, type LabRow, type Stopped, type TutupRow } from '@/lib/ringkasan/stock-model';

import { Q } from './questions';
import { Card } from './views';

const warn = (text: string) => <span className="font-semibold text-attention-text">{text}</span>;
/** The figures that answer the question are bold, as in the PDF; amber only when they warn. */
const bold = (text: string) => <strong>{text}</strong>;

/** "Jam berapa depot paling ramai?": weekday by hour, one hue, with the caption of the PDF. */
export function HeatView({ values, caption }: { values: number[][]; caption?: string }) {
  return (
    <Card title={Q.heat}>
      <HeatGrid days={HEAT_DAYS} hours={HEAT_HOURS} values={values} unit="galon" />
      <p className="type-caption mt-2 text-label">{caption ?? Q.heatCaption}</p>
    </Card>
  );
}

/** One half of the stock and lab card: a heading, its table or the state that stands in for it, and its caption. */
function Half({ title, status, caption, note, children }: { title: string; status?: DataStatus; caption: string; /** Under the caption, in grey (a remembered answer's age). */ note?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="type-h3">{title}</h3>
      {status && status.state !== 'normal' && status.state !== 'stale' && status.state !== 'partial' ? <DataState status={status} /> : children}
      <p className="type-caption text-label">{caption}</p>
      {note}
    </div>
  );
}

const TUTUP: [Column, ...Column[]] = [
  { key: 'depot', label: 'Depot' },
  { key: 'stok', label: 'Stok tutup galon', numeric: true },
  { key: 'cover', label: 'Cukup untuk', numeric: true },
];
const LAB: [Column, ...Column[]] = [
  { key: 'depot', label: 'Depot' },
  { key: 'last', label: 'Uji lab terakhir' },
  { key: 'next', label: 'Berikutnya' },
];

export type TutupModel = { status?: DataStatus; rows: TutupRow[]; others: number; /** Depots whose cover could not be read: neither safe nor low. */ unread?: number; caption: string; /** "Data per 08.55 WIB, basi 35 menit": a remembered answer, said once under the table. */ stale?: string; /** A remembered answer raises no warning: no amber. */ calm?: boolean };
export type LabModel = { /** A remembered answer raises no warning. */ calm?: boolean; status?: DataStatus; rows: LabRow[]; others: { count: number; next: string | null }; untested: number; caption: string };

/** "Apakah stok dan uji lab aman?" on Ringkasan: the three depots with the least tutup galon, and the lab tests that need a look. */
export function StockLabView({ tutup, lab }: { tutup: TutupModel; lab: LabModel }) {
  const t = tutup;
  return (
    <Card title={Q.stock}>
      <div className="grid gap-8 @min-[64rem]:grid-cols-2">
        <Half title="Stok tutup galon" status={t.status} caption={t.caption} note={t.stale ? <Chip kind="plain">{t.stale}</Chip> : undefined}>
          <DenseTable
            columns={TUTUP}
            rows={[
              ...t.rows.map((r) => ({
                id: r.depotId,
                cells: {
                  depot: r.name,
                  stok: count(r.onHand, 'pcs'),
                  cover: r.coverDays === null ? (r.reason ?? 'belum terbaca') : r.low && !t.calm ? warn(coverText(r.coverDays)) : bold(coverText(r.coverDays)),
                },
              })),
              ...(t.others > 0 ? [{ id: 'others', cells: { depot: `${t.others} depot lainnya aman`, stok: '', cover: '' } }] : []),
              ...((t.unread ?? 0) > 0 ? [{ id: 'unread', cells: { depot: `${t.unread} depot belum terbaca`, stok: '', cover: '' } }] : []),
            ]}
          />
        </Half>
        <Half title="Uji lab air" status={lab.status} caption={lab.caption}>
          <DenseTable
            columns={LAB}
            rows={[
              ...lab.rows.map((r) => ({ id: r.depotId, cells: { depot: r.name, last: r.lastWarn && !lab.calm ? warn(r.last) : bold(r.last), next: r.next } })),
              ...(lab.others.count > 0 ? [{ id: 'others', cells: { depot: `${lab.others.count} depot lainnya`, last: bold('Lolos'), next: lab.others.next ? `Jatuh tempo berikutnya ${lab.others.next}` : '' } }] : []),
              ...(lab.untested > 0 ? [{ id: 'untested', cells: { depot: `${lab.untested} depot belum pernah diuji`, last: '', next: '' } }] : []),
            ]}
          />
        </Half>
      </div>
    </Card>
  );
}

const DEPOT_LAB: [Column, ...Column[]] = [
  { key: 'date', label: 'Tanggal' },
  { key: 'kind', label: 'Jenis uji' },
  { key: 'result', label: 'Hasil' },
  { key: 'lab', label: 'Laboratorium' },
  { key: 'due', label: 'Jatuh tempo' },
];
const DEPOT_STOCK: [Column, ...Column[]] = [
  { key: 'item', label: 'Barang' },
  { key: 'stock', label: 'Stok', numeric: true },
  { key: 'cover', label: 'Cukup untuk', numeric: true },
];
export type DepotLabRow = { kind: string; date: string; result: string; fail: boolean; lab: string; due: string };

/** The same question for one depot: its lab tests and its stock, as the PDF's two tables. */
export function DepotStockLabView({ lab, stock, calm = false }: { lab: { calm?: boolean; status?: DataStatus; rows: DepotLabRow[]; caption: string }; stock: { status?: DataStatus; rows: DepotStockRow[]; caption: string }; calm?: boolean }) {
  const down = (s?: DataStatus) => s !== undefined && s.state !== 'normal' && s.state !== 'stale' && s.state !== 'partial';
  return (
    <Card title={Q.stock}>
      <div className="flex flex-col gap-8">
        <Half title="Uji lab air" status={lab.status} caption={lab.caption}>
          {!down(lab.status) && lab.rows.length === 0 ? (
            <Chip kind="empty">Belum ada uji lab tercatat untuk depot ini</Chip>
          ) : (
            <DenseTable columns={DEPOT_LAB} rows={lab.rows.map((r, i) => ({ id: `${i}`, cells: { date: r.date, kind: r.kind, result: r.fail && !lab.calm ? warn(r.result) : r.result, lab: r.lab, due: r.due } }))} />
          )}
        </Half>
        <Half title="Stok barang" status={stock.status} caption={stock.caption}>
          {!down(stock.status) && stock.rows.length === 0 ? (
            <Chip kind="empty">Depot ini belum punya stok tercatat</Chip>
          ) : (
            <DenseTable columns={DEPOT_STOCK} rows={stock.rows.map((r) => ({ id: r.item, cells: { item: r.item, stock: r.stock, cover: r.low && !calm ? warn(r.cover) : r.cover } }))} />
          )}
        </Half>
      </div>
    </Card>
  );
}

const STOPPED = (since: string): [Column, ...Column[]] => [
  { key: 'who', label: 'Pelanggan' },
  { key: 'before', label: `Galon per minggu, sebelum ${dayMonth(since)}`, numeric: true },
  { key: 'after', label: `Sejak ${dayMonth(since)}`, numeric: true },
  { key: 'last', label: 'Pesanan terakhir', numeric: true },
];

/** "Pelanggan rutin mana yang berhenti membeli?": labels only, never a name; zero people is a real answer. */
export function StoppedView({ s, caption }: { s: Stopped; caption: string }) {
  return (
    <Card title={Q.stopped}>
      {s.rows.length === 0 ? (
        <p>Tidak ada pelanggan rutin yang berhenti membeli {sinceText(s)}.</p>
      ) : (
        <>
          <p className="mb-3">
            {count(s.people, 'pelanggan rutin')} berhenti membeli {sinceText(s)}, {rate(s.lost, 'galon')} per minggu hilang.
          </p>
          <DenseTable
            columns={STOPPED(s.since)}
            rows={s.rows.map((r) => ({
              id: r.label,
              cells: {
                who: r.label,
                before: `${rate(r.before, 'galon')}, ${rate(r.ordersBefore, 'pesanan')} per minggu`,
                after: rate(r.after, 'galon'),
                last: r.lastOrderOn ? dayMonth(r.lastOrderOn) : 'belum tercatat',
              },
            }))}
          />
        </>
      )}
      <p className="type-caption mt-3 text-label">{caption}</p>
    </Card>
  );
}
