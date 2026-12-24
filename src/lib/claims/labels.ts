// AI-30: the words of the claim screens. A result travels in the query string as one of these codes.
import type { ClaimProblem } from './rules';

export type ClaimError = ClaimProblem | 'NOT_ALLOWED' | 'NO_CLAIM' | 'WRONG_STATE' | 'SAME_PERSON' | 'REASON_REQUIRED' | 'STALE' | 'BAD_VERSION' | 'LABEL_TAKEN' | 'BAD_REVIEW' | 'EXPIRED' | 'VERSION_BUSY' | 'RISK_AGREE' | 'RISK_ALREADY' | 'RISK_KIND' | 'RISK_REVIEWED' | 'RISK_NONE';
export type ClaimDone = 'CREATED' | 'SAVED' | 'SUBMITTED' | 'APPROVED' | 'WITHDRAWN' | 'END_DAY' | 'REVIEWED' | 'REPLACED' | 'VERSION_ADDED' | 'RISK_ACCEPTED' | 'RISK_REVOKED';

export const CLAIM_ERROR: Record<ClaimError, string> = {
  BAD_TEXT: 'Teks klaim 4 sampai 280 karakter, tanpa kata terlarang (janji pasti, testimoni), tanpa emoji dan tanda pisah panjang, dan pakai "calon mitra".',
  BAD_CATEGORY: 'Pilih kategori dan jenis sumber dari daftar.',
  BAD_SOURCE: 'Sumber wajib diisi (1 sampai 200 karakter); hash dokumen, bila ada, 64 karakter heksadesimal.',
  FINANCE_SOURCE: 'Klaim keuangan hanya boleh bersumber dari prospektus atau asumsi HQ.',
  ASSUMPTION_LABEL: 'Klaim bersumber asumsi HQ harus diawali "Asumsi HQ: ".',
  BAD_DAYS: 'Hari berlaku harus tanggal yang nyata (YYYY-MM-DD) dan hari akhir tidak boleh sebelum hari awal.',
  BAD_FIGURE: 'Angka resmi butuh kunci (huruf kecil, titik, angka), kategori Keuangan, Kemitraan atau Harga, dan versi prospektus terdaftar atau awalan "Asumsi HQ: ". Kunci perusahaan.stpw dan perusahaan.alamat: kategori Lainnya, sumber Dokumen, tanpa versi prospektus.',
  BAD_COMPANY_TEXT: 'Data perusahaan hanya berisi nomor STPW atau alamat: huruf, angka, spasi dan tanda . , ( ) / - saja, tanpa nominal uang (Rp, jt, 50.000), persen, atau kata seperti untung, modal, omzet. Teks STPW diawali STPW; alamat tanpa deret 6 angka atau lebih.',
  NO_VERSION: 'Pilih versi prospektus yang terdaftar.',
  BAD_VERSION: 'Versi prospektus: nama 1 sampai 40 karakter, hash SHA-256 64 karakter heksadesimal, hari terbit nyata (YYYY-MM-DD), catatan paling banyak 300 karakter.',
  LABEL_TAKEN: 'Nama versi prospektus itu sudah terdaftar.',
  BAD_REVIEW: 'Tinjauan hukum: nama peninjau, rujukan dokumen, hari tinjauan (bukan hari depan), lingkup, dan setidaknya satu klaim yang sudah disetujui.',
  EXPIRED: 'Klaim ini sudah berakhir. Klaim yang berakhir hanya kembali lewat klaim pengganti yang disetujui orang lain.',
  VERSION_BUSY: 'Versi prospektus lain baru saja didaftarkan. Muat ulang halaman, lalu coba lagi.',
  RISK_AGREE: 'Centang "Saya setuju" dulu sebelum mencatat risiko diterima.',
  RISK_ALREADY: 'Risiko diterima sudah tercatat untuk klaim ini. Cabut dulu bila ingin mencatat ulang.',
  RISK_KIND: 'Risiko hanya bisa diterima untuk klaim harga atau kemitraan yang disetujui, masih berlaku, dan bukan asumsi HQ. Klaim keuangan tidak pernah.',
  RISK_REVIEWED: 'Klaim ini sudah punya tinjauan hukum. Risiko tidak menggantikan hasil tinjauan.',
  RISK_NONE: 'Tidak ada risiko diterima yang masih berlaku untuk dicabut.',
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan itu.',
  NO_CLAIM: 'Klaim tidak ditemukan.',
  WRONG_STATE: 'Klaim ini tidak dalam keadaan yang memungkinkan langkah itu.',
  SAME_PERSON: 'Klaim disetujui orang lain, bukan penulis atau penyunting terakhirnya.',
  STALE: 'Klaim berubah sejak Anda membukanya. Buka lagi, baca ulang, lalu putuskan.',
  REASON_REQUIRED: 'Tulis alasan (1 sampai 300 karakter).',
};

export const CLAIM_DONE: Record<ClaimDone, string> = {
  CREATED: 'Klaim disimpan sebagai draf.',
  SAVED: 'Draf klaim disimpan.',
  SUBMITTED: 'Klaim diajukan untuk disetujui.',
  APPROVED: 'Klaim disetujui. Naskah boleh mengutipnya selama masih berlaku.',
  WITHDRAWN: 'Klaim ditarik. Naskah yang mengutipnya tidak bisa disetujui.',
  END_DAY: 'Hari akhir klaim diubah.',
  REVIEWED: 'Tinjauan hukum dicatat.',
  REPLACED: 'Klaim pengganti disetujui; klaim lama diakhiri.',
  VERSION_ADDED: 'Versi prospektus didaftarkan.',
  RISK_ACCEPTED: 'Risiko diterima dicatat. Versi halaman yang mengutip klaim ini kini bisa ditayangkan tanpa opini pengacara.',
  RISK_REVOKED: 'Risiko diterima dicabut. Halaman situs yang sudah tayang tetap tayang sampai ditarik dengan "Tarik".',
};

export const CATEGORY_LABEL: Record<string, string> = {
  PRODUK: 'Produk',
  HARGA: 'Harga',
  KEMITRAAN: 'Kemitraan',
  DUKUNGAN: 'Dukungan',
  KEUANGAN: 'Keuangan',
  LAINNYA: 'Lainnya',
};
export const SOURCE_LABEL: Record<string, string> = {
  PROSPEKTUS: 'Prospektus',
  DOKUMEN: 'Dokumen',
  PENGUKURAN: 'Pengukuran',
  ASUMSI_HQ: 'Asumsi HQ',
};
export const STATUS_LABEL: Record<string, string> = { DRAFT: 'Draf', APPROVED: 'Disetujui', WITHDRAWN: 'Ditarik' };
export const EVENT_LABEL: Record<string, string> = {
  CREATED: 'Dibuat',
  SUBMITTED: 'Diajukan',
  APPROVED: 'Disetujui',
  WITHDRAWN: 'Ditarik',
  END_DAY: 'Hari akhir diubah',
  REPLACED: 'Diganti',
  LEGAL: 'Tinjauan hukum',
};
export const LEGAL_LABEL: Record<string, string> = {
  NONE: 'Belum ditinjau hukum',
  CLEARED: 'Lolos tinjauan hukum',
  CHANGES: 'Lolos dengan perubahan (buat klaim pengganti)',
  NOT_CLEARED: 'Tidak lolos',
  EXPIRED: 'Tinjauan kedaluwarsa',
};
export const OUTCOME_LABEL: Record<string, string> = {
  CLEARED: 'Lolos',
  CLEARED_WITH_CHANGES: 'Lolos dengan perubahan (belum dihitung lolos)',
  NOT_CLEARED: 'Tidak lolos',
};
