// AREA-4: what a refusal or a success says. A write answers a fixed code plus, at most, a row
// number, a column name and a reason code of the tables below: never a cell value, so nothing a
// file held can travel back through the query string into a page.
export const ERROR_TEXT = {
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan ini.',
  NO_FILE: 'Pilih berkas market-aggregates.csv dan market-aggregates.meta.json.',
  TOO_BIG: 'Berkas terlalu besar. Batas: CSV 15 MB, meta 256 KB, laporan 1 MB.',
  TOO_MANY_ROWS: 'CSV melebihi 300.000 baris.',
  PII_COLUMN:
    'Berkas ditolak: kolom {kolom} tampak berisi data pribadi. Yang boleh diunggah hanya hasil `npm run area -- aggregate`, bukan berkas calon mitra. Tidak ada yang disimpan.',
  PII_VALUE: 'Berkas ditolak: {berkas}{baris} kolom {kolom} tampak berisi nomor telepon, surel, tautan, alamat, atau koordinat. Tidak ada yang disimpan.',
  BAD_HEADER:
    'Judul kolom tidak sesuai. Harus persis: level, code, name, servedByDepot, category, businesses, withPhone, pctWithPhone, dataAgeDaysMedian, dataAgeDaysMax, bySource, release, generatedAt.',
  BAD_VALUE: 'Baris {n}, kolom {kolom}: {alasan}.',
  DUP_KEY: 'Baris {n}: wilayah dan kategori yang sama muncul dua kali.',
  KEL_NO_KEC: 'Baris {n}: kelurahan tanpa kecamatannya di berkas.',
  SUM_MISMATCH: 'Jumlah per kategori tidak sama dengan baris all untuk {level} {kode}.',
  META_MISMATCH: 'Berkas meta tidak cocok dengan CSV: {hal}.',
  BAD_META: 'Berkas meta tidak bisa dibaca atau memuat kunci yang tidak dikenal.',
  DUPLICATE: 'Berkas CSV ini sudah pernah diunggah.',
  NO_DATASET: 'Data pasar itu tidak ada.',
  BAD_ASSUMPTION: 'Nilai {label} harus antara {min} dan {max}.',
  BAD_RAMP: 'Kenaikan bertahap tidak boleh turun dari bulan ke bulan.',
  BAD_MONTH: 'Bulan berlaku tidak valid.',
  NOTE_REQUIRED: 'Tulis alasan perubahan (1 sampai 300 karakter).',
  NO_CHANGE: 'Tidak ada nilai yang berubah.',
  BAD_HOUSEHOLDS: 'Baris {n}: kode kecamatan atau jumlah rumah tangga tidak valid.',
} as const;
export type ErrorCode = keyof typeof ERROR_TEXT;

export const DONE_TEXT = {
  UPLOADED: 'Data pasar {periode} tersimpan dan sekarang jadi data terkini.',
  CURRENT_SET: 'Data pasar {periode} dijadikan data terkini.',
  VERSION_SAVED: 'Versi asumsi {nomor} tersimpan, berlaku mulai {bulan}.',
} as const;
export type DoneCode = keyof typeof DONE_TEXT;

/** Why a cell was refused: fixed phrases, picked by code. */
export const REASON = {
  INT: 'bukan bilangan bulat',
  CODE: 'format kode salah',
  CATEGORY: 'kategori tidak dikenal',
  PCT: 'persentase tidak cocok dengan jumlah',
  AGE: 'umur data tidak masuk akal',
  SOURCE: 'sumber tidak dikenal',
  COLUMNS: 'jumlah kolom tidak sama dengan judul',
  LEVEL: 'tingkat tidak dikenal',
  NAME: 'nama wilayah tidak valid',
  DEPOT: 'kode depot salah',
  RELEASE: 'rilis tidak sama di semua baris dan di berkas meta',
  TIME: 'waktu pembuatan tidak sama di semua baris dan di berkas meta',
} as const;
export type Reason = keyof typeof REASON;

/** What the meta file and the CSV disagree on. */
export const MISMATCH = {
  COLUMNS: 'daftar kolom',
  DATE: 'tanggal jalan',
  ROWS: 'jumlah baris',
  KECAMATAN: 'jumlah kecamatan',
  KELURAHAN: 'jumlah kelurahan',
  CELLS: 'jumlah sel 1 km',
  BUSINESSES: 'jumlah usaha',
  RELEASE: 'rilis data',
  GENERATED: 'waktu pembuatan',
} as const;
export type Mismatch = keyof typeof MISMATCH;

const FILES = { csv: 'market-aggregates.csv', meta: 'market-aggregates.meta.json', laporan: 'run-report.json' } as const;
export type FileId = keyof typeof FILES;

/** The extra facts of a refusal or a success: all of them safe to put in a URL and to show. */
export type Detail = {
  n?: number;
  kolom?: string;
  alasan?: Reason;
  hal?: Mismatch;
  berkas?: FileId;
  level?: 'kecamatan' | 'kelurahan' | 'cell1km';
  kode?: string;
  periode?: string;
  nomor?: number;
  bulan?: string;
  key?: string;
};

const SHORT = { n: 'n', kolom: 'k', alasan: 'r', hal: 'h', berkas: 'f', level: 'lv', kode: 'kd', periode: 'p', nomor: 'v', bulan: 'm', key: 'a' } as const;
const IDENT = /^[A-Za-z][A-Za-z0-9_.:-]{0,39}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const KODE = /^-?[0-9:]{1,16}$/;

/** `&n=3&k=code` for a redirect: only the facts a code needs. */
export function detailQuery(d: Detail = {}): string {
  const out = new URLSearchParams();
  for (const [name, short] of Object.entries(SHORT)) {
    const v = d[name as keyof Detail];
    if (v !== undefined) out.set(short, String(v));
  }
  const s = out.toString();
  return s ? `&${s}` : '';
}

/** The facts of a redirect back from a query string, each checked against its own shape. */
export function detailFrom(q: Record<string, string | string[] | undefined>): Detail {
  const get = (k: string) => {
    const v = q[k];
    return typeof v === 'string' ? v : undefined;
  };
  const d: Detail = {};
  const n = get(SHORT.n);
  if (n && /^\d{1,7}$/.test(n)) d.n = Number(n);
  const kolom = get(SHORT.kolom);
  if (kolom && IDENT.test(kolom)) d.kolom = kolom;
  const alasan = get(SHORT.alasan);
  if (alasan && Object.hasOwn(REASON, alasan)) d.alasan = alasan as Reason;
  const hal = get(SHORT.hal);
  if (hal && Object.hasOwn(MISMATCH, hal)) d.hal = hal as Mismatch;
  const berkas = get(SHORT.berkas);
  if (berkas && Object.hasOwn(FILES, berkas)) d.berkas = berkas as FileId;
  const level = get(SHORT.level);
  if (level === 'kecamatan' || level === 'kelurahan' || level === 'cell1km') d.level = level;
  const kode = get(SHORT.kode);
  if (kode && KODE.test(kode)) d.kode = kode;
  const periode = get(SHORT.periode);
  if (periode && MONTH.test(periode)) d.periode = periode;
  const nomor = get(SHORT.nomor);
  if (nomor && /^\d{1,6}$/.test(nomor)) d.nomor = Number(nomor);
  const bulan = get(SHORT.bulan);
  if (bulan && MONTH.test(bulan)) d.bulan = bulan;
  const key = get(SHORT.key);
  if (key && IDENT.test(key)) d.key = key;
  return d;
}

const fill = (text: string, vars: Record<string, string | number | undefined>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? '(tidak diketahui)'));

/** The sentence of an error code, or null for a code that is not one. `limits` gives BAD_ASSUMPTION its label and range. */
export function errorText(code: string | undefined, d: Detail, limits?: { label: string; min: string; max: string } | null): string | null {
  if (!code || !Object.hasOwn(ERROR_TEXT, code)) return null;
  return fill(ERROR_TEXT[code as ErrorCode], {
    kolom: d.kolom,
    n: d.n,
    baris: d.n === undefined ? '' : ` baris ${d.n}`,
    berkas: d.berkas ? FILES[d.berkas] : 'berkas',
    alasan: d.alasan ? REASON[d.alasan] : undefined,
    hal: d.hal ? MISMATCH[d.hal] : undefined,
    level: d.level,
    kode: d.kode,
    label: limits?.label,
    min: limits?.min,
    max: limits?.max,
  });
}

export function doneText(code: string | undefined, d: Detail): string | null {
  if (!code || !Object.hasOwn(DONE_TEXT, code)) return null;
  return fill(DONE_TEXT[code as DoneCode], { periode: d.periode, nomor: d.nomor, bulan: d.bulan });
}

export type Result = { ok: true; done: DoneCode; detail?: Detail } | { ok: false; error: ErrorCode; detail?: Detail };
export const fail = (error: ErrorCode, detail?: Detail): Result => ({ ok: false, error, detail });

/** The query string of an action's answer. */
export const answerQuery = (r: Result): string => (r.ok ? `ok=${r.done}` : `e=${r.error}`) + detailQuery(r.detail);
