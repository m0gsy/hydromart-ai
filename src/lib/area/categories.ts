// AREA-4: the category ids of the AREA-T aggregates. A copy of scripts/area/data/categories.json
// (sync.test.ts keeps the two equal); the scripts are plain node and cannot be imported here.
export const CATEGORIES = [
  { id: 'kos', label: 'Kos-kosan', kind: 'b2b' },
  { id: 'sekolah', label: 'Sekolah', kind: 'b2b' },
  { id: 'pesantren', label: 'Pesantren', kind: 'b2b' },
  { id: 'tempat_ibadah', label: 'Tempat ibadah', kind: 'b2b' },
  { id: 'klinik', label: 'Klinik', kind: 'b2b' },
  { id: 'bengkel', label: 'Bengkel', kind: 'b2b' },
  { id: 'salon', label: 'Salon', kind: 'b2b' },
  { id: 'kebugaran', label: 'Pusat kebugaran', kind: 'b2b' },
  { id: 'rumah_makan', label: 'Rumah makan/warung/kafe', kind: 'b2b' },
  { id: 'kantor_ruko', label: 'Kantor kecil/ruko', kind: 'b2b' },
  { id: 'laundry', label: 'Laundry', kind: 'b2b' },
  { id: 'penginapan', label: 'Penginapan', kind: 'b2b' },
  { id: 'pabrik_gudang', label: 'Pabrik/gudang kecil', kind: 'b2b' },
  { id: 'agen_galon', label: 'Agen galon', kind: 'reseller' },
  { id: 'depot_air', label: 'Depot air minum isi ulang', kind: 'competitor' },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]['id'];
export const B2B_IDS = CATEGORIES.filter((c) => c.kind === 'b2b').map((c) => c.id);
/** Every value the `category` column may hold. */
export const ROW_CATEGORIES: readonly string[] = ['all', ...CATEGORIES.map((c) => c.id), 'unmapped'];
export const categoryLabel = (id: string): string =>
  id === 'all' ? 'Semua kategori' : id === 'unmapped' ? 'Belum terpetakan' : (CATEGORIES.find((c) => c.id === id)?.label ?? id);
