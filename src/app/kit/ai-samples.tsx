// Kit page 5 (Desain Akrab, PDF page 5): the AI components in their own states, with the PDF's sample texts.
import { AiSuggestion, AiSuggestionInsufficient, LeadCard, RegionList, type Region } from '@/components/ai';

/** Kartu skor lead: Panas, Hangat, Dingin and a postponed score. */
export function Leads() {
  return (
    <div className="grid grid-cols-1 gap-3 @min-[48rem]:grid-cols-2 @min-[80rem]:grid-cols-4">
      <LeadCard
        name="Ibu Ratna Sari"
        meta="Bekasi Barat"
        score="panas"
        reasons={['direferensikan mitra aktif', 'lokasi milik sendiri', 'rencana mulai 1 s.d. 3 bulan']}
      />
      <LeadCard
        name="Ibu Sri Wahyuni"
        meta="Cikarang"
        score="hangat"
        reasons={['isi formulir lengkap', 'modal Rp150 s.d. 300 jt, sesuai paket', 'belum punya lokasi']}
      />
      <LeadCard
        name="Bpk. Agus Pranoto"
        meta="Depok"
        score="dingin"
        reasons={['kisaran modal belum diisi', 'belum punya lokasi']}
      />
      <LeadCard name="Ibu Lestari" meta="Karawang" score="ditunda" reasons={['skor ditunda: nomor sama dengan lead lain']} />
    </div>
  );
}

/** Kartu saran AI: Baru, Diterima, Diabaikan, Data belum cukup. */
export function Suggestions() {
  const cells: [string, React.ReactNode][] = [
    ['Baru', <AiSuggestion key="baru" title="Tugaskan ke Dimas lalu telepon sebelum 11.00." basis="Dasar: beban Dimas 4 lead, Sinta 6; lewat SLA 3 jam." />],
    [
      'Diterima',
      <AiSuggestion
        key="diterima"
        title="Kirim draf perjanjian, jadwalkan tanda tangan Kam 19 Nov 10.00."
        basis="Dasar: masa 14 hari selesai 18 Nov; lokasi lolos survei."
        outcome={{ kind: 'accepted', by: 'Dimas', at: '09.12' }}
      />,
    ],
    [
      'Diabaikan',
      <AiSuggestion
        key="diabaikan"
        title="Undang ke konsultasi tatap muka minggu ini."
        basis="Dasar: Cileungsi peringkat 1 wilayah peluang."
        outcome={{ kind: 'dismissed', by: 'Sinta', at: '08.50', reason: 'sudah ditelepon' }}
      />,
    ],
    [
      'Data belum cukup',
      <AiSuggestionInsufficient key="kurang" title="Saran untuk Ibu Lestari?" source="CRM. Data per 09.30 WIB.">
        Saran ditunda karena nomornya sama dengan lead lain. Gabungkan dulu, lalu AI menilai ulang.
      </AiSuggestionInsufficient>,
    ],
  ];
  return (
    <div className="grid grid-cols-1 gap-3 @min-[48rem]:grid-cols-2 @min-[80rem]:grid-cols-4">
      {cells.map(([name, cell]) => (
        <figure key={name} data-suggestion={name} className="flex min-w-0 flex-col gap-2">
          <figcaption className="type-kicker text-label">{name}</figcaption>
          {cell}
        </figure>
      ))}
    </div>
  );
}

const near = (km: string, leads: number) => `Depot terdekat ${km} km. Lead aktif: ${leads}`;
const REGIONS: Region[] = [
  { name: 'Cileungsi', area: 'Kab. Bogor', estimate: { value: 2400, label: '2.400 galon per hari' }, detail: near('7,8', 1) },
  { name: 'Cikarang Utara', area: 'Kab. Bekasi', estimate: { value: 2150, label: '2.150 galon per hari' }, detail: near('9,4', 2) },
  { name: 'Setu', area: 'Kab. Bekasi', estimate: { value: 1900, label: '1.900 galon per hari' }, detail: near('5,1', 0) },
  { name: 'Babelan', area: 'Kab. Bekasi', estimate: { value: 1750, label: '1.750 galon per hari' }, detail: near('6,6', 0) },
  { name: 'Jatisampurna', area: 'Kota Bekasi', estimate: { value: 1500, label: '1.500 galon per hari' }, detail: near('3,9', 0) },
  { name: 'Cibitung', area: 'Kab. Bekasi', estimate: { value: 1350, label: '1.350 galon per hari' }, detail: near('4,2', 1) },
  {
    name: 'Klari',
    area: 'Kab. Karawang',
    note: 'Data rumah tangga kecamatan ini belum masuk model; tidak diperingkat.',
    detail: near('14,0', 1),
  },
];

/** Daftar wilayah peluang, with its footnote. */
export function Regions() {
  return (
    <RegionList
      items={REGIONS}
      footnote="Perkiraan model wilayah AI pencari mitra, data rumah tangga BPS [TAHUN]. Lokasi 10 depot HYDROMART, versi 17 Nov. Data per 09.30 WIB. Perkiraan, bukan penjualan."
    />
  );
}
