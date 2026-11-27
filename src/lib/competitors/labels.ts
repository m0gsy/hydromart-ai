// AI-30: the words of the competitor screens. A result travels in the query string as one of these codes.
import type { CompetitorProblem, SightingProblem } from './rules';

export type CompetitorError = CompetitorProblem | SightingProblem | 'NOT_ALLOWED' | 'DUPLICATE' | 'NO_COMPETITOR' | 'NO_SIGHTING' | 'BAD_REASON';
export type CompetitorDone = 'ADDED' | 'SIGHTED' | 'DELETED' | 'DEACTIVATED' | 'ERASED';

export const COMPETITOR_ERROR: Record<CompetitorError, string> = {
  BAD_NAME: 'Nama 1 sampai 100 karakter dan merek paling 60 karakter, tanpa nomor telepon, email, tautan, atau kata terlarang.',
  BAD_KIND: 'Pilih jenis dan sumber dari daftar.',
  BAD_REGION: 'Pilih kecamatan dari daftar data pasar.',
  BAD_NOTE: 'Catatan paling 300 karakter, tanpa nomor telepon, email, tautan, atau kata terlarang.',
  BAD_DAY: 'Hari pengamatan harus tanggal yang nyata (YYYY-MM-DD) dan tidak boleh di masa depan.',
  BAD_PRODUCT: 'Pilih produk dari daftar.',
  BAD_PRICE: 'Harga berupa bilangan bulat rupiah dari 1 sampai 1.000.000.',
  BAD_URL: 'Tautan harus halaman publik yang diawali https:// (paling 300 karakter), atau kosongkan.',
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan itu.',
  DUPLICATE: 'Sudah ada di register.',
  NO_COMPETITOR: 'Pesaing tidak ditemukan.',
  NO_SIGHTING: 'Pengamatan tidak ditemukan.',
  BAD_REASON: 'Pilih alasan dari daftar.',
};
export const COMPETITOR_DONE: Record<CompetitorDone, string> = {
  ADDED: 'Pesaing ditambahkan ke register.',
  SIGHTED: 'Pengamatan harga dicatat.',
  DELETED: 'Pengamatan dihapus.',
  DEACTIVATED: 'Pesaing dinonaktifkan; pengamatannya tetap tersimpan sampai batas 24 bulan.',
  ERASED: 'Pesaing dan semua pengamatannya dihapus.',
};

export const KIND_LABEL: Record<string, string> = {
  DEPOT_ISI_ULANG: 'Depot isi ulang',
  AGEN_GALON: 'Agen galon',
  MEREK_GALON: 'Merek galon',
  ANTAR_ONLINE: 'Antar lewat aplikasi',
  LAINNYA: 'Lainnya',
};
export const SOURCE_LABEL: Record<string, string> = {
  LAPANGAN: 'Lapangan',
  DATA_TERBUKA: 'Data terbuka',
  PUBLIK_DIAMATI_STAF: 'Diamati staf di tempat umum',
  LAINNYA: 'Lainnya',
};
export const PRODUCT_LABEL: Record<string, string> = {
  ISI_ULANG_19L: 'Isi ulang galon 19 liter',
  GALON_BARU: 'Galon baru',
  ONGKIR_ANTAR: 'Ongkos antar',
};
/** Why a competitor leaves the register: a code, so the work log keeps no free text. */
export const REASON_LABEL: Record<string, string> = {
  PERMINTAAN_PEMILIK: 'Permintaan pemilik usaha',
  TIDAK_BEROPERASI: 'Sudah tidak beroperasi',
  SALAH_CATAT: 'Salah catat',
};
