// AI-24a: the words of the document screens. A result travels in the query string as one of these codes.
export type DocError =
  | 'NOT_ALLOWED'
  | 'OFF'
  | 'BAD_KIND'
  | 'NO_TEMPLATE'
  | 'NO_VERSION'
  | 'NO_PROSPECT'
  | 'NO_QUOTE'
  | 'WRONG_STATE'
  | 'OPEN_TEMPLATE'
  | 'BAD_FIELDS'
  | 'BAD_BLOCKS'
  | 'BAD_WORDING'
  | 'STRAY_NUMBER'
  | 'CLAIM_NOT_VALID'
  | 'FIGURE_UNRESOLVED'
  | 'NOT_CLEARED'
  | 'SAME_PERSON'
  | 'STALE'
  | 'NOTE_REQUIRED'
  | 'STAGE'
  | 'NO_ACTIVE_PROSPECTUS'
  | 'BAD_NOTE'
  | 'BAD_DAYS'
  | 'LABEL_MISMATCH'
  | 'CLAIM_ENDS_SOON'
  | 'NO_SIMULATION'
  | 'BAD_SETTINGS'
  | 'WA_OFF'
  | 'WA_NO_CHAT'
  | 'WA_NO_OPTIN'
  | 'WA_STOP'
  | 'WA_WAIT'
  | 'WA_REFUSED'
  | 'NO_ENTITY'
  | 'NO_ACCOUNT'
  | 'NOT_ELIGIBLE'
  | 'BAD_ACCOUNT'
  | 'HOLDER_MISMATCH'
  | 'OPEN_ACCOUNT'
  | 'NO_INVOICE'
  | 'BAD_INVOICE_KIND'
  | 'INVOICE_STAGE'
  | 'NO_BOOKING_CLAIM'
  | 'NO_FEE_CLAIM'
  | 'BAD_AMOUNT'
  | 'TOO_EARLY'
  | 'NO_OFFICIAL_ACCOUNT'
  | 'NO_PREFIX'
  | 'TAX_REF_REQUIRED'
  | 'BAD_PAYMENT'
  | 'BAD_TOTALS';
export type DocDone = 'CREATED' | 'SAVED' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'RETIRED' | 'DRAFTED' | 'SENT' | 'WITHDRAWN' | 'SETTINGS' | 'WA_SENT' | 'ACCOUNT_SAVED' | 'ACCOUNT_SUBMITTED' | 'ACCOUNT_APPROVED' | 'ACCOUNT_REJECTED' | 'ACCOUNT_RETIRED' | 'INVOICE_DRAFTED' | 'INVOICE_ISSUED' | 'INVOICE_PAID' | 'INVOICE_VOID' | 'INVOICE_DISCARDED';

export const DOC_ERROR: Record<DocError, string> = {
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan itu.',
  OFF: 'Penawaran belum dibuka.',
  BAD_KIND: 'Jenis dokumen tidak dikenal.',
  NO_TEMPLATE: 'Belum ada templat yang disetujui untuk jenis ini.',
  NO_VERSION: 'Templat tidak ditemukan.',
  NO_PROSPECT: 'Calon mitra tidak ditemukan di badan hukum Anda.',
  NO_QUOTE: 'Penawaran tidak ditemukan.',
  WRONG_STATE: 'Dokumen ini tidak dalam keadaan yang memungkinkan langkah itu.',
  OPEN_TEMPLATE: 'Jenis ini masih punya templat yang belum selesai. Selesaikan atau buang dulu.',
  BAD_FIELDS: 'Judul harus 1 sampai 120 karakter.',
  BAD_BLOCKS: 'Isi tidak valid: teks polos tanpa tautan atau kode, hanya blok judul, paragraf, daftar, langkah, klaim, dan angka resmi.',
  BAD_WORDING: 'Isi memuat kata terlarang (janji pasti, testimoni), emoji, tanda pisah panjang, atau tidak memakai "calon mitra".',
  STRAY_NUMBER: 'Ada angka di teks yang tidak berasal dari klaim atau angka resmi yang dikutip. Angka hanya lewat blok Klaim atau Angka.',
  CLAIM_NOT_VALID: 'Ada klaim yang dikutip yang belum disetujui, sudah ditarik, atau tidak berlaku hari ini.',
  FIGURE_UNRESOLVED: 'Ada blok Angka yang kuncinya belum punya klaim yang disetujui dan berlaku hari ini.',
  NOT_CLEARED: 'Ada klaim wajib tinjauan hukum yang belum lolos. Catat tinjauan hukum di Klaim dulu.',
  SAME_PERSON: 'Templat disetujui orang lain, bukan penulis, pengaju, atau penyunting terakhirnya.',
  STALE: 'Templat atau klaim yang dikutipnya berubah sejak Anda membukanya. Buka lagi, baca ulang, lalu putuskan.',
  NOTE_REQUIRED: 'Tulis catatan atau alasan (1 sampai 300 karakter).',
  STAGE: 'Penawaran hanya untuk calon mitra yang sudah Terkualifikasi atau lebih jauh, dan belum Batal.',
  NO_ACTIVE_PROSPECTUS: 'Belum ada prospektus aktif yang diserahkan ke calon mitra ini. Catat penyerahan prospektus dulu.',
  BAD_NOTE: 'Catatan paling banyak 200 karakter, tanpa angka dan tanpa kata terlarang.',
  BAD_DAYS: 'Masa berlaku harus 7, 14, atau 30 hari.',
  LABEL_MISMATCH: 'Angka dalam templat mengikuti prospektus yang berbeda dari yang diserahkan ke calon mitra ini.',
  CLAIM_ENDS_SOON: 'Ada angka yang berakhir terlalu dekat dengan masa berlaku. Pilih masa berlaku yang lebih pendek.',
  NO_SIMULATION: 'Simulasi yang dipilih tidak ditemukan untuk calon mitra ini.',
  BAD_SETTINGS: 'Masa berlaku penawaran 7 sampai 30 hari, jatuh tempo invoice 3 sampai 30 hari, PPN 0 sampai 20 persen, awalan nomor invoice 3 sampai 5 huruf kapital.',
  WA_OFF: 'Pengiriman lewat WhatsApp belum dibuka, atau tautan publik belum siap.',
  WA_NO_CHAT: 'Calon mitra belum pernah menulis ke nomor 3 atau nomornya belum diizinkan, jadi belum ada percakapan untuk dikirimi.',
  WA_NO_OPTIN: 'Calon mitra belum menekan "Boleh" untuk pesan pemasaran, atau persetujuan data belum ada. Salin tautannya dan kirim sendiri.',
  WA_STOP: 'Calon mitra sudah berhenti (STOP), ditarik persetujuannya, atau tahapnya sudah ditutup. Tidak ada pesan yang dikirim.',
  WA_WAIT: 'Belum boleh dikirim sekarang (jam kirim 08.00 sampai 20.00 WIB, Senin sampai Sabtu, atau batas pesan per kontak).',
  WA_REFUSED: 'Pesan ditolak: kuota nomor 3 habis, templat belum disetujui Meta, atau pengiriman dijeda.',
  NO_ENTITY: 'Badan hukum tidak ditemukan di akses Anda.',
  NO_ACCOUNT: 'Rekening tidak ditemukan.',
  NOT_ELIGIBLE: 'Mitra ini belum bisa ditawari: depot belum 90 hari, belum menekan "Boleh", pernah STOP, sedang ditahan, ada tagihan tertunda, atau sudah ditawari dalam 90 hari.',
  BAD_ACCOUNT: 'Isi tidak valid: nama bank 2 sampai 60 karakter, nomor rekening 5 sampai 30 angka, bukti 3 sampai 200 karakter, tanggal berlaku YYYY-MM-DD, sidik jari bukti (bila diisi) 64 karakter heksadesimal.',
  HOLDER_MISMATCH: 'Nama pemilik rekening harus sama dengan nama badan hukum (PT). Rekening pribadi tidak boleh didaftarkan.',
  OPEN_ACCOUNT: 'Badan hukum ini masih punya versi rekening yang belum selesai. Selesaikan atau buang dulu.',
  NO_INVOICE: 'Invoice tidak ditemukan.',
  BAD_INVOICE_KIND: 'Jenis invoice tidak dikenal.',
  INVOICE_STAGE: 'Invoice hanya untuk calon mitra yang sudah Negosiasi atau lebih jauh, dan belum Batal.',
  NO_BOOKING_CLAIM: 'Biaya pendaftaran belum bisa ditagih: perlu klaim resmi biaya.booking dan biaya.booking.pengembalian yang disetujui, lolos tinjauan hukum, dan berlaku hari ini.',
  NO_FEE_CLAIM: 'Pilih satu klaim biaya atau lebih. Hanya klaim Keuangan dari prospektus yang boleh jadi baris invoice, dan bukan klaim biaya pendaftaran.',
  BAD_AMOUNT: 'Klaim biaya itu tidak memuat tepat satu angka rupiah, jadi tidak bisa jadi baris invoice.',
  TOO_EARLY: 'Invoice biasa baru boleh diterbitkan 14 hari setelah prospektus diserahkan. Biaya pendaftaran boleh lebih awal.',
  NO_OFFICIAL_ACCOUNT: 'Belum ada rekening resmi yang disetujui untuk badan hukum ini. Invoice tidak bisa diterbitkan.',
  NO_PREFIX: 'Awalan nomor invoice (3 sampai 5 huruf kapital) belum diisi di Setelan dokumen.',
  TAX_REF_REQUIRED: 'PT PKP dengan PPN wajib mengisi nomor seri faktur pajak dari akuntan.',
  BAD_PAYMENT: 'Isi tanggal bayar (tidak lewat hari ini), jumlah (harus sama dengan total), dan referensi mutasi bank (3 sampai 200 karakter).',
  BAD_TOTALS: 'Total invoice tidak cocok dengan barisnya atau setelan PPN berubah. Buang draf ini dan buat lagi.',
};

export const DOC_DONE: Record<DocDone, string> = {
  CREATED: 'Templat baru dibuat sebagai draf.',
  SAVED: 'Draf disimpan.',
  SUBMITTED: 'Templat diajukan untuk disetujui.',
  APPROVED: 'Templat disetujui. Templat sebelumnya untuk jenis ini dipensiunkan.',
  REJECTED: 'Templat dikembalikan ke draf.',
  RETIRED: 'Templat dipensiunkan.',
  DRAFTED: 'Draf penawaran dibuat dari angka hari ini. Periksa pratinjau, lalu kirim.',
  SENT: 'Penawaran ditandai terkirim. Isinya dibekukan.',
  WA_SENT: 'Tautan penawaran diantrekan ke WhatsApp nomor 3 dan dikirim begitu jam kirim dan batas pesan mengizinkan.',
  WITHDRAWN: 'Penawaran ditarik.',
  SETTINGS: 'Setelan dokumen disimpan.',
  ACCOUNT_SAVED: 'Draf rekening disimpan.',
  ACCOUNT_SUBMITTED: 'Rekening diajukan. Orang lain yang menyetujuinya.',
  ACCOUNT_APPROVED: 'Rekening disetujui dan jadi rekening resmi. Versi sebelumnya dipensiunkan. Bandingkan dengan surat bank.',
  ACCOUNT_REJECTED: 'Rekening dikembalikan ke draf.',
  ACCOUNT_RETIRED: 'Rekening dipensiunkan.',
  INVOICE_DRAFTED: 'Draf invoice dibuat dari klaim hari ini. Keuangan yang menerbitkannya.',
  INVOICE_ISSUED: 'Invoice diterbitkan dan bernomor. Isinya dibekukan.',
  INVOICE_PAID: 'Invoice ditandai lunas.',
  INVOICE_VOID: 'Invoice dibatalkan. Nomornya tetap tercatat.',
  INVOICE_DISCARDED: 'Draf invoice dibuang.',
};

export const KIND_TEXT: Record<string, string> = { QUOTE: 'Penawaran', PROPOSAL: 'Proposal kemitraan', UPSELL: 'Tawaran tambahan' };
export const TEMPLATE_STATUS: Record<string, string> = { DRAFT: 'Draf', PENDING: 'Menunggu persetujuan', APPROVED: 'Disetujui', RETIRED: 'Dipensiunkan' };
export const QUOTE_STATUS: Record<string, string> = { DRAFT: 'Draf', SENT: 'Terkirim', ACCEPTED: 'Diterima', EXPIRED: 'Kedaluwarsa', WITHDRAWN: 'Ditarik' };

export const ACCOUNT_STATUS: Record<string, string> = { DRAFT: 'Draf', PENDING: 'Menunggu persetujuan', APPROVED: 'Resmi', RETIRED: 'Dipensiunkan' };

export const INVOICE_STATUS: Record<string, string> = { DRAFT: 'Draf', ISSUED: 'Diterbitkan', PAID: 'Lunas', VOID: 'Dibatalkan' };
export const INVOICE_KIND_TEXT: Record<string, string> = { BOOKING_FEE: 'Biaya pendaftaran', REGULAR: 'Invoice biasa' };
