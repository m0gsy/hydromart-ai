// The photos of the site: the owner's own pictures of real depots, cropped so no car plate, timestamp or child shows.
// A place whose photo has not arrived is left out of its page (parts.ts, photo()).
// `depot` is the caption of the design ("nama depot, kota"), only where a sign in the photo,
// its video or the proposal names the depot.
export type Photo = { file: string; w: number; h: number; alt: string; depot?: string };

export const PHOTOS = {
  depotTegak: { file: 'foto-depot-tegak.webp', w: 700, h: 1042, alt: 'Depot HYDROMART dengan papan nama hijau biru dan pintu terbuka' },
  depot: { file: 'foto-depot.webp', w: 1600, h: 1000, alt: 'Depot HYDROMART tampak depan dengan mobil operasional di halamannya', depot: 'Jatikramat, Bekasi' },
  depotMetland: { file: 'foto-depot-metland-cibitung.webp', w: 640, h: 640, alt: 'Depot HYDROMART Metland Cibitung di deretan ruko' },
  papanMetland: { file: 'foto-depot-metland-cibitung-lebar.webp', w: 1110, h: 832, alt: 'Papan nama dan spanduk harga depot HYDROMART Metland Cibitung', depot: 'Metland Cibitung, Bekasi' },
  depotPuriGading: { file: 'foto-depot-puri-gading.webp', w: 780, h: 780, alt: 'Papan nama depot HYDROMART Puri Gading' },
  depotPerumnas: { file: 'foto-depot-perumnas-iii.webp', w: 900, h: 900, alt: 'Depot HYDROMART Perumnas III tampak depan' },
  papanPerumnas: { file: 'foto-papan-perumnas-iii.webp', w: 900, h: 675, alt: 'Papan nama dan neon box HYDROMART Halal dan Higienis', depot: 'Perumnas III, Bekasi' },
  depotBojong: { file: 'foto-depot-bojong-kulur.webp', w: 1190, h: 892, alt: 'Depot HYDROMART Bojong Kulur dengan lemari pengisian, galon, dan motor antar' },
  galonBojong: { file: 'foto-galon-bojong-kulur.webp', w: 580, h: 435, alt: 'Galon terisi di dalam depot dan motor antar dengan keranjang galon', depot: 'Bojong Kulur, Bogor' },
  timBojong: { file: 'foto-tim-bojong-kulur.webp', w: 540, h: 520, alt: 'Tiga anggota tim depot berseragam HYDROMART menyiapkan motor antar' },
  timBojongLebar: { file: 'foto-tim-bojong-kulur-lebar.webp', w: 720, h: 540, alt: 'Tiga anggota tim depot berseragam HYDROMART di depan lemari pengisian' },
  pengisian: { file: 'foto-pengisian.webp', w: 502, h: 502, alt: 'Galon di lemari pengisian depot, dengan petugas yang mengisinya' },
  pengisianTegak: { file: 'foto-pengisian-tegak.webp', w: 435, h: 544, alt: 'Galon di dalam lemari pengisian depot, dengan petugas di belakangnya' },
  depotSumurBatu: { file: 'foto-depot-sumur-batu.webp', w: 1200, h: 900, alt: 'Papan nama besar depot HYDROMART Sumur Batu', depot: 'Sumur Batu, Jakarta' },
  depotRawalumbu: { file: 'foto-depot-rawalumbu.webp', w: 1200, h: 900, alt: 'Depot HYDROMART Rawalumbu dengan papan nama dan spanduk harga', depot: 'Rawalumbu, Bekasi' },
  depotWismaAsri: { file: 'foto-depot-wisma-asri.webp', w: 1170, h: 877, alt: 'Depot HYDROMART Wisma Asri di deretan ruko', depot: 'Wisma Asri, Bekasi' },
  depotKayuringin: { file: 'foto-depot-kayuringin.webp', w: 1200, h: 900, alt: 'Depot HYDROMART Kayuringin tampak depan', depot: 'Kayuringin, Bekasi' },
  depotJatiasih: { file: 'foto-depot-jatiasih.webp', w: 1200, h: 900, alt: 'Depot HYDROMART Jatiasih dengan spanduk harga', depot: 'Jatiasih, Bekasi' },
  depotPuriGadingLebar: { file: 'foto-depot-puri-gading-lebar.webp', w: 880, h: 660, alt: 'Papan nama dan spanduk depot HYDROMART Puri Gading', depot: 'Puri Gading, Bekasi' },
  depotRatnaLebar: { file: 'foto-depot-ratna-lebar.webp', w: 920, h: 690, alt: 'Depot HYDROMART Ratna tampak depan', depot: 'Ratna, Bekasi' },
  depotPalmerah: { file: 'foto-depot-palmerah-utara.webp', w: 1040, h: 780, alt: 'Papan nama depot HYDROMART Palmerah Utara', depot: 'Palmerah Utara, Jakarta' },
  depotTamanSari: { file: 'foto-depot-taman-sari.webp', w: 720, h: 540, alt: 'Lemari pengisian di dalam depot HYDROMART Taman Sari', depot: 'Taman Sari, Jakarta' },
  petugasJoglo: { file: 'foto-petugas-joglo.webp', w: 720, h: 540, alt: 'Petugas depot berseragam HYDROMART membawa galon terisi', depot: 'Joglo, Jakarta' },
  petugasBeji: { file: 'foto-petugas-beji.webp', w: 720, h: 540, alt: 'Petugas depot menangani galon di lemari depot', depot: 'Beji, Depok' },
  depotMobil: { file: 'foto-depot-mobil.webp', w: 1200, h: 900, alt: 'Depot HYDROMART dengan mobil operasional di depannya' },
  depotPapanH: { file: 'foto-depot-papan-h.webp', w: 1200, h: 900, alt: 'Papan nama depot HYDROMART dengan logo H' },
  trukTangki: { file: 'foto-truk-tangki.webp', w: 912, h: 684, alt: 'Truk tangki HYDROMART di jalan' },
  mesinFilter: { file: 'foto-filter-joglo.webp', w: 720, h: 450, alt: 'Dua tabung filter HYDRO di depan tangki air', depot: 'Joglo, Jakarta' },
  tabungFilter: { file: 'foto-filter-pekayon.webp', w: 720, h: 900, alt: 'Tabung filter HYDRO dengan pipa dan alat ukur tekanan', depot: 'Pekayon, Bekasi' },
  tangkiFilter: { file: 'foto-tangki-filter.webp', w: 840, h: 525, alt: 'Tangki air, pompa, dan tabung filter HYDRO di dalam depot' },
  ujiLab: { file: 'foto-uji-lab.webp', w: 720, h: 450, alt: 'Laporan pengujian laboratorium yang dipajang di dinding depot', depot: 'Laporan uji lab November 2023, Kencana Loka, Tangerang Selatan' },
  sertifikatHalal: { file: 'foto-sertifikat.webp', w: 720, h: 450, alt: 'Ketetapan halal Majelis Ulama Indonesia untuk produk HYDRO, dalam bingkai', depot: 'Ketetapan halal MUI, Joglo, Jakarta' },
  pelatihan: { file: 'foto-pelatihan-kencana-loka.webp', w: 1140, h: 855, alt: 'Tim depot berseragam HYDROMART berdiskusi di meja depot', depot: 'Kencana Loka, Tangerang Selatan' },
  timKencanaLoka: { file: 'foto-tim-kencana-loka.webp', w: 1070, h: 802, alt: 'Tim depot membahas catatan bersama di depot', depot: 'Kencana Loka, Tangerang Selatan' },
  pelatihanTeknis: { file: 'foto-pelatihan-kantor.webp', w: 1200, h: 900, alt: 'Pelatih berseragam HYDROMART mengajar tim di ruang rapat' },
  pelatihanMateri: { file: 'foto-pelatihan-materi.webp', w: 1140, h: 855, alt: 'Tim menyimak materi pelatihan di layar' },
  pelatihanMeja: { file: 'foto-pelatihan-meja.webp', w: 1200, h: 900, alt: 'Pelatih menunjuk materi di layar di depan tim' },
  timDepot: { file: 'foto-tim-depot.webp', w: 1200, h: 750, alt: 'Tim depot berseragam HYDROMART berfoto bersama' },
  timDepotTegak: { file: 'foto-tim-depot-tegak.webp', w: 880, h: 1100, alt: 'Tim depot HYDROMART berfoto bersama sambil mengacungkan jempol' },
  pertemuan: { file: 'foto-pertemuan.webp', w: 1200, h: 900, alt: 'Peserta pertemuan berfoto di depan visi, misi, dan budaya HYDRO' },
  pengarahan: { file: 'foto-pengarahan.webp', w: 780, h: 585, alt: 'Tim depot duduk bersama mendengarkan pengarahan' },
  pengajian: { file: 'foto-pengajian.webp', w: 1200, h: 900, alt: 'Tim depot berfoto bersama setelah pengajian' },
  makanBersama: { file: 'foto-makan-bersama.webp', w: 1200, h: 900, alt: 'Tim depot makan bersama di dalam depot' },
} as const satisfies Record<string, Photo>;

/** The photos of the design that have not arrived. To fill a place, move its name from here into PHOTOS with its file: the page shows it by itself. */
export const AWAITED = ['pelanggan', 'pembukaan', 'kantor', 'mediaFilter', 'pabrik', 'serahTerima', 'pembukaanBaru', 'mitraTim'] as const;
export type PhotoPlace = keyof typeof PHOTOS | (typeof AWAITED)[number];
export const photoAt = (place: PhotoPlace): Photo | undefined => (PHOTOS as Partial<Record<PhotoPlace, Photo>>)[place];

/** The owner's depot clips, 540 x 960 and without their sound: the music is not ours to publish. The poster is `video-<name>.webp`. */
export const VIDEOS = [
  { name: 'beji', title: 'Beji, Depok' },
  { name: 'bojong-kulur', title: 'Bojong Kulur, Bogor' },
  { name: 'ciomas-permai', title: 'Ciomas Permai, Bogor' },
  { name: 'jatiasih', title: 'Jatiasih, Bekasi' },
  { name: 'jatibening', title: 'Jatibening II, Bekasi' },
  { name: 'jatikramat', title: 'Jatikramat, Bekasi' },
  { name: 'joglo', title: 'Joglo, Jakarta' },
  { name: 'kencana-loka', title: 'Kencana Loka, Tangerang Selatan' },
  { name: 'nusaloka', title: 'Nusaloka, Tangerang Selatan' },
  { name: 'pekayon', title: 'Pekayon, Bekasi' },
  { name: 'perumnas-1', title: 'Perumnas I, Bekasi' },
  { name: 'pondok-ungu', title: 'Pondok Ungu, Bekasi' },
  { name: 'ratna', title: 'Ratna, Bekasi' },
  { name: 'taman-sari', title: 'Taman Sari, Jakarta' },
  { name: 'pelatihan', title: 'Pelatihan tim' },
] as const;
