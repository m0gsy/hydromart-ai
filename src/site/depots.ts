// The depots that have a page of their own (/depot/<slug>): those the shop's public list shows with an address, hours and a
// place on the map. The street, hours and place come from that list (28 December 2026), completed from the banners in the
// depots' own photos where they can be read. `daerah` is the village and district, blank where neither settled it. A
// depot's own phone number is left out on purpose: the shop's list hides it too.
import type { PhotoPlace } from './photos';

export type Depot = {
  slug: string;
  /** The name in content.ts (wilayah), which this page is linked from. */
  nama: string;
  jalan: string;
  daerah: string;
  kota: string;
  pos: string;
  lat: number;
  lng: number;
  foto?: PhotoPlace;
};

/** The same at every depot, every day; only the Friday break starts earlier. */
export const jam = { buka: '08.00', tutup: '21.00', istirahat: '12.00 s.d. 13.00', istirahatJumat: '11.30 s.d. 13.00' } as const;

export const DEPOTS: readonly Depot[] = [
  { slug: 'agus-salim', nama: 'Agus Salim', jalan: 'Jl. KH. Agus Salim No. 44', daerah: 'Bekasi Jaya, Bekasi Timur', kota: 'Kota Bekasi', pos: '17112', lat: -6.22963, lng: 107.01067 },
  { slug: 'bintara-jaya', nama: 'Bintara Jaya', jalan: 'Jl. Bintara Jaya No. 7', daerah: 'Bintara Jaya, Bekasi Barat', kota: 'Kota Bekasi', pos: '', lat: -6.23965, lng: 106.94583 },
  { slug: 'galaksi', nama: 'Galaksi', jalan: 'Jl. Nusa Indah Raya, Taman Galaxy, Ruko Blok U 57, RT 007/RW 014', daerah: 'Jaka Setia, Bekasi Selatan', kota: 'Kota Bekasi', pos: '17147', lat: -6.25673, lng: 106.97236 },
  { slug: 'jatiasih', nama: 'Jatiasih', jalan: 'Jl. Swatantra II B No. 3, RT 001/RW 001', daerah: 'Jatiasih', kota: 'Kota Bekasi', pos: '', lat: -6.29018, lng: 106.96406, foto: 'depotJatiasih' },
  { slug: 'jatibening-ii', nama: 'Jatibening II', jalan: 'Jl. Jati Utama Raya', daerah: 'Jatibening, Pondok Gede', kota: 'Kota Bekasi', pos: '17412', lat: -6.26149, lng: 106.93716 },
  { slug: 'jatikramat', nama: 'Jatikramat', jalan: 'Jl. Permata Raya No. 2', daerah: 'Jatikramat, Jatiasih', kota: 'Kota Bekasi', pos: '17421', lat: -6.27928, lng: 106.94381, foto: 'depot' },
  { slug: 'jatiwaringin', nama: 'Jatiwaringin', jalan: 'Jl. Komp. BDN No. 48, RT 001/RW 008', daerah: 'Jatiwaringin, Pondok Gede', kota: 'Kota Bekasi', pos: '17411', lat: -6.28099, lng: 106.91390 },
  { slug: 'kayuringin', nama: 'Kayuringin', jalan: 'Jl. Gabus Raya No. 204', daerah: 'Kayuringin Jaya, Bekasi Selatan', kota: 'Kota Bekasi', pos: '17144', lat: -6.24684, lng: 106.98628, foto: 'depotKayuringin' },
  { slug: 'kincan', nama: 'Kincan', jalan: 'Jl. Kincan Raya No. 1-B', daerah: '', kota: 'Kota Bekasi', pos: '', lat: -6.25240, lng: 106.94402 },
  { slug: 'metland-cibitung', nama: 'Metland Cibitung', jalan: 'Jl. Metland Cibitung No. 9 Blok C3.A', daerah: 'Wanajaya, Cibitung', kota: 'Kab. Bekasi', pos: '', lat: -6.25555, lng: 107.10494, foto: 'papanMetland' },
  { slug: 'muchtar-tabrani', nama: 'Muchtar Tabrani', jalan: 'Jl. KH. Muchtar Tabrani', daerah: 'Bekasi Utara', kota: 'Kota Bekasi', pos: '17122', lat: -6.21540, lng: 107.00318 },
  { slug: 'pekayon', nama: 'Pekayon', jalan: 'Jl. Ketapang Raya No. 4 Blok DD 28, RT 08/RW 04', daerah: 'Pekayon Jaya, Bekasi Selatan', kota: 'Kota Bekasi', pos: '17148', lat: -6.26218, lng: 106.98263, foto: 'tabungFilter' },
  { slug: 'perumnas-i', nama: 'Perumnas I', jalan: 'Jl. Nangka Raya No. 20', daerah: 'Bekasi Barat', kota: 'Kota Bekasi', pos: '', lat: -6.23174, lng: 106.98248 },
  { slug: 'perumnas-iii', nama: 'Perumnas III', jalan: 'Jl. Nusantara Raya No. 25', daerah: 'Aren Jaya, Bekasi Timur', kota: 'Kota Bekasi', pos: '17111', lat: -6.24393, lng: 107.03842, foto: 'papanPerumnas' },
  { slug: 'puri-gading', nama: 'Puri Gading', jalan: 'Ruko Puri Gading PG 1 No. 10', daerah: 'Jatimelati, Pondok Melati', kota: 'Kota Bekasi', pos: '17415', lat: -6.31168, lng: 106.93877, foto: 'depotPuriGadingLebar' },
  { slug: 'ratna', nama: 'Ratna', jalan: 'Jl. Dr. Ratna No. 2', daerah: '', kota: 'Kota Bekasi', pos: '', lat: -6.26733, lng: 106.94966, foto: 'depotRatnaLebar' },
  { slug: 'rawalumbu', nama: 'Rawalumbu', jalan: 'Jl. Bojong Permai Raya Blok E 20 No. 10', daerah: 'Bojong Rawalumbu, Rawalumbu', kota: 'Kota Bekasi', pos: '', lat: -6.28647, lng: 107.00235, foto: 'depotRawalumbu' },
  { slug: 'wisma-asri', nama: 'Wisma Asri', jalan: 'Jl. Taman Wisma Asri, Ruko 13 C', daerah: 'Teluk Pucung, Bekasi Utara', kota: 'Kota Bekasi', pos: '17121', lat: -6.21584, lng: 107.02536, foto: 'depotWismaAsri' },
  { slug: 'palmerah-utara', nama: 'Palmerah Utara', jalan: 'Jl. Palmerah Utara No. 6A, RT 12/RW 16', daerah: 'Palmerah', kota: 'Jakarta Barat', pos: '11480', lat: -6.20188, lng: 106.79328, foto: 'depotPalmerah' },
  { slug: 'sumur-batu', nama: 'Sumur Batu', jalan: 'Jl. Sumur Batu Raya No. 53, RT 2/RW 3', daerah: 'Sumur Batu, Kemayoran', kota: 'Jakarta Pusat', pos: '10640', lat: -6.16605, lng: 106.86673, foto: 'depotSumurBatu' },
  { slug: 'bojong-kulur', nama: 'Bojong Kulur', jalan: 'Jl. Letda Natsir No. 1', daerah: 'Bojong Kulur, Gunung Putri', kota: 'Kab. Bogor', pos: '', lat: -6.33499, lng: 106.96677, foto: 'depotBojong' },
  { slug: 'klapanunggal', nama: 'Klapanunggal', jalan: 'Jl. Arjuno Raya, Grand Kahuripan Blok AE No. 28', daerah: 'Klapanunggal', kota: 'Kab. Bogor', pos: '', lat: -6.44752, lng: 106.96315 },
];

export const depotPath = (d: Pick<Depot, 'slug'>): string => `/depot/${d.slug}`;
export const depotBySlug = (slug: string): Depot | undefined => DEPOTS.find((d) => d.slug === slug);
export const depotByName = (nama: string): Depot | undefined => DEPOTS.find((d) => d.nama === nama);

/** "Bekasi" for "Kota Bekasi" and "Kab. Bekasi": what people type. */
export const kotaPendek = (d: Pick<Depot, 'kota'>): string => d.kota.replace(/^(Kota|Kab\.) /, '');
export const alamat = (d: Depot): string => `${[d.jalan, d.daerah, d.kota].filter(Boolean).join(', ')}${d.pos ? ` ${d.pos}` : ''}`;

/** The nearest other depots as the crow flies, with the distance in km. */
export const nearest = (d: Depot, n: number): { depot: Depot; km: number }[] => {
  const rad = Math.PI / 180;
  const km = (o: Depot): number => {
    const x = (o.lng - d.lng) * rad * Math.cos(((o.lat + d.lat) / 2) * rad);
    return 6371 * Math.hypot(x, (o.lat - d.lat) * rad);
  };
  return DEPOTS.filter((o) => o.slug !== d.slug)
    .map((depot) => ({ depot, km: km(depot) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, n);
};

/** The title and description search engines see. */
export const depotMeta = (d: Depot): { title: string; metaTitle: string; metaDescription: string } => ({
  title: `Depot ${d.nama}`,
  metaTitle: `Depot HYDROMART ${d.nama}, ${kotaPendek(d)}: alamat dan jam buka`,
  metaDescription: `Depot air minum isi ulang HYDROMART ${d.nama} di ${alamat(d)}. Buka setiap hari pukul ${jam.buka} s.d. ${jam.tutup} WIB. Lihat peta atau pesan antar.`,
});
