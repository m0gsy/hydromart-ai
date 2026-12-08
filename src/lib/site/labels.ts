// AI-15 (PR-S2): the words of the site CMS. A result travels in the query string as one of these codes.
export type SiteError =
  | 'NOT_ALLOWED'
  | 'NO_PAGE'
  | 'NO_VERSION'
  | 'WRONG_STATE'
  | 'OPEN_VERSION'
  | 'BAD_FIELDS'
  | 'BAD_BLOCKS'
  | 'BAD_WORDING'
  | 'STRAY_NUMBER'
  | 'CLAIM_NOT_VALID'
  | 'FIGURE_UNRESOLVED'
  | 'NOT_CLEARED'
  | 'SAME_PERSON'
  | 'STALE'
  | 'NOTE_REQUIRED';
export type SiteDone = 'CREATED' | 'SAVED' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'LIVE' | 'RETIRED';

export const SITE_ERROR: Record<SiteError, string> = {
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan itu.',
  NO_PAGE: 'Halaman tidak ditemukan.',
  NO_VERSION: 'Versi tidak ditemukan.',
  WRONG_STATE: 'Versi ini tidak dalam keadaan yang memungkinkan langkah itu.',
  OPEN_VERSION: 'Halaman ini masih punya versi yang belum selesai. Selesaikan atau tolak dulu.',
  BAD_FIELDS: 'Judul 1 sampai 120 karakter, judul mesin pencari 1 sampai 60, deskripsi 1 sampai 160.',
  BAD_BLOCKS: 'Isi halaman tidak valid: setiap blok harus berisi teks polos (tanpa tautan atau kode), paling banyak 60 blok dan 20 KB.',
  BAD_WORDING: 'Halaman memuat kata terlarang (janji pasti, testimoni), emoji, tanda pisah panjang, atau tidak memakai "calon mitra".',
  STRAY_NUMBER: 'Ada angka di teks yang tidak berasal dari klaim atau angka resmi yang dikutip. Angka hanya lewat blok Klaim atau Angka.',
  CLAIM_NOT_VALID: 'Ada klaim yang dikutip yang belum disetujui, sudah ditarik, atau tidak berlaku hari ini.',
  FIGURE_UNRESOLVED: 'Ada blok Angka yang kuncinya belum punya klaim yang disetujui dan berlaku hari ini. Daftarkan atau setujui klaimnya di Klaim, atau pilih kunci lain.',
  NOT_CLEARED: 'Ada klaim wajib tinjauan hukum yang belum lolos. Versi ini baru bisa ditayangkan setelah tinjauan hukum dicatat di Klaim. Klaim harga atau kemitraan juga bisa tayang setelah pemilik menerima risikonya di halaman klaim itu.',
  SAME_PERSON: 'Versi disetujui orang lain, bukan penulis, pengaju, atau penyunting terakhirnya.',
  STALE: 'Versi atau klaim yang dikutipnya berubah sejak Anda membukanya. Buka lagi, baca ulang, lalu putuskan.',
  NOTE_REQUIRED: 'Tulis catatan (1 sampai 300 karakter).',
};

export const SITE_DONE: Record<SiteDone, string> = {
  CREATED: 'Versi baru dibuat sebagai draf.',
  SAVED: 'Draf disimpan.',
  SUBMITTED: 'Versi diajukan untuk disetujui.',
  APPROVED: 'Versi disetujui. Tayangkan bila sudah siap.',
  REJECTED: 'Versi ditolak.',
  LIVE: 'Versi tayang. Versi sebelumnya dipensiunkan.',
  RETIRED: 'Versi ditarik. Halaman kembali ke "Segera hadir".',
};

export const SITE_STATUS: Record<string, string> = {
  DRAFT: 'Draf',
  PENDING: 'Menunggu persetujuan',
  APPROVED: 'Siap tayang',
  REJECTED: 'Ditolak',
  LIVE: 'Tayang',
  RETIRED: 'Ditarik',
};

export const BLOCK_TEXT: Record<string, string> = {
  HEADING: 'Judul bagian',
  PARAGRAPH: 'Paragraf',
  LIST: 'Daftar',
  STEPS: 'Langkah',
  FAQ: 'Tanya jawab',
  CLAIM: 'Klaim',
  FIGURE: 'Angka resmi',
  CTA: 'Tombol ajakan',
  HERO: 'Pembuka halaman',
  CARDS: 'Kartu',
  TABLE: 'Tabel angka',
};
export const CTA_TEXT: Record<string, string> = { KONSULTASI: 'Konsultasi gratis', PELUANG: 'Lihat peluang dan paket', WA: 'Chat WhatsApp' };
