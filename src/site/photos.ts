// The photos of the site: the owner's own pictures of real depots, cropped so no car plate, timestamp or child shows.
// A place whose photo has not arrived is left out of its page (parts.ts, photo()).
// `depot` is the caption of the design ("nama depot, kota"), only where a sign in the photo or the proposal names the depot.
export type Photo = { file: string; w: number; h: number; alt: string; depot?: string };

export const PHOTOS = {
  depotTegak: { file: 'foto-depot-tegak.webp', w: 700, h: 1042, alt: 'Depot HYDROMART dengan papan nama hijau biru dan pintu terbuka' },
  depot: { file: 'foto-depot.webp', w: 1600, h: 1000, alt: 'Depot HYDROMART tampak depan dengan mobil operasional di halamannya', depot: 'Jatikramat, Bekasi' },
  depotMetland: { file: 'foto-depot-metland-cibitung.webp', w: 640, h: 640, alt: 'Depot HYDROMART Metland Cibitung di deretan ruko' },
  papanMetland: { file: 'foto-depot-metland-cibitung-lebar.webp', w: 1110, h: 832, alt: 'Papan nama dan spanduk harga depot HYDROMART Metland Cibitung', depot: 'Metland Cibitung, Bekasi' },
  depotRatna: { file: 'foto-depot-ratna.webp', w: 780, h: 780, alt: 'Depot HYDROMART Ratna dengan galon dan lemari pengisian di dalamnya' },
  depotPuriGading: { file: 'foto-depot-puri-gading.webp', w: 780, h: 780, alt: 'Papan nama depot HYDROMART Puri Gading' },
  depotPerumnas: { file: 'foto-depot-perumnas-iii.webp', w: 900, h: 900, alt: 'Depot HYDROMART Perumnas III tampak depan' },
  papanPerumnas: { file: 'foto-papan-perumnas-iii.webp', w: 900, h: 675, alt: 'Papan nama dan neon box HYDROMART Halal dan Higienis', depot: 'Perumnas III, Bekasi' },
  depotBojong: { file: 'foto-depot-bojong-kulur.webp', w: 1190, h: 892, alt: 'Depot HYDROMART Bojong Kulur dengan lemari pengisian, galon, dan motor antar' },
  galonBojong: { file: 'foto-galon-bojong-kulur.webp', w: 580, h: 435, alt: 'Galon terisi di dalam depot dan motor antar dengan keranjang galon', depot: 'Bojong Kulur, Bogor' },
  timBojong: { file: 'foto-tim-bojong-kulur.webp', w: 540, h: 520, alt: 'Tiga anggota tim depot berseragam HYDROMART menyiapkan motor antar' },
  timBojongLebar: { file: 'foto-tim-bojong-kulur-lebar.webp', w: 720, h: 540, alt: 'Tiga anggota tim depot berseragam HYDROMART di depan lemari pengisian' },
  pengisian: { file: 'foto-pengisian.webp', w: 502, h: 502, alt: 'Galon di lemari pengisian depot, dengan petugas yang mengisinya' },
  pengisianTegak: { file: 'foto-pengisian-tegak.webp', w: 435, h: 544, alt: 'Galon di dalam lemari pengisian depot, dengan petugas di belakangnya' },
} as const satisfies Record<string, Photo>;

/** The photos of the design that have not arrived. To fill a place, move its name from here into PHOTOS with its file: the page shows it by itself. */
export const AWAITED = [
  'pelanggan', 'pelatihan', 'pembukaan', 'kantor', 'mediaFilter', 'mesinFilter', 'pabrik', 'ujiLab',
  'pelatihanTeknis', 'pelatihanPenjualan', 'serahTerima', 'pembukaanBaru', 'mitraTim',
] as const;
export type PhotoPlace = keyof typeof PHOTOS | (typeof AWAITED)[number];
export const photoAt = (place: PhotoPlace): Photo | undefined => (PHOTOS as Partial<Record<PhotoPlace, Photo>>)[place];
