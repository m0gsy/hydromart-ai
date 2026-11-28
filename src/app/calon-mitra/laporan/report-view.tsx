// AI-26: one stored weekly Sales report. Counts only (the run table holds no name and no phone
// number); the PIC rows are shown as /calon-mitra/ringkasan shows them.
import { DenseTable } from '@/components/cards';
import { SOURCE, STAGE, STAGES } from '@/lib/crm/labels';
import { picName, type PicPerson } from '@/lib/crm/pics';
import type { WeeklyNumbers } from '@/lib/crm/weekly';
import { longDate, rupiah } from '@/lib/read/format';

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';

export function ReportView({
  numbers: n,
  narrative,
  source,
  me,
  people = [],
}: {
  numbers: WeeklyNumbers;
  narrative: string;
  source: 'TEMPLATE' | 'LLM';
  me?: string;
  people?: PicPerson[];
}) {
  const idr = (v: number | null) => (v === null ? 'belum diisi' : rupiah(v));
  return (
    <>
      <h2 className="type-h2 mt-6">
        Minggu {longDate(n.weekStart)} sampai {longDate(n.weekEnd)}
      </h2>
      <p className="mt-2 max-w-prose">{narrative}</p>
      <p className="type-caption mt-1 text-label">{source === 'LLM' ? 'Catatan ditulis AI dari angka di bawah; angkanya dari database.' : 'Catatan baku dari angka di bawah.'}</p>

      <h2 className={H2}>Pekan ini</h2>
      <DenseTable
        columns={[
          { key: 'k', label: 'Ukuran' },
          { key: 'v', label: 'Jumlah', numeric: true },
        ]}
        rows={[
          { id: 'new', cells: { k: 'Calon mitra baru', v: n.newLeads } },
          { id: 'consultation', cells: { k: 'Pindah ke Konsultasi', v: n.moves.consultation } },
          { id: 'presentation', cells: { k: 'Pindah ke Prospektus', v: n.moves.presentation } },
          { id: 'won', cells: { k: 'Closing menang', v: n.moves.won } },
          { id: 'lost', cells: { k: 'Closing kalah', v: n.moves.lost } },
          { id: 'overdue', cells: { k: 'Tindak lanjut terlewat', v: n.followUps.overdue } },
          { id: 'without', cells: { k: 'Berjalan tanpa tindak lanjut terjadwal', v: n.followUps.openWithout } },
          { id: 'cost', cells: { k: 'Biaya', v: idr(n.cost.totalIdr) } },
          { id: 'perLead', cells: { k: 'Biaya per calon mitra', v: n.cost.perLeadIdr === null ? 'belum bisa dihitung' : rupiah(n.cost.perLeadIdr) } },
          ...(n.wa
            ? [
                { id: 'waChats', cells: { k: 'Chat WhatsApp nomor 3 dimulai', v: n.wa.chats } },
                { id: 'waQualified', cells: { k: 'Calon mitra dari chat nomor 3', v: n.wa.qualified } },
                { id: 'waTemplates', cells: { k: 'Template otomatis terkirim', v: Object.values(n.wa.templates).reduce((t, v) => t + (v ?? 0), 0) } },
                { id: 'waStops', cells: { k: 'STOP', v: n.wa.stops } },
                ...n.wa.spend.map((s) => ({ id: `waSpend${s.category}`, cells: { k: `Pemakaian ${s.category} bulan ini (batas ${s.cap})`, v: s.used } })),
              ]
            : []),
        ]}
      />

      <h2 className={H2}>Calon mitra baru per sumber</h2>
      <DenseTable
        columns={[
          { key: 's', label: 'Sumber' },
          { key: 'n', label: 'Jumlah', numeric: true },
        ]}
        rows={(Object.keys(SOURCE) as (keyof typeof SOURCE)[]).map((k) => ({ id: k, cells: { s: SOURCE[k], n: n.newBySource[k] ?? 0 } }))}
      />

      <h2 className={H2}>Yang masih berjalan, per tahap</h2>
      <DenseTable
        columns={[
          { key: 'stage', label: 'Tahap' },
          { key: 'n', label: 'Jumlah', numeric: true },
        ]}
        rows={STAGES.filter((st) => st in n.open).map((st) => ({ id: st, cells: { stage: STAGE[st], n: n.open[st] ?? 0 } }))}
      />
      <p className="mt-2 text-text-2">
        Panas {n.labels.HOT ?? 0}, hangat {n.labels.WARM ?? 0}, dingin {n.labels.COLD ?? 0}.
      </p>

      <h2 className={H2}>Per PIC</h2>
      <DenseTable
        columns={[
          { key: 'pic', label: 'PIC' },
          { key: 'n', label: 'Jumlah', numeric: true },
        ]}
        rows={n.byPic.map((p) => ({ id: p.pic, cells: { pic: picName(people, p.pic, me), n: p.count } }))}
      />

      <h2 className={H2}>Empat minggu terakhir</h2>
      <DenseTable
        columns={[
          { key: 'w', label: 'Minggu (Senin)' },
          { key: 'n', label: 'Calon mitra baru', numeric: true },
          { key: 'c', label: 'Biaya', numeric: true },
        ]}
        rows={n.trend.map((t) => ({ id: t.weekStart, cells: { w: longDate(t.weekStart), n: t.leads, c: idr(t.costIdr) } }))}
      />
    </>
  );
}
