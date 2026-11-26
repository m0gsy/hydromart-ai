// The summary of the calon mitra pipeline, for `full` and `aggregate` alike: counts only, never a
// name or a phone number (src/lib/crm/queries.ts `summary` returns none).
import { DenseTable } from '@/components/cards';
import { EmptyNote } from '@/components/data-state';
import { SOURCE, STAGE, STAGES } from '@/lib/crm/labels';
import type { Summary } from '@/lib/crm/queries';
import { longDate, rupiah } from '@/lib/read/format';

import { picName, type PicPerson } from '@/lib/crm/pics';

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const pct = (v: number | null) => (v === null ? 'belum ada data' : `${v}%`);

export function SummaryView({ s, me, people = [] }: { s: Summary; me?: string; people?: PicPerson[] }) {
  if (s.total === 0) {
    return (
      <div className="mt-4">
        <EmptyNote title="Belum ada calon mitra di badan hukum Anda" />
      </div>
    );
  }
  return (
    <>
      <h1 className="type-display mt-4">{s.total} calon mitra.</h1>

      <h2 className={H2}>Per tahap</h2>
      <DenseTable
        columns={[
          { key: 'stage', label: 'Tahap' },
          { key: 'n', label: 'Jumlah', numeric: true },
        ]}
        rows={STAGES.map((st) => ({ id: st, cells: { stage: STAGE[st], n: s.byStage[st] ?? 0 } }))}
      />

      <h2 className={H2}>Per PIC</h2>
      <DenseTable
        columns={[
          { key: 'pic', label: 'PIC' },
          { key: 'n', label: 'Jumlah', numeric: true },
        ]}
        rows={s.byPic.map((p) => ({ id: p.pic, cells: { pic: picName(people, p.pic, me), n: p.count } }))}
      />

      <h2 className={H2}>Per sumber</h2>
      <DenseTable
        columns={[
          { key: 'source', label: 'Sumber' },
          { key: 'n', label: 'Jumlah', numeric: true },
        ]}
        rows={(Object.keys(SOURCE) as (keyof typeof SOURCE)[]).map((k) => ({ id: k, cells: { source: SOURCE[k], n: s.bySource[k] ?? 0 } }))}
      />

      <h2 className={H2}>Biaya per calon mitra, per sumber, per minggu</h2>
      {s.weeks.length === 0 ? (
        <p className="mt-2 text-text-2">Belum ada calon mitra baru atau biaya yang dicatat dalam 8 minggu terakhir.</p>
      ) : (
        <DenseTable
          columns={[
            { key: 'week', label: 'Minggu (Senin)' },
            { key: 'source', label: 'Sumber' },
            { key: 'leads', label: 'Calon mitra baru', numeric: true },
            { key: 'cost', label: 'Biaya', numeric: true },
            { key: 'per', label: 'Biaya per calon mitra', numeric: true },
          ]}
          rows={s.weeks.map((w) => ({
            id: `${w.weekStart}|${w.source}`,
            cells: {
              week: longDate(w.weekStart),
              source: SOURCE[w.source],
              leads: w.leads,
              cost: w.costIdr === null ? 'belum diisi' : rupiah(w.costIdr),
              per: w.perLeadIdr === null ? (w.leads === 0 ? 'belum ada calon mitra' : 'belum ada biaya') : rupiah(w.perLeadIdr),
            },
          }))}
        />
      )}

      <h2 className={H2}>Kualitas data</h2>
      <DenseTable
        columns={[
          { key: 'k', label: 'Ukuran' },
          { key: 'v', label: 'Persen', numeric: true },
        ]}
        rows={[
          { id: 'source', cells: { k: 'Sumber jelas (bukan Lainnya)', v: pct(s.quality.withSource) } },
          { id: 'pic', cells: { k: 'Punya PIC', v: pct(s.quality.withPic) } },
          { id: 'fu', cells: { k: 'Yang masih berjalan punya tindak lanjut terjadwal', v: pct(s.quality.withFollowUp) } },
          { id: 'all', cells: { k: 'Semua kolom wajib terisi (provinsi, pekerjaan, paket, modal, lokasi, rencana mulai)', v: pct(s.quality.complete) } },
        ]}
      />
    </>
  );
}
