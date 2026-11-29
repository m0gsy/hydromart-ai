import { Chip } from '@/components/data-state';
import { Button, Link } from '@/components/ui';
import tokensA from '@/styles/hydromart-arah-a-tokens.json';
import tokensB from '@/styles/hydromart-arah-b-tokens.json';

// AI-15 S4 design gate: the two directions side by side for the owner's pick (gate G4). Everything shown is made up.
// A renders with the app's own tokens; B sits under data-arah="b", which re-points them (globals.css).

const SWATCHES = {
  a: Object.entries(tokensA.color).map(([name, c]) => ({ name, value: c.value, use: c.use })),
  b: Object.entries(tokensB.color).map(([name, c]) => ({ name, value: c.value, use: c.use })),
};

const DIRECTIONS = [
  { id: 'a', name: 'Arah A, Lembar Pagi', about: 'Putih dan biru data, huruf serif untuk judul dan angka, sudut 2 px. Tampilan web AI hari ini.' },
  { id: 'b', name: 'Arah B, Fresh Flow', about: 'Teal di atas krem hangat, huruf sans tebal, sudut 12 px. Sama dengan merek pelanggan aplikasi hydromart.id.' },
] as const;

const CARDS = [
  { who: 'Contoh calon mitra 1', where: 'Kota contoh, 2 hari di tahap ini', chip: 'plain' as const, tag: 'Baru' },
  { who: 'Contoh calon mitra 2', where: 'Kota contoh, 5 hari di tahap ini', chip: 'attention' as const, tag: 'Perlu tindak lanjut' },
  { who: 'Contoh calon mitra 3', where: 'Kota contoh, 1 hari di tahap ini', chip: 'plain' as const, tag: 'Menunggu dokumen' },
];

function Side({ id, name, about }: (typeof DIRECTIONS)[number]) {
  return (
    <article data-kit-arah={id} data-arah={id === 'b' ? 'b' : undefined} className="flex min-w-0 flex-col gap-6 bg-surface p-4 text-ink">
      <header>
        <h3 className="type-h3">{name}</h3>
        <p className="mt-1 text-text-2">{about}</p>
      </header>

      <section aria-label={`Warna, ${name}`}>
        <p className="type-label">Warna</p>
        <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
          {SWATCHES[id].map((c) => (
            <li key={c.name} className="flex items-start gap-2">
              <span aria-hidden="true" className="size-8 shrink-0 rounded-hm border border-rule" style={{ background: c.value }} />
              <span className="type-caption">
                <strong>{c.name}</strong> · {c.value}
                <span className="block text-text-2">{c.use}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label={`Skala huruf, ${name}`} className="flex flex-col gap-2">
        <p className="type-label">Skala huruf</p>
        <p className="type-display">Omzet naik 8% dari biasanya</p>
        <p className="type-h2">Berapa omzet kemarin?</p>
        <p className="type-kpi">Rp9,43 jt</p>
        <p className="type-kicker">Penanda bagian</p>
        <p className="type-body">Isi: 1.428 galon terjual kemarin, 12 pesanan menunggu.</p>
        <p className="type-caption text-text-2">Sumber dan data per 08.00</p>
      </section>

      <section aria-label={`Tombol dan tautan, ${name}`} className="flex flex-col gap-2">
        <p className="type-label">Tombol dan tautan</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button>Jadwalkan konsultasi</Button>
          <Button variant="secondary">Lihat rincian</Button>
          <Link variant="action" href="#arah">
            Tautan contoh
          </Link>
        </div>
      </section>

      <section aria-label={`Kartu, ${name}`} className="flex flex-col gap-2">
        <p className="type-label">Kartu</p>
        <div className="grid gap-3 @min-[40rem]:grid-cols-2">
          <div className="flex flex-col gap-1 rounded-hm bg-paper p-4">
            <p className="type-caption text-label">Omzet kemarin</p>
            <p className="type-kpi">Rp9,43 jt</p>
            <p className="type-caption text-text-2">8% di atas biasanya, data per 08.00</p>
          </div>
          <div className="flex flex-col gap-1 rounded-hm border border-attention-fill bg-attention-bg p-4 text-attention-text">
            <p className="type-label">Perlu tindakan</p>
            <p>3 persetujuan menunggu keputusan Anda.</p>
          </div>
        </div>
      </section>

      <section aria-label={`Kolom papan calon mitra, ${name}`} className="flex flex-col gap-2">
        <p className="type-label">Kolom papan calon mitra</p>
        <div className="flex max-w-sm flex-col gap-3 rounded-hm bg-paper p-3">
          <p className="type-h3">
            Kontak awal <span className="type-caption text-text-2">3 calon mitra</span>
          </p>
          <ul className="flex flex-col gap-2">
            {CARDS.map((c) => (
              <li key={c.who} className="flex flex-col gap-1 rounded-hm border border-rule bg-surface p-3">
                <span className="font-semibold">{c.who}</span>
                <span className="type-caption text-text-2">{c.where}</span>
                <Chip kind={c.chip}>{c.tag}</Chip>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </article>
  );
}

/** The two directions, one beside the other from 64 rem up, one above the other below it. */
export function ArahCompare() {
  return (
    <section id="arah" aria-labelledby="arah-judul" className="flex flex-col gap-4 border-t border-ink pt-4">
      <h2 id="arah-judul" className="type-h2">
        Dua arah desain untuk dipilih
      </h2>
      <p>
        Pratinjau untuk pemilik: tidak ada yang berubah bagi pengguna lain. Tambahkan <code>?arah=b</code> di alamat Ringkasan,
        Calon mitra, atau halaman ini untuk melihat seluruh layarnya dalam arah B; tanpa tambahan itu, tampilannya arah A.
        Beranda situs: <code>/situs/?arah=b</code>.
      </p>
      <div className="grid gap-6 @min-[64rem]:grid-cols-2">
        {DIRECTIONS.map((d) => (
          <Side key={d.id} {...d} />
        ))}
      </div>
    </section>
  );
}
