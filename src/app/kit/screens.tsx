// The kit's two key screens with made-up data: a depot page and the approval inbox. Each is its
// own `@container`, so the gallery can show it at a desktop and at a phone width side by side.
import { AiAnswer, Ref } from '@/components/ai';
import { ApprovalForm, ApprovalQueue, type QueueGroup, type RuleCheck } from '@/components/approval';
import { AlertCard, DataPanel, Decision, DenseTable, KpiCard, type Column } from '@/components/cards';
import { RankedBars, TrendChart } from '@/components/charts';
import { Chip, Loading } from '@/components/data-state';
import { EyeOffIcon } from '@/components/icons';
import { Masthead, type NavItem } from '@/components/shell';
import { Button, Link, TextInput } from '@/components/ui';
import { ClosingFrame, OpeningFrame, StepsFrame } from '@/components/video';

import { HREF } from './samples';

const NAV: NavItem[] = ['Ringkasan', 'Depot', 'Kas', 'Calon mitra', 'Inbox', 'Tim AI', 'Tanya AI'].map((label) => ({
  label,
  href: HREF,
}));

const META =
  'Rabu, 18 November 2026 · data per 09.30 WIB · sumber: Aplikasi Ops HYDROMART, sinkron terakhir 09.28 WIB · kemarin: 9 dari 10 depot lengkap';
const META_SHORT = 'Rab, 18 Nov 2026 · data per 09.30 WIB';
const DAILY = 'Penjualan harian · data per 09.30 WIB · garis = 7 hari terakhir';
const SECTION = 'border-t border-ink pt-4';

const LAB: [Column, ...Column[]] = [
  { key: 'tanggal', label: 'Tanggal' },
  { key: 'hasil', label: 'Hasil' },
  { key: 'lab', label: 'Laboratorium' },
];
const STOCK: [Column, ...Column[]] = [
  { key: 'bahan', label: 'Bahan' },
  { key: 'stok', label: 'Stok', numeric: true },
  { key: 'cukup', label: 'Cukup untuk', numeric: true },
];
const REGULARS: [Column, ...Column[]] = [
  { key: 'pelanggan', label: 'Pelanggan' },
  { key: 'sebelum', label: 'Sebelum 16 Nov', numeric: true },
  { key: 'sejak', label: 'Sejak 16 Nov', numeric: true },
];
const LEAGUE = [
  { name: 'Depot Contoh 01', value: 257, label: '257%', note: 'lonjakan karena acara' },
  { name: 'Depot Contoh 02', value: 109, label: '109%' },
  { name: 'Depot Contoh 03', value: 98, label: '98%' },
  { name: 'Depot Contoh 04 (Waralaba)', value: 95, label: '95%' },
  { name: 'Depot Contoh 05', value: 93, label: '93%' },
  { name: 'Depot Contoh 06', value: 93, label: '93%' },
  { name: 'Depot Contoh 07', value: 86, label: '86%' },
  { name: 'Depot Contoh 08', value: 72, label: '72%' },
  { name: 'Depot Contoh 09 (depot ini)', value: 49, label: '49%', note: 'quality hold sejak 16 Nov', current: true },
];
const TREND = [92, 94, 93, 91, 90, 92, 95, 96, 94, 92, 90, 88, 62, 49];

function lost(galon: string) {
  return <strong className="text-attention-text">{galon}</strong>;
}

/** Halaman depot: one franchise depot under a quality hold, the day before and this morning. */
export function DepotScreen({ navLabel }: { navLabel: string }) {
  return (
    <div className="@container bg-surface px-4 py-4 @min-[64rem]:px-8">
      <Masthead section="Depot" items={NAV} meta={META} metaShort={META_SHORT} navLabel={navLabel} sample />
      <p className="mt-4">
        <Link href={HREF}>Semua depot</Link> / Depot Contoh 09
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Chip kind="hold">Quality hold sejak 16 Nov</Chip>
        <Chip kind="plain">D09 · Waralaba · mitra [NAMA MITRA]</Chip>
        <Chip kind="plain">Data contoh</Chip>
      </div>
      <h1 className="type-h2 mt-2 @min-[48rem]:type-display">
        Depot Contoh 09 berhenti menerima pesanan online sejak 16 Nov; omzet kemarin 49% dari target.
      </h1>
      <p className="type-caption mt-1 text-text-2">
        Rabu, 18 Nov 2026 · data per 09.30 WIB · sumber: Aplikasi Ops HYDROMART, sinkron 09.28 WIB
      </p>

      <div className="mt-6 grid gap-8 @min-[48rem]:grid-cols-2">
        <section>
          <h2 className="type-kicker border-b border-rule pb-2 text-label">Apa yang perlu diputuskan untuk depot ini?</h2>
          <ol className="mt-4">
            <Decision
              n={1}
              label="Menunggu persetujuan Anda"
              title="Setujui uji lab ulang lebih cepat untuk Depot Contoh 09?"
              meta="Biaya Rp1,8 jt · diajukan HQ Operasional, 17 Nov 16.40 WIB · sumber: catatan uji lab HQ, data per 09.30 WIB"
              actions={
                <>
                  <Button>Setujui jalur cepat</Button>
                  <Button variant="secondary">Tolak</Button>
                  <Link variant="action" href={HREF}>
                    Lihat detail
                  </Link>
                </>
              }
            >
              Uji lab 16 Nov gagal (coliform). Pesanan online depot ini berhenti sampai hasil uji ulang lolos. Jalur cepat: hasil 20
              Nov. Jalur biasa: hasil 24 Nov.
            </Decision>
          </ol>
        </section>
        <section>
          <h2 className="type-h3">Apa yang perlu dicek hari ini?</h2>
          <div className="mt-3">
            <AlertCard
              tone="info"
              title="Penjualan langsung di depot tetap berjalan selama quality hold"
              source="Sumber: status depot dan penjualan hari ini · data per 09.30 WIB"
              action={{ label: 'Buka SOP quality hold', href: HREF }}
            >
              Uji lab 16 Nov gagal (coliform), tetapi transaksi di depot masih tercatat. Pastikan SOP quality hold mengizinkannya:
              [KONFIRMASI SOP].
            </AlertCard>
          </div>
        </section>
      </div>

      <section className={`mt-8 ${SECTION}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h2 className="type-h2">Bagaimana depot ini kemarin, Selasa 17 Nov?</h2>
          <p className="type-caption flex flex-wrap items-center gap-2">
            <span>
              Hari ini s.d. 09.30: <strong>Rp0,11 jt</strong> · 17 transaksi; jam yang sama kemarin Rp0,12 jt · 18 transaksi
            </span>
            <Chip kind="attention">Hari ini belum lengkap, tutup 21.00</Chip>
          </p>
        </div>
        <div className="mt-4 grid gap-6 @min-[48rem]:grid-cols-3 @min-[80rem]:grid-cols-5">
          <KpiCard
            question="Apakah omzet kemarin mencapai target?"
            label="Omzet, Sel 17 Nov"
            value="Rp0,44 jt"
            target="49% dari target Rp0,90 jt"
            bullet={{ value: 0.44, target: 0.9, max: 1.05 }}
            trend={[0.92, 0.91, 0.93, 0.9, 0.86, 0.56, 0.44]}
            comparisons={[
              { label: 'Selasa lalu, 10 Nov', value: 'Rp0,86 jt', note: 'turun 49%' },
              { label: 'Median depot sebanding', value: 'Rp0,98 jt', note: '9 depot' },
            ]}
            badge={{ kind: 'complete', text: 'Lengkap' }}
            source={DAILY}
          />
          <KpiCard
            question="Berapa galon terisi kemarin?"
            label="Galon, Sel 17 Nov"
            value="66 galon"
            target="49% dari target 136 galon"
            bullet={{ value: 66, target: 136, max: 160 }}
            trend={[131, 133, 128, 130, 126, 90, 66]}
            comparisons={[
              { label: 'Selasa lalu, 10 Nov', value: '131 galon', note: 'turun 50%' },
              { label: 'Median depot sebanding', value: '158 galon', note: '9 depot' },
            ]}
            badge={{ kind: 'complete', text: 'Lengkap' }}
            source={DAILY}
          />
          <KpiCard
            question="Apakah kas kemarin disetor penuh?"
            label="Selisih kas, Sel 17 Nov"
            value="Rp0"
            target="Rp288.000 tercatat, Rp288.000 disetor"
            bullet={{ value: 288, target: 288, max: 310 }}
            trend={[0, 0, 0, 0, 0, 0, 0]}
            comparisons={[
              { label: 'Selasa lalu, 10 Nov', value: 'Rp0', note: 'tanpa selisih' },
              { label: 'Selisih 30 hari', value: 'Rp0', note: '0 kejadian' },
            ]}
            badge={{ kind: 'complete', text: 'Lengkap' }}
            source="Kas harian · data per 09.30 WIB · garis = 7 hari terakhir"
          />
          <KpiCard
            question="Berapa pesanan online kemarin?"
            label="Pesanan online, Sel 17 Nov"
            status={{
              state: 'empty',
              title: 'Tidak ada data, bukan nol',
              reason:
                'Layanan pesanan online depot ini dihentikan sejak 16 Nov 14.20 karena quality hold. Sumber: aplikasi ops, data per 09.30 WIB.',
            }}
          />
          <KpiCard
            question="Berapa laba depot bulan ini?"
            label="Laba, 1 s.d. 17 Nov"
            status={{
              state: 'denied',
              role: 'HQ Operasional',
              reason: 'Laba depot waralaba hanya untuk Finance dan mitra pemilik. Permintaan akses dikirim ke Finance.',
            }}
          />
        </div>
      </section>

      <div className={`mt-8 grid gap-8 @min-[48rem]:grid-cols-2 ${SECTION}`}>
        <section>
          <h2 className="type-h2">Sejak kapan depot ini di bawah target?</h2>
          <p className="mt-1">Stabil di sekitar 93% target sampai 15 Nov, lalu turun ke 62% dan 49% setelah quality hold.</p>
          <TrendChart
            points={TREND}
            ticks={[
              { at: 0, label: '4 Nov' },
              { at: 6, label: '10 Nov' },
              { at: 13, label: '17 Nov' },
            ]}
            marker={{ at: 12, label: 'Quality hold, 16 Nov' }}
            last="17 Nov: 49%"
          />
          <p className="type-caption text-label">
            Omzet harian sebagai persen target Rp0,90 jt · 4 s.d. 17 Nov · penjualan harian · data per 09.30 WIB
          </p>
        </section>
        <section>
          <h2 className="type-h2">Di mana posisi depot ini di liga kemarin?</h2>
          <p className="mt-1 mb-4">Terbawah dari 9 depot dengan data lengkap.</p>
          <RankedBars items={LEAGUE} league />
          <p className="type-caption mt-2 text-label">
            % target omzet 17 Nov · Depot Contoh 10 tidak diperingkat (belum lengkap) · data per 09.30 WIB
          </p>
        </section>
      </div>

      <div className={`mt-8 grid gap-8 @min-[64rem]:grid-cols-3 ${SECTION}`}>
        <section className="flex flex-col gap-2">
          <h2 className="type-h3">Bagaimana hasil uji lab depot ini?</h2>
          <DenseTable
            columns={LAB}
            rows={[
              { id: '16', cells: { tanggal: '16 Nov', hasil: lost('Gagal: coliform terdeteksi'), lab: '[NAMA LAB TERAKREDITASI]' } },
              { id: '24o', cells: { tanggal: '24 Okt', hasil: 'Lolos', lab: '[NAMA LAB TERAKREDITASI]' } },
              { id: '24s', cells: { tanggal: '24 Sep', hasil: 'Lolos', lab: '[NAMA LAB TERAKREDITASI]' } },
            ]}
          />
          <p>Uji ulang: hasil 20 Nov bila jalur cepat disetujui, 24 Nov bila jalur biasa.</p>
          <p className="type-caption text-label">Catatan uji lab HQ · data per 09.30 WIB</p>
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="type-h3">Kapan filter dan lampu UV terakhir diganti?</h2>
          <Loading label="Memuat riwayat perawatan" sources="Aplikasi ops, modul perawatan · 2 dari 3 sumber masuk" />
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="type-h3">Berapa hari stok bahan habis pakai cukup?</h2>
          <DataPanel
            status={{ state: 'stale', label: 'Basi: data per 08.55 WIB, 35 menit' }}
            source="Stok gudang depot · sinkron stok tertunda sejak 08.55 WIB · ambang 3 hari"
          >
            <DenseTable
              columns={STOCK}
              rows={[
                { id: 'tutup', cells: { bahan: 'Tutup galon', stok: '900 pcs', cukup: '13 hari' } },
                { id: 'segel', cells: { bahan: 'Segel', stok: '1.200 pcs', cukup: '18 hari' } },
                { id: 'deposit', cells: { bahan: 'Galon deposit di gudang', stok: '48 galon', cukup: 'tidak berlaku' } },
              ]}
            />
          </DataPanel>
        </section>
      </div>

      <div className={`mt-8 grid gap-8 @min-[48rem]:grid-cols-2 ${SECTION}`}>
        <section className="flex flex-col gap-2">
          <h2 className="type-h2">Pelanggan rutin mana yang berhenti membeli sejak hold?</h2>
          <DataPanel
            status={{ state: 'hidden', partial: true, title: 'Nama dan nomor disembunyikan' }}
            source="Galon per minggu, rata-rata 4 minggu sebelum 16 Nov vs 16 s.d. 17 Nov · terlihat oleh kepala depot dan CS · data per 09.30 WIB"
          >
            <DenseTable
              columns={REGULARS}
              rows={(
                [
                  ['01', '12 galon', '0 galon'],
                  ['02', '9 galon', '0 galon'],
                  ['03', '8 galon', '2 galon'],
                  ['04', '7 galon', '0 galon'],
                ] as const
              ).map(([n, before, since]) => ({
                id: n,
                cells: {
                  pelanggan: (
                    <span className="inline-flex items-center gap-1.5">
                      <EyeOffIcon />
                      Pelanggan rutin {n}
                    </span>
                  ),
                  sebelum: before,
                  sejak: since === '0 galon' ? lost(since) : <strong>{since}</strong>,
                },
              }))}
            />
          </DataPanel>
        </section>
        <section className="flex flex-col gap-3 rounded-hm border border-ink p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h2 className="type-kicker">Tanya AI tentang depot ini</h2>
            <p className="type-caption text-label">menjawab dari data ops, tidak menghitung sendiri</p>
          </div>
          <AiAnswer
            question="Berapa omzet yang hilang sejak quality hold?"
            sources={[
              'Target vs aktual, kolom selisih terhadap median 4 minggu · D09 · data per 09.30 WIB, lengkap',
              'Penjualan per kanal · D09 · 21 Okt s.d. 15 Nov · data per 09.30 WIB',
            ]}
          >
            Rp0,92 jt selama 16 s.d. 17 Nov, dibanding median 4 minggu depot ini
            <Ref n={1} />. Pesanan online, yang biasanya 31% omzet depot ini, berhenti total
            <Ref n={2} />.
          </AiAnswer>
          <div className="border-t border-dashed border-rule pt-3">
            <AiAnswer
              question="Kapan omzet kembali normal setelah hold dicabut?"
              status={{ state: 'partial', label: 'Data belum cukup' }}
              footer="Sumber: status depot, 10 depot · data per 09.30 WIB"
            >
              Belum ada quality hold yang selesai di jaringan ini, jadi tidak ada riwayat untuk dijadikan dasar. Saya tidak menebak
              tanggal.
            </AiAnswer>
          </div>
          {/* Asking needs the LLM route (a later PR); the field and button are its place. */}
          <div className="flex items-end gap-2">
            <TextInput
              label="Tanyakan tentang Depot Contoh 09"
              hideLabel
              placeholder="Tanyakan tentang Depot Contoh 09"
              className="min-w-0 flex-1"
            />
            <Button variant="dark">Tanya</Button>
          </div>
        </section>
      </div>
      <p className="type-caption mt-8 text-label">Semua angka adalah data contoh.</p>
    </div>
  );
}

const QUEUE: QueueGroup[] = [
  {
    id: 'iklan',
    label: 'Iklan dan konten',
    items: [
      {
        title: 'Draft video franchise 15 detik',
        meta: 'v2 · Reels, TikTok, YouTube · Pemasaran · 18 Nov 08.45',
        status: { kind: 'attention', text: 'Menunggu Anda' },
        open: true,
      },
      {
        title: 'Draft iklan feed: Paket [NAMA PAKET 1]',
        meta: 'v1 · Instagram · Pemasaran · 17 Nov 15.20',
        status: { kind: 'plain', text: 'Revisi diminta 17 Nov' },
      },
    ],
    empty: { title: 'Iklan dan konten: tidak ada yang menunggu', body: 'Antrean kosong per 09.28 WIB.' },
  },
  {
    id: 'operasional',
    label: 'Operasional',
    items: [
      {
        title: 'Uji lab ulang jalur cepat, Depot Contoh 09',
        meta: 'Rp1,8 jt · HQ Operasional · 17 Nov 16.40',
        status: { kind: 'attention', text: 'Menunggu Anda' },
      },
      {
        title: 'Tutup galon darurat 6.000 pcs',
        meta: 'Rp2,1 jt · Purchasing · 18 Nov 08.10',
        status: { kind: 'attention', text: 'Menunggu Anda' },
      },
    ],
    empty: { title: 'Operasional: tidak ada yang menunggu', body: 'Antrean kosong per 09.28 WIB.' },
  },
  {
    id: 'keuangan',
    label: 'Keuangan',
    items: [],
    empty: {
      title: 'Keuangan: tidak ada yang menunggu',
      body: 'Antrean Keuangan kosong per 09.28 WIB. Ini bukan data yang hilang.',
    },
  },
];

const SOURCES: [Column, ...Column[]] = [
  { key: 'angka', label: 'Angka' },
  { key: 'nilai', label: 'Nilai di draft' },
  { key: 'sumber', label: 'Sumber' },
];

const CHECKS: RuleCheck[] = [
  { result: 'pass', text: 'Tanpa kata terlarang dari daftar aturan teks iklan', automatic: true },
  { result: 'pass', text: 'Tanpa janji imbal hasil atau hasil usaha', automatic: true },
  { result: 'pass', text: 'Tanpa testimoni, orang, atau depot buatan AI', automatic: true },
  { result: 'pass', text: 'Semua angka paket dari prospektus versi aktif', automatic: true },
  { result: 'pass', text: 'Label “Dibuat dengan AI” ada di 4 dari 4 frame', automatic: true },
  { result: 'pass', text: 'Subtitle di luar zona tombol aplikasi', automatic: true },
  { result: 'manual', text: 'Subtitle terbaca tanpa suara (tonton tanpa audio)' },
  { result: 'fail', text: 'Nama badan usaha dan nomor STPW di frame penutup: nomor STPW masih kosong', automatic: true },
];

/** Inbox persetujuan: the queue, and one AI-made video draft opened for a decision. */
export function InboxScreen({ navLabel }: { navLabel: string }) {
  return (
    <div className="@container bg-surface px-4 py-4 @min-[64rem]:px-8">
      <Masthead section="Inbox" items={NAV} meta={META} metaShort={META_SHORT} navLabel={navLabel} sample />
      <div className="mt-6 grid gap-8 @min-[64rem]:grid-cols-[17rem_minmax(0,1fr)]">
        <div className="hidden flex-col gap-3 @min-[64rem]:flex">
          <h2 className="type-kicker text-label">Apa yang menunggu persetujuan Anda?</h2>
          <ApprovalQueue groups={QUEUE} label="Kategori persetujuan" />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <div className="flex flex-col gap-2">
            <p className="@min-[64rem]:hidden">
              <Link variant="action" href={HREF}>
                Semua persetujuan · 4 menunggu
              </Link>
            </p>
            <div className="flex flex-wrap gap-2">
              <Chip kind="attention">Menunggu Anda</Chip>
              <Chip kind="plain">Draft v2 · dibuat dengan AI</Chip>
            </div>
            <h1 className="type-h2 @min-[48rem]:type-display">Setujui draft video franchise 15 detik untuk Reels dan TikTok?</h1>
            <p className="type-caption text-text-2">
              Diajukan Tim Pemasaran, 18 Nov 08.45 WIB · rencana tayang 21 Nov · versi YouTube 16:9 ikut dalam paket
            </p>
          </div>
          <section className={`flex flex-col gap-3 ${SECTION}`}>
            <h2 className="type-h3">Seperti apa draftnya?</h2>
            <div className="grid grid-cols-2 gap-3 @min-[48rem]:grid-cols-[repeat(3,11rem)]">
              <figure className="flex flex-col gap-1">
                <OpeningFrame />
                <figcaption className="type-caption text-label">Frame 1 · 0 s.d. 4 dtk</figcaption>
              </figure>
              <figure className="hidden flex-col gap-1 @min-[48rem]:flex">
                <StepsFrame />
                <figcaption className="type-caption text-label">Frame 2 · 4 s.d. 11 dtk</figcaption>
              </figure>
              <figure className="flex flex-col gap-1">
                <ClosingFrame orientation="portrait" />
                <figcaption className="type-caption text-label">Frame 3 · 11 s.d. 15 dtk</figcaption>
              </figure>
            </div>
            <p>
              <Link variant="action" arrow href={HREF}>
                Buka storyboard lengkap dengan catatan gerak
              </Link>
            </p>
          </section>
          <section className={`flex flex-col gap-2 ${SECTION}`}>
            <h2 className="type-h3">Dari mana setiap angka di draft?</h2>
            <DenseTable
              columns={SOURCES}
              rows={[
                {
                  id: 'biaya',
                  cells: {
                    angka: <strong>Biaya paket di frame 2</strong>,
                    nilai: '[ANGKA PROSPEKTUS]',
                    sumber: 'Prospektus versi [VERSI PROSPEKTUS], hal. [HAL]',
                  },
                },
                {
                  id: '14',
                  cells: {
                    angka: <strong>“14 hari” di frame 2</strong>,
                    nilai: '14 hari',
                    sumber: 'Ketentuan penyerahan prospektus, prospektus versi [VERSI PROSPEKTUS] [KONFIRMASI DASAR HUKUM]',
                  },
                },
                {
                  id: 'tahap',
                  cells: {
                    angka: <strong>“Lima tahap” di frame 2</strong>,
                    nilai: '5 tahap',
                    sumber: 'Prospektus versi [VERSI PROSPEKTUS], bab cara kerja',
                  },
                },
              ]}
            />
            <p className="type-caption text-label">
              Versi prospektus di draft = versi aktif [VERSI PROSPEKTUS] · diperiksa 09.30 WIB
            </p>
          </section>
          <ApprovalForm checks={CHECKS} noteLabel="Catatan revisi untuk Pemasaran" note="Isi nomor STPW di frame penutup." />
          <p className="type-caption text-label">Isi draft dan antrean adalah data contoh.</p>
        </div>
      </div>
    </div>
  );
}

