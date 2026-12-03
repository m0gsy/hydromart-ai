// BPS region codes (the public "kode wilayah", Sumber: BPS) for the provinces the lead form can place by itself:
// DKI Jakarta (31), Jawa Barat (32) and Banten (36), the Jabodetabek belt where the depots are. The repo holds no
// kab/kota names for the whole country (MarketRow carries kecamatan only), so other provinces fall through to "no match"
// and Sales fills the province. To cover more, add rows here; nothing else changes.
export type KabKota = { code: string; kind: 'kab' | 'kota'; name: string };

export const PROVINCES: Record<string, string> = { '31': 'DKI Jakarta', '32': 'Jawa Barat', '36': 'Banten' };

const k = (kind: 'kab' | 'kota', rows: [string, string][]): KabKota[] => rows.map(([code, name]) => ({ code, kind, name }));

export const KAB_KOTA: readonly KabKota[] = [
  ...k('kab', [
    ['3101', 'Kepulauan Seribu'],
    ['3201', 'Bogor'], ['3202', 'Sukabumi'], ['3203', 'Cianjur'], ['3204', 'Bandung'], ['3205', 'Garut'], ['3206', 'Tasikmalaya'],
    ['3207', 'Ciamis'], ['3208', 'Kuningan'], ['3209', 'Cirebon'], ['3210', 'Majalengka'], ['3211', 'Sumedang'], ['3212', 'Indramayu'],
    ['3213', 'Subang'], ['3214', 'Purwakarta'], ['3215', 'Karawang'], ['3216', 'Bekasi'], ['3217', 'Bandung Barat'], ['3218', 'Pangandaran'],
    ['3601', 'Pandeglang'], ['3602', 'Lebak'], ['3603', 'Tangerang'], ['3604', 'Serang'],
  ]),
  ...k('kota', [
    ['3171', 'Jakarta Selatan'], ['3172', 'Jakarta Timur'], ['3173', 'Jakarta Pusat'], ['3174', 'Jakarta Barat'], ['3175', 'Jakarta Utara'],
    ['3271', 'Bogor'], ['3272', 'Sukabumi'], ['3273', 'Bandung'], ['3274', 'Cirebon'], ['3275', 'Bekasi'], ['3276', 'Depok'],
    ['3277', 'Cimahi'], ['3278', 'Tasikmalaya'], ['3279', 'Banjar'],
    ['3671', 'Tangerang'], ['3672', 'Cilegon'], ['3673', 'Serang'], ['3674', 'Tangerang Selatan'],
  ]),
];
