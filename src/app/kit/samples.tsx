// Every component of the Desain Akrab kit in each of its seven states, with made-up data. Names are
// fictional on purpose (Depot Contoh 01, Calon mitra A): a screenshot of this page must never
// pass for a real depot, a real person or a real figure.
import { AiAnswer, Ref } from '@/components/ai';
import { AlertCard, DataPanel, DenseTable, KpiCard, type Column, type Row } from '@/components/cards';
import {
  DivergingBars,
  HeatGrid,
  RankedBars,
  SmallMultiples,
  Sparkline,
  Bullet,
  type DivergingItem,
  type Multiple,
  type RankedItem,
} from '@/components/charts';
import { DataState, EmptyNote, Masked, Note, type DataStatus, type StateId } from '@/components/data-state';
import { persen, rupiahJt, rupiahKira } from '@/lib/read/format';
import { Button } from '@/components/ui';

/** Where every link of the examples goes: back here, since the pages they name do not exist yet. */
export const HREF = '/kit';

export type KitRow = { name: string; description: string; cells: Record<StateId, React.ReactNode> };

const STALE: DataStatus = { state: 'stale', label: 'Data per 08.55 WIB, basi 35 menit' };
const SOURCES_SALES = 'Penjualan harian, 2 dari 3 sumber masuk';
const SOURCES_TARGET = 'Target vs aktual, 2 dari 3 sumber masuk';
const denied = (role: string, what: string, who: string): DataStatus => ({
  state: 'denied',
  role,
  reason: `${what} hanya untuk ${who}. Permintaan akses dicatat dan dikirim ke ${who}.`,
});

/** For a state the kit itself rules out for a component. */
function NotApplicable({ children }: { children: React.ReactNode }) {
  return <Note title="Keadaan ini tidak berlaku">{children}</Note>;
}

const attention = (text: string) => <span className="text-attention-text">{text}</span>;

// Kartu angka utama (KPI)

const KPI = {
  question: 'Apakah omzet kemarin mencapai target?',
  label: 'Omzet',
  value: rupiahJt(9_430_000),
  target: `Target ${rupiahJt(9_500_000)}`,
  bullet: { value: 9.43, target: 9.5, max: 11 },
  trend: [8.2, 8.3, 8.6, 9.1, 9.8, 9.2, 9.43],
  comparisons: [
    { label: 'Selasa lalu, 10 Nov', value: rupiahJt(8_920_000), note: persen(0.057) },
    { label: 'Tanpa lonjakan acara', value: rupiahJt(8_400_000), note: '88% target' },
  ],
  badge: { kind: 'partial', text: 'Belum lengkap, 9 dari 10 depot' },
  source: 'Aplikasi Ops HYDROMART. Sel 17 Nov. Data per 09.30 WIB.',
} as const;

const kpi = (status?: DataStatus) => <KpiCard {...KPI} comparisons={[...KPI.comparisons]} trend={[...KPI.trend]} status={status} />;

// Charts in a titled panel

const RANKED: RankedItem[] = [
  { name: 'Depot Contoh 01', value: 257, label: '257%', note: 'lonjakan 3× karena acara bazar' },
  { name: 'Depot Contoh 02', value: 109, label: '109%' },
  { name: 'Depot Contoh 03', value: 98, label: '98%' },
];

const DIVERGING: DivergingItem[] = [
  { name: 'Contoh 09', value: -460000, label: rupiahKira(-460000, true) },
  { name: 'Contoh 08', value: -280000, label: rupiahKira(-280000, true) },
  { name: 'Contoh 07', value: -140000, label: rupiahKira(-140000, true) },
  { name: 'Contoh 06', value: -90000, label: rupiahKira(-90000, true) },
  { name: 'Contoh 05', value: -80000, label: rupiahKira(-80000, true) },
  { name: 'Contoh 04 (Waralaba)', value: -60000, label: rupiahKira(-60000, true) },
  { name: 'Contoh 03', value: -20000, label: rupiahKira(-20000, true) },
  { name: 'Contoh 02', value: 120000, label: rupiahKira(120000, true) },
  { name: 'Contoh 01', value: 940000, label: rupiahKira(940000, true) },
  { name: 'Contoh 10', value: null, label: 'belum lengkap, tidak dihitung' },
];

const STEADY = [101, 98, 104, 99, 96, 103, 107, 100, 97, 102, 105, 99, 101, 103];
const FALLING = [94, 92, 95, 93, 90, 94, 96, 93, 91, 95, 93, 92, 62, 49];
const MULTIPLES: Multiple[] = [
  { name: 'Depot Contoh 02', points: STEADY, last: '17 Nov: 103%' },
  { name: 'Depot Contoh 09', points: FALLING, last: '17 Nov: 49%', below: true },
];

const DAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const HOURS = Array.from({ length: 16 }, (_, i) => `${String(6 + i).padStart(2, '0')}.00`);
// Made-up hours: a morning and an evening peak, higher at the weekend; 19 to 104 galon.
const GALON = DAYS.map((_, d) =>
  HOURS.map((_, h) => {
    const peak = Math.max(Math.exp(-((h - 2) ** 2) / 3), Math.exp(-((h - 12) ** 2) / 3));
    return Math.round(19 + (d >= 5 ? 85 : 68) * peak);
  }),
);

const TABLE_COLUMNS: [Column, ...Column[]] = [
  { key: 'depot', label: 'Depot' },
  { key: 'omzet', label: 'Omzet', numeric: true },
  { key: 'pct', label: '%', numeric: true },
  { key: 'kas', label: 'Selisih kas', numeric: true },
];
const tableRows = (mask = false): Row[] => [
  { id: '02', cells: { depot: 'Depot Contoh 02', omzet: 'Rp1,52 jt', pct: '109%', kas: mask ? <Masked /> : 'Rp0' } },
  { id: '06', cells: { depot: 'Depot Contoh 06', omzet: 'Rp1,21 jt', pct: '93%', kas: mask ? <Masked /> : attention('Rp150.000') } },
  { id: '09', cells: { depot: 'Depot Contoh 09', omzet: 'Rp0,44 jt', pct: attention('49%'), kas: mask ? <Masked /> : 'Rp0' } },
];

// Kartu peringatan

const cashAlert = (
  <AlertCard
    tone="action"
    title="Selisih kas Rp150.000 di Depot Contoh 06 belum dijelaskan"
    source="Sumber: kas harian · data per 09.30 WIB"
    action={{ label: 'Minta penjelasan', href: HREF }}
  >
    Tercatat Rp812.000, disetor Rp662.000 pada 17 Nov. Finance menunggu penjelasan kepala depot sejak 21.30 WIB.
  </AlertCard>
);

// Kartu jawaban AI

const SPIKE_QUESTION = 'Kenapa omzet kemarin hampir sesuai target padahal 3 depot di bawah 90%?';

const bullet = (status?: DataStatus, note?: string) => (
  <DataPanel title="Omzet 1 s.d. 17 Nov vs target" status={status} source="Penjualan harian · data per 09.30 WIB">
    <Bullet value={170.5} target={178.5} max={200} maxLabel="Rp200 jt" />
    <p>Rp170,5 jt · 96% dari target berjalan Rp178,5 jt</p>
    {note ? <p className="type-caption text-text-2">{note}</p> : null}
  </DataPanel>
);
const spark = (status?: DataStatus) => (
  <DataPanel status={status} source="Omzet harian 11 s.d. 17 Nov · titik = hari terakhir · data per 09.30 WIB">
    <p className="flex items-center gap-3">
      <span className="type-kpi">{rupiahJt(9_430_000)}</span>
      <Sparkline points={[...KPI.trend]} delta="naik 5,7% dari Selasa lalu, 10 Nov" />
    </p>
  </DataPanel>
);
const ranked = (status?: DataStatus) => (
  <DataPanel status={status} source="% target omzet 17 Nov · data per 09.30 WIB">
    <RankedBars items={RANKED} />
  </DataPanel>
);
const diverging = (status?: DataStatus) => (
  <DataPanel status={status} source="Rupiah, 17 Nov · data per 09.30 WIB">
    <DivergingBars items={DIVERGING} />
  </DataPanel>
);
const multiples = (status?: DataStatus, items = MULTIPLES, source = 'Pita biru = 90 s.d. 110% target') => (
  <DataPanel status={status} source={source}>
    <SmallMultiples items={items} />
  </DataPanel>
);
const heat = (status?: DataStatus) => (
  <DataPanel status={status} source="Rata-rata galon per jam · 19 s.d. 104 galon · 21 Okt s.d. 17 Nov">
    <HeatGrid days={DAYS} hours={HOURS} values={GALON} unit="galon" />
  </DataPanel>
);
const table = (status?: DataStatus, rows = tableRows()) => (
  <DataPanel status={status} source="17 Nov · data per 09.30 WIB">
    <DenseTable columns={TABLE_COLUMNS} rows={rows} />
  </DataPanel>
);

/** Kit page "Komponen data dalam tujuh keadaan". */
export const DATA_ROWS: KitRow[] = [
  {
    name: 'Kartu angka utama (KPI)',
    description: 'Pertanyaan, angka, % target, bullet, 2 pembanding, sumber.',
    cells: {
      normal: kpi(),
      loading: kpi({ state: 'loading', label: 'Memuat omzet', sources: SOURCES_SALES }),
      empty: kpi({ state: 'empty', reason: 'Depot ini belum mencatat penjualan pada Selasa 17 Nov. Sinkron terakhir 17 Nov 13.10.' }),
      stale: kpi(STALE),
      partial: kpi({ state: 'partial', label: 'Belum lengkap, 9 dari 10 depot' }),
      hidden: kpi({
        state: 'hidden',
        reason: 'Angka omzet per operator memuat data kinerja perorangan. Terlihat oleh HQ dan pemilik data.',
      }),
      denied: kpi(denied('Sales', 'Data omzet', 'Finance dan Direksi')),
    },
  },
    {
      name: 'Bullet chart',
      description: 'Batang = aktual, garis tegak = target, latar = rentang.',
      cells: {
        normal: bullet(),
        loading: bullet({ state: 'loading', label: 'Memuat omzet bulan berjalan', sources: SOURCES_SALES }),
        empty: bullet({ state: 'empty', reason: 'Target November belum diisi HQ, jadi tidak ada pembanding.' }),
        stale: bullet(STALE),
        partial: bullet(
          { state: 'partial', label: 'Belum lengkap, 17 dari 30 hari' },
          'Batang belum mencakup 13 hari tersisa; garis tegak = target berjalan, bukan target bulan.',
        ),
        hidden: bullet({ state: 'hidden', reason: 'Target per operator bersifat pribadi.' }),
        denied: bullet(denied('Sales', 'Data omzet bulan berjalan', 'HQ')),
      },
    },
    {
      name: 'Sparkline',
      description: 'Garis 7 hari, titik = hari terakhir, tanpa sumbu.',
      cells: {
        normal: spark(),
        loading: spark({ state: 'loading', label: 'Memuat tren 7 hari', sources: SOURCES_SALES }),
        empty: spark({ state: 'empty', reason: 'Depot baru buka 16 Nov; garis butuh minimal 3 hari data.' }),
        stale: spark(STALE),
        partial: spark({ state: 'partial', label: 'Belum lengkap, titik 17 Nov tanpa Depot Contoh 10' }),
        hidden: spark({ state: 'hidden', reason: 'Tren per pelanggan tidak ditampilkan.' }),
        denied: spark(denied('Sales', 'Data tren 7 hari', 'HQ')),
      },
    },
    {
      name: 'Batang berperingkat',
      description: 'Nama di atas, batang selebar kolom, garis target 100%.',
      cells: {
        normal: ranked(),
        loading: ranked({ state: 'loading', label: 'Memuat liga depot', sources: SOURCES_TARGET }),
        empty: ranked({ state: 'empty', reason: 'Belum ada depot dengan data lengkap kemarin; liga tidak dibuat.' }),
        stale: ranked(STALE),
        partial: ranked({ state: 'partial', label: 'Belum lengkap, Depot Contoh 10 tidak diperingkat' }),
        hidden: ranked({ state: 'hidden', reason: 'Liga per operator memuat kinerja perorangan.' }),
        denied: ranked(denied('Sales', 'Data liga depot', 'HQ')),
      },
    },
    {
      name: 'Batang divergen',
      description: 'Biru di atas target, oranye terang di bawah.',
      cells: {
        normal: diverging(),
        loading: diverging({ state: 'loading', label: 'Memuat selisih per depot', sources: SOURCES_TARGET }),
        empty: diverging({ state: 'empty', reason: 'Target harian depot belum diatur; selisih tidak bisa dihitung.' }),
        stale: diverging(STALE),
        partial: diverging({ state: 'partial', label: 'Belum lengkap, Depot Contoh 10 tidak dihitung' }),
        hidden: diverging({ state: 'hidden', reason: 'Selisih per operator memuat kinerja perorangan.' }),
        denied: diverging(denied('Sales', 'Data selisih per depot', 'HQ')),
      },
    },
    {
      name: 'Small multiples dengan pita target',
      description: 'Satu skala untuk semua depot, pita 90 s.d. 110%.',
      cells: {
        normal: multiples(),
        loading: multiples({ state: 'loading', label: 'Memuat tren 14 hari per depot', sources: SOURCES_TARGET }),
        empty: multiples({ state: 'empty', reason: 'Depot belum punya 14 hari data; small multiple muncul setelah hari ke-3.' }),
        stale: multiples(STALE),
        partial: multiples(
          { state: 'partial', label: 'Belum lengkap, celah 17 Nov = data bolong' },
          [
            { name: 'Depot Contoh 10', points: [...STEADY.slice(0, 13), null], last: '17 Nov: belum lengkap', below: true },
            MULTIPLES[0]!,
          ],
          'Celah garis = data bolong, bukan nol',
        ),
        hidden: <NotApplicable>Grafik ini tidak memuat data pribadi, jadi tidak pernah disembunyikan.</NotApplicable>,
        denied: multiples(denied('Sales', 'Data tren 14 hari per depot', 'HQ')),
      },
    },
    {
      name: 'Heat grid jam × hari',
      description: 'Satu warna, 7 tingkat terang.',
      cells: {
        normal: heat(),
        loading: heat({ state: 'loading', label: 'Memuat galon per jam', sources: 'Penjualan per jam, 2 dari 3 sumber masuk' }),
        empty: heat({ state: 'empty', reason: 'Belum ada 4 minggu data; heat grid butuh minimal 7 hari.' }),
        stale: heat(STALE),
        partial: heat({ state: 'partial', label: 'Belum lengkap, minggu ini baru Sen s.d. Sel' }),
        hidden: heat({ state: 'hidden', reason: 'Pola jam per pelanggan tidak ditampilkan.' }),
        denied: heat(denied('Sales', 'Data galon per jam', 'HQ')),
      },
    },
    {
      name: 'Tabel padat',
      description: 'Angka tabular rata kanan; jadi kartu di bawah 640 px.',
      cells: {
        normal: table(),
        loading: table({ state: 'loading', label: 'Memuat rincian depot', sources: 'Penjualan dan kas harian, 2 dari 3 sumber masuk' }),
        empty: table({ state: 'empty', reason: 'Belum ada transaksi tercatat untuk tanggal yang dipilih.' }),
        stale: table(STALE),
        partial: table({ state: 'partial', label: 'Belum lengkap, 1 depot' }, [
          ...tableRows().slice(0, 2),
          { id: '10', cells: { depot: 'Depot Contoh 10', omzet: 'Rp0,41 jt', pct: attention('belum lengkap'), kas: attention('belum lengkap') } },
        ]),
        hidden: table(
          {
            state: 'hidden',
            partial: true,
            title: 'Kolom selisih kas disembunyikan',
            reason: 'Terlihat oleh Finance dan kepala depot. Baris tetap tampil, hanya kolomnya ditutup.',
          },
          tableRows(true),
        ),
        denied: table(denied('Sales', 'Data rincian depot', 'Finance')),
      },
    },
  {
    name: 'Kartu peringatan',
    description: 'Latar oranye muda untuk tindakan, kertas untuk info.',
    cells: {
      normal: cashAlert,
      loading: <DataState status={{ state: 'loading', label: 'Memuat peringatan kas', sources: 'Kas harian, 2 dari 3 sumber masuk' }} />,
      empty: (
        <EmptyNote title="Tidak ada peringatan aktif">
          Semua depot tersinkron dan tidak ada selisih kas per 09.30 WIB. Ini keadaan bersih, bukan data yang hilang.
        </EmptyNote>
      ),
      stale: <DataState status={STALE}>{cashAlert}</DataState>,
      partial: (
        <AlertCard
          tone="info"
          title="Peringatan belum bisa dipastikan untuk Depot Contoh 10"
          source="Sumber: status sinkron · data per 09.30 WIB"
          action={{ label: 'Lihat status sinkron', href: HREF }}
        >
          Data 17 Nov terputus 13.10 s.d. 21.00, jadi selisih kas depot ini belum dihitung.
        </AlertCard>
      ),
      hidden: (
        <AlertCard
          tone="action"
          title="Selisih kas Rp150.000 di Depot Contoh 06"
          source="Sumber: kas harian · data per 09.30 WIB"
          action={{ label: 'Minta penjelasan', href: HREF }}
        >
          Operator shift sore: <span className="text-label">nama disembunyikan</span>. Finance menunggu penjelasan sejak 21.30 WIB.
        </AlertCard>
      ),
      denied: <DataState status={denied('Sales', 'Data peringatan kas', 'Finance')} />,
    },
  },
  {
    name: 'Kartu jawaban AI dengan sumber',
    description: 'Rujukan [n] ke sumber dan data per; AI tidak berhitung.',
    cells: {
      normal: (
        <AiAnswer
          question={SPIKE_QUESTION}
          sources={[
            'Penjualan harian per depot · Depot Contoh 01, 17 Nov · data per 09.30 WIB, lengkap',
            'Target vs aktual, kolom omzet tanpa anomali · 9 depot, 17 Nov · data per 09.30 WIB, 9 dari 10 depot',
          ]}
        >
          Karena lonjakan di Depot Contoh 01: omzet Rp1,54 jt, 257% dari target harian Rp0,60 jt, saat acara bazar sekolah
          <Ref n={1} />. Tanpa lonjakan itu, omzet 9 depot Rp8,40 jt atau 88% dari target Rp9,50 jt
          <Ref n={2} />.
        </AiAnswer>
      ),
      loading: <AiAnswer question={SPIKE_QUESTION} status={{ state: 'loading', label: 'Mencari di 3 sumber data ops' }} />,
      empty: (
        <AiAnswer
          status={{
            state: 'empty',
            title: 'Belum ada pertanyaan',
            reason: (
              <>
                Contoh pertanyaan yang bisa dijawab dari data ops:
                <ul className="mt-1 list-disc pl-4">
                  <li>
                    <Button variant="link">Depot mana di bawah target minggu ini?</Button>
                  </li>
                  <li>
                    <Button variant="link">Berapa selisih kas kemarin?</Button>
                  </li>
                </ul>
              </>
            ),
          }}
        />
      ),
      stale: (
        <AiAnswer
          status={{ state: 'stale', label: 'Jawaban dari data per 08.55 WIB', action: 'Tanya ulang setelah sinkron' }}
          sources={['Stok gudang depot · data per 08.55 WIB, basi 35 menit']}
        >
          Stok tutup galon Depot Contoh 07 180 pcs, cukup sekitar 1,4 hari
          <Ref n={1} />.
        </AiAnswer>
      ),
      partial: (
        <AiAnswer
          question="Berapa margin bersih per depot bulan ini?"
          status={{ state: 'partial', label: 'Data belum cukup' }}
          footer="Sumber: biaya operasional dari Finance · 4 dari 10 depot · data per 09.30 WIB"
        >
          Data belum cukup. Biaya operasional November baru tercatat untuk 4 dari 10 depot (terakhir masuk 15 Nov). Saya tidak
          menebak margin. Yang tersedia sekarang: omzet per depot 1 s.d. 17 Nov.
        </AiAnswer>
      ),
      hidden: (
        <AiAnswer
          question="Siapa pelanggan terbesar Depot Contoh 02?"
          status={{ state: 'hidden', partial: true, title: 'Nama pelanggan disembunyikan' }}
          sources={['Penjualan per pelanggan · 11 s.d. 17 Nov · data per 09.30 WIB']}
        >
          Pelanggan terbesar membeli 42 galon dalam 7 hari
          <Ref n={1} />. Nama dan nomor tidak ditampilkan untuk peran Anda.
        </AiAnswer>
      ),
      denied: (
        <AiAnswer
          question="Berapa gaji operator Depot Contoh 07?"
          status={{
            state: 'denied',
            role: 'Sales',
            title: 'AI tidak menjawab: akses ditolak',
            reason: 'Data gaji hanya untuk HR dan Finance. AI tidak menjawab dari data yang tidak boleh Anda lihat.',
          }}
        />
      ),
    },
  },
];
