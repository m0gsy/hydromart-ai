// AI-20b: the words of the Google Business screens. A result travels in the query string as one of these codes.
export const GBP_ERROR: Record<string, string> = {
  NO_LOCATION: 'Pilih paling sedikit satu lokasi Google yang aktif dan terverifikasi.',
  GBP_RULES: 'Untuk Google Bisnis: paling banyak 1400 karakter, tanpa nomor telepon atau email, tanpa alamat web, dan diakhiri kalimat ajakan tetap dari agen.',
  GOOGLE_FAILED: 'Google menolak atau tidak menjawab. Coba lagi nanti atau periksa kunci GBP.',
  NOT_VERIFIED: 'Lokasi yang belum terverifikasi di Google tidak bisa diaktifkan.',
  NEED_CHECK: 'Periksa di Google dulu: posting ini mungkin sudah tayang. Centang konfirmasi bila memang belum ada.',
  NEED_READ: 'Baca balasan di Google dulu, lalu centang konfirmasi bila Anda ingin menggantinya.',
  NOT_READY: 'Kunci GBP belum lengkap.',
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan itu.',
  NO_ITEM: 'Data tidak ditemukan.',
  WRONG_STATE: 'Langkah itu tidak bisa dilakukan pada keadaan sekarang.',
  REPLY_RULES: 'Balasan paling banyak 1000 karakter, tanpa nomor telepon atau email, tanpa alamat web, dan tanpa kata yang dilarang aturan konten.',
  SAME_PERSON: 'Balasan disetujui orang lain: bukan yang mengajukan atau yang terakhir mengubahnya.',
  STALE: 'Ulasan atau balasan berubah sejak Anda membukanya. Baca lagi sebelum menyetujui.',
};
export const GBP_DONE: Record<string, string> = {
  LOADED: 'Lokasi dari Google sudah dimuat. Semuanya nonaktif sampai Anda mengaktifkannya.',
  LOCATION_SAVED: 'Lokasi disimpan.',
  PAUSED: 'Semua posting dan balasan dijeda.',
  RELEASED: 'Jeda dilepas. Posting yang sudah disetujui berjalan di putaran berikutnya.',
  RETRIED: 'Posting dijadwalkan ulang.',
  REPLY_SAVED: 'Balasan disimpan sebagai draf. Ajukan agar orang lain dapat menyetujuinya.',
  REPLY_SUBMITTED: 'Balasan diajukan. Orang lain dengan hak aiTeamManage yang menyetujuinya.',
  REPLY_APPROVED: 'Balasan disetujui. Balasan terkirim di putaran berikutnya, bila posting tidak sedang dijeda.',
  REPLY_REJECTED: 'Balasan ditolak.',
  REPLY_DRAFTED: 'Draf balasan dibuat. Baca, ubah bila perlu, lalu ajukan.',
  REPLY_RETRIED: 'Balasan dijadwalkan ulang.',
};
export const REPLY_TEXT: Record<string, string> = { DRAFT: 'Draf', PENDING: 'Diajukan', APPROVED: 'Disetujui', POSTING: 'Sedang dikirim', REJECTED: 'Ditolak', POSTED: 'Terkirim', FAILED: 'Gagal' };
export const PUBLICATION_TEXT: Record<string, string> = { QUEUED: 'Menunggu', POSTING: 'Sedang diposting', POSTED: 'Terkirim', FAILED: 'Gagal', CANCELLED: 'Dibatalkan' };
