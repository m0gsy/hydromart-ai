// AI-30: the weekly competitor summary as the Pesaing screen shows it. Server component; the sentences
// are templates over the stored figures, a model's narrative (when there was one) comes after them.
import { Link } from '@/components/ui';
import { PRODUCT_LABEL } from '@/lib/competitors/labels';
import type { Summary } from '@/lib/competitors/summary';
import { count, longDate, monthLabel, rupiah } from '@/lib/read/format';

const moves = (list: Summary['up']) => list.map((m) => `${m.name} (${m.from} ke ${m.to})`).join(', ');

export function WeeklySummary({ s, createdAt }: { s: Summary; createdAt: Date }) {
  return (
    <section className="mt-4 rounded-hm border border-rule p-4">
      <p className="type-caption text-label">{`Pekan ${longDate(s.weekStart)}, disusun ${longDate(createdAt.toISOString().slice(0, 10))}`}</p>
      <ul className="mt-2 list-disc pl-5">
        <li>
          {s.period && s.previousPeriod
            ? `Usaha depot air per kecamatan, data pasar ${monthLabel(`${s.period}-01`)} dibanding ${monthLabel(`${s.previousPeriod}-01`)}. Bertambah: ${moves(s.up) || 'tidak ada'}. Berkurang: ${moves(s.down) || 'tidak ada'}.`
            : 'Belum ada dua data pasar bulanan untuk dibandingkan.'}
        </li>
        <li>{`Pekan lalu: ${count(s.newCompetitors, 'pesaing baru')} di register dan ${count(s.sightings, 'pengamatan harga')}.`}</li>
        {s.prices.map((p) => (
          <li key={p.product}>
            {p.median === null
              ? `${PRODUCT_LABEL[p.product] ?? p.product}, 30 hari terakhir: kurang dari 3 pengamatan.`
              : `${PRODUCT_LABEL[p.product] ?? p.product}, 30 hari terakhir (${count(p.n, 'pengamatan')}): terendah ${rupiah(p.min ?? 0)}, tengah ${rupiah(p.median)}, tertinggi ${rupiah(p.max ?? 0)}.`}
          </li>
        ))}
        {s.refillGapIdr !== null && s.hydromartRefillIdr !== null ? (
          <li>{`Harga tengah isi ulang yang teramati ${s.refillGapIdr >= 0 ? 'lebih tinggi' : 'lebih rendah'} ${rupiah(Math.abs(s.refillGapIdr))} dari harga isi ulang Hydromart di asumsi (${rupiah(s.hydromartRefillIdr)}).`}</li>
        ) : null}
        <li>
          Peluang terbesar: lihat kolom Celah B2C dan Omzet celah di{' '}
          <Link variant="action" href="/wilayah">
            Peta peluang wilayah
          </Link>
          .
        </li>
      </ul>
      {s.narrative ? <p className="mt-2 text-text-2">{s.narrative}</p> : null}
    </section>
  );
}
