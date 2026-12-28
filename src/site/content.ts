// Every number, price and company fact of depothydromart.id, in one place: the pages read them from here and type none
// themselves (content.test.ts holds them to that). Facts as the owner gave them on 21 December 2026.
// The WhatsApp number, the privacy address and the contact email are not here: they are settings of the deployment
// (LEAD_FORM_WA_NUMBER, SITE_PRIVACY_URL, SITE_CONTACT_EMAIL), shared with the form.

/** The Paket Owner price for exhibitions and events, on every page at once: through 31 December 2026 WIB (owner, 8 and 26 December 2026). */
export const promoAktif = (): boolean => Date.now() < Date.parse('2027-01-01T00:00:00+07:00');

/**
 * The proposal PDF behind "Unduh proposal (PDF)" on /peluang, a file of public/brand; null hides the button. The Paket Owner
 * proposal of 25 May 2026, published as it is by the owner's decision of 25 December 2026; when the promo ends its address gives
 * the copy without the promo price (brandFile, owner, 26 December 2026).
 */
export const proposalPdf: string | null = 'proposal-paket-owner.pdf';

export const owner = {
  harga: 'Rp388 juta',
  promo: 'Rp350 juta',
  untuk: 'satu depot',
  manfaat: [
    'Tanpa biaya royalti dan tanpa biaya manajemen.',
    'Dikelola sendiri atau dikelola tim HYDROMART.',
    'Karyawan depot bisa disiapkan tim pusat.',
    'Pelatihan teknis dan penjualan untuk Anda dan karyawan depot.',
    'Branding depot lengkap dan pendampingan pemasaran di area depot.',
    'Media filter HYDRO bersertifikat halal MUI, dan sertifikat uji lab air minum.',
  ],
  milik: 'Depot milik Anda sendiri, peralatannya menjadi aset Anda.',
} as const;

const slot = { harga: 'Rp100 juta', jumlah: 20, senilai: 'Rp2 miliar', depot: 4 } as const;
const bagi = { mitra: 70, pengelola: 30 } as const;

export const group = {
  slot,
  bagi,
  bagiSebutan: `Bagi hasil: ${bagi.mitra} persen investor, ${bagi.pengelola} persen PT HKP`,
  /** The card on the Beranda. */
  untuk: 'Untuk investor sibuk yang tidak ingin mengelola depot.',
  ringkas: [
    'Minimal 1 slot, maksimal bebas.',
    'Anda menjadi pemegang saham PT.',
    'Depot dikelola PT Hydromart Kelola Profesional.',
    `Bagi hasil ${bagi.mitra}% investor, ${bagi.pengelola}% pengelola.`,
    'Dividen dibagikan setahun sekali.',
  ],
  /** The section on /peluang. */
  judul: 'Paket Group, untuk investor yang sibuk',
  pengantar:
    'Untuk Anda yang ingin berinvestasi di depot HYDROMART tanpa mengelolanya sendiri. Beberapa investor memiliki bersama sejumlah depot melalui satu perseroan terbatas (PT), dan depotnya dikelola PT Hydromart Kelola Profesional (HKP).',
  minimal: 'Setiap investor membeli minimal 1 slot, maksimal bebas.',
  membuka: `${slot.jumlah} slot senilai ${slot.senilai} membuka ${slot.depot} depot.`,
  bagian: [`${bagi.mitra}% untuk investor`, `${bagi.pengelola}% untuk PT HKP sebagai pengelola`],
  dividen: 'Dividen dibagikan setahun sekali, selama Anda menjadi pemegang saham.',
  pokok: [
    'Berbadan hukum perseroan terbatas (PT).',
    'Anda menjadi pemegang saham sesuai jumlah slot yang dibeli.',
    'Depot dikelola PT Hydromart Kelola Profesional (HKP).',
    'Saham bisa diwariskan.',
  ],
} as const;

/** Owner against Group on /peluang. A cell is plain text, or [bold, rest]; an empty cell stays empty. */
export type Sel = string | readonly [tebal: string, sisa: string];
export const banding = (promo: boolean): readonly { baris: string; owner: Sel; group: Sel }[] => [
  { baris: 'Cocok untuk', owner: 'Anda yang ingin memiliki depot sendiri.', group: 'Investor sibuk yang tidak ingin mengelola depot.' },
  { baris: 'Kepemilikan', owner: owner.milik, group: 'Anda menjadi pemegang saham PT, sesuai jumlah slot yang dibeli.' },
  {
    baris: 'Biaya',
    owner: [`${owner.harga} untuk ${owner.untuk}.`, promo ? `Promo khusus pameran dan event ${owner.promo}.` : ''],
    group: [`${slot.harga} per slot.`, 'Minimal 1 slot, maksimal bebas.'],
  },
  { baris: 'Jumlah depot', owner: 'Satu depot.', group: `${slot.depot} depot, dibiayai ${slot.jumlah} slot senilai ${slot.senilai}.` },
  { baris: 'Pengelolaan', owner: 'Dikelola sendiri atau dikelola tim HYDROMART.', group: 'Dikelola PT Hydromart Kelola Profesional (HKP).' },
  { baris: 'Royalti dan bagi hasil', owner: 'Tanpa biaya royalti dan tanpa biaya manajemen.', group: `Bagi hasil ${bagi.mitra}% investor, ${bagi.pengelola}% PT HKP.` },
  { baris: 'Pembagian dividen', owner: '', group: 'Setahun sekali, selama Anda menjadi pemegang saham. Saham bisa diwariskan.' },
];

export const perusahaan = {
  nama: 'PT Indowater Air Minum',
  stpw: 'PB-UMKU 912010986288800000009',
  stpwTanggal: '22 Agustus 2023',
  logoWaralaba: 'WI-0016416-737',
  alamat: 'Jl. KH Noer Ali No. 1B, Jakasampurna, Bekasi Barat, Bekasi 17145',
  jamKerja: '08.00 s.d. 17.00 WIB',
} as const;
/** Where customers order water, the brand's other site (in the footer by the owner's decision of 27 December 2026), and its Instagram. */
export const toko = 'https://hydromart-digital.com/';
export const instagram = 'https://www.instagram.com/hydromart.id/';
/** A depot's place on Google Maps, for the depot pages (owner's plan of 28 December 2026). Ready for an attribute. */
export const peta = (lat: number, lng: number): string => `https://www.google.com/maps/search/?api=1&amp;query=${lat},${lng}`;

export const biayaDepot = `Bergantung pada paket. Paket Owner ${owner.harga} untuk ${owner.untuk}, Paket Group ${slot.harga} per slot. Biaya resmi tiap paket tercantum di prospektus.`;

/**
 * The depots by region. `jumlah` is the owner's count per 21 December 2026; `depot` is the last list of names (7 December
 * 2026, corrected by the owner on 26 December: Rengasdengklok counts under Bekasi, Sumur Batu is open). That list is
 * shorter, so the two do not add up: a region shows its count, never the number of its names. `judul` heads the names
 * where the heading says more than the region's name.
 */
export type Wilayah = { id: string; nama: string; jumlah: number; judul?: string; sebutan?: string; depot: readonly string[] };
export const depotPer = '21 Desember 2026';
export const wilayah: readonly Wilayah[] = [
  {
    id: 'bekasi',
    nama: 'Bekasi',
    jumlah: 23,
    depot: ['Agus Salim', 'Bintara Jaya', 'Galaksi', 'Jatiasih', 'Jatibening II', 'Jatikramat', 'Jatiwaringin', 'Kayuringin', 'Kincan', 'Metland Cibitung', 'Muchtar Tabrani', 'Pekayon', 'Perumnas I', 'Perumnas III', 'Pondok Ungu', 'Puri Gading', 'Ratna', 'Rawalumbu', 'Rengasdengklok', 'Wisma Asri'],
  },
  {
    id: 'tangerang',
    nama: 'Tangerang',
    judul: 'Tangerang dan Tangerang Selatan',
    jumlah: 13,
    depot: ['Dasana Indah', 'Jombang Ciputat', 'Kencana Loka', 'Menjangan Ciputat', 'Nusaloka', 'Pasar Kemis', 'Tigaraksa'],
  },
  { id: 'jakarta', nama: 'Jakarta', jumlah: 6, depot: ['Joglo', 'Lenteng Agung', 'Palmerah Utara', 'Pegangsaan Dua', 'Radio Dalam', 'Srengseng', 'Sumur Batu', 'Taman Sari', 'Tanjung Barat', 'Tebet'] },
  { id: 'bogor', nama: 'Bogor', jumlah: 6, depot: ['Bojong Kulur', 'Ciomas Permai', 'Kencana', 'Klapanunggal', 'Tanah Baru'] },
  { id: 'depok', nama: 'Depok', jumlah: 6, depot: ['Beji', 'Mahoni', 'Pal', 'Pengasinan', 'Tugu Cimanggis'] },
  { id: 'lain', nama: 'Sragen', sebutan: 'Sragen, Jawa Tengah', judul: 'Sragen, Jawa Tengah', jumlah: 1, depot: ['Masjid Alfalah'] },
];
export const jumlahDepot: number = wilayah.reduce((n, w) => n + w.jumlah, 0);
