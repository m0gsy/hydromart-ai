// AI-30c: the words of the ad screens. A result travels in the query string as one of these codes.
export type AdError =
  | 'NOT_ALLOWED'
  | 'NO_VARIANT'
  | 'NO_CAMPAIGN'
  | 'WRONG_STATE'
  | 'BAD_FIELDS'
  | 'BAD_DAY'
  | 'NO_CLAIM'
  | 'CLAIM_NOT_VALID'
  | 'BAD_WORDING'
  | 'STRAY_NUMBER'
  | 'BAD_DESTINATION'
  | 'SAME_PERSON'
  | 'NOTE_REQUIRED'
  | 'STALE'
  | 'DUPLICATE'
  | 'TOO_MANY'
  | 'GATE_CLOSED'
  | 'NOT_CLEARED'
  | 'BAD_META_ID'
  | 'NO_REVIEW'
  | 'REVIEW_EXPIRED'
  | 'BAD_ACCOUNT'
  | 'GATE_PERSON'
  | 'AGENT_STOPPED'
  | 'REVISION_NOTE'
  | 'BAD_RULE'
  | 'HAS_NEXT'
  | 'RISK_AGREE'
  | 'RISK_ALREADY';
export type AdDone = 'CREATED' | 'SAVED' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'LIVE' | 'ENDED' | 'GATE_SAVED' | 'GENERATED' | 'REVISION' | 'NEXT_VERSION';

export const AD_ERROR: Record<AdError, string> = {
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan itu.',
  NO_VARIANT: 'Variasi iklan tidak ditemukan.',
  NO_CAMPAIGN: 'Kampanye tidak ditemukan.',
  WRONG_STATE: 'Variasi ini tidak dalam keadaan yang memungkinkan langkah itu.',
  BAD_FIELDS: 'Judul 1 sampai 40 karakter, teks utama 1 sampai 500, deskripsi paling banyak 30, brief visual paling banyak 300; pilih format, ajakan, tujuan dan klaim (1 sampai 3) dari daftar.',
  BAD_DAY: 'Hari harus tanggal yang nyata (YYYY-MM-DD), hari akhir tidak sebelum hari mulai, hari tayang adalah hari ini, dan hari selesai bukan hari yang akan datang.',
  NO_CLAIM: 'Iklan harus mengutip 1 sampai 3 klaim yang disetujui.',
  CLAIM_NOT_VALID: 'Ada klaim yang dikutip yang belum disetujui, sudah ditarik, atau tidak berlaku dari hari mulai sampai hari akhir iklan.',
  BAD_WORDING: 'Iklan memuat kata terlarang (janji pasti, testimoni, "tanpa modal", desakan waktu atau kuota), emoji, tanda pisah panjang, atau tidak memakai "calon mitra".',
  STRAY_NUMBER: 'Ada angka di iklan yang tidak berasal dari klaim yang dikutip.',
  BAD_DESTINATION: 'Tujuan iklan belum bisa dipakai sekarang (formulir belum dibuka, nomor WhatsApp 3 belum siap, atau formulir Meta belum terdaftar dengan versi persetujuan yang berlaku).',
  SAME_PERSON: 'Iklan disetujui orang lain, bukan penulis, pengaju, atau penyunting terakhirnya.',
  NOTE_REQUIRED: 'Tulis catatan penolakan (1 sampai 300 karakter).',
  STALE: 'Iklan atau klaim yang dikutipnya berubah sejak Anda membukanya. Buka lagi, baca ulang, lalu putuskan.',
  DUPLICATE: 'Kampanye ini sudah punya variasi dengan judul dan teks utama yang sama.',
  TOO_MANY: 'Satu kampanye paling banyak 20 variasi, termasuk yang diminta revisi. Akhiri variasi lama dulu.',
  GATE_CLOSED: 'Gerbang iklan belum terbuka: pendapat hukum yang masih berlaku (atau risiko diterima pemilik) dan akun bisnis Meta harus dicatat dulu di Gerbang iklan.',
  NOT_CLEARED: 'Ada klaim yang dikutip yang belum lolos tinjauan hukum pada hari itu. Setiap klaim di iklan harus lolos.',
  BAD_META_ID: 'ID iklan Meta berupa 5 sampai 30 angka (boleh dikosongkan).',
  NO_REVIEW: 'Tinjauan hukum itu tidak ditemukan.',
  REVIEW_EXPIRED: 'Tinjauan hukum itu sudah lewat masa berlakunya.',
  GATE_PERSON: 'Dua orang berbeda: yang mencatat pendapat hukum (atau risiko diterima) bukan yang mencatat akun Meta, dan keduanya, dan pemilik yang mencatat risiko diterima, tidak menandai iklan tayang.',
  AGENT_STOPPED: 'Agen Iklan sedang dihentikan. Nyalakan dulu di Tim AI.',
  REVISION_NOTE: 'Tulis catatan revisi 1 sampai 500 karakter, tanpa kata terlarang, tautan, @, atau deretan 7 angka.',
  BAD_RULE: 'Aturan yang dipilih tidak dikenal.',
  HAS_NEXT: 'Versi berikutnya dari variasi ini sudah dibuat.',
  RISK_ALREADY: 'Risiko diterima sudah tercatat untuk pernyataan ini. Cabut dulu bila ingin mencatat ulang.',
  RISK_AGREE: 'Centang "Saya setuju" dulu sebelum mencatat risiko diterima.',
  BAD_ACCOUNT: 'ID akun bisnis Meta berupa 5 sampai 30 angka, dan hari verifikasinya tanggal yang nyata dan bukan hari yang akan datang.',
};

export const AD_DONE: Record<AdDone, string> = {
  CREATED: 'Variasi disimpan sebagai draf.',
  SAVED: 'Variasi disimpan.',
  SUBMITTED: 'Variasi diajukan untuk disetujui.',
  APPROVED: 'Variasi disetujui. Pasang sendiri di Meta, lalu tandai di sini.',
  REJECTED: 'Variasi ditolak.',
  LIVE: 'Variasi ditandai sudah tayang.',
  ENDED: 'Variasi ditandai selesai.',
  GATE_SAVED: 'Gerbang iklan disimpan.',
  GENERATED: 'Variasi dibuat sebagai draf. Baca, sunting, lalu ajukan.',
  REVISION: 'Revisi diminta. Variasi ini ditutup; penulis membuat versi berikutnya.',
  NEXT_VERSION: 'Versi berikutnya dibuat sebagai draf. Sunting, lalu ajukan.',
};

export const AD_STATUS: Record<string, string> = { DRAFT: 'Draf', PENDING: 'Menunggu persetujuan', APPROVED: 'Disetujui', REJECTED: 'Ditolak', LIVE: 'Tayang', ENDED: 'Selesai', REVISI: 'Revisi diminta' };
export const AD_FORMAT: Record<string, string> = { GAMBAR: 'Gambar', KARUSEL: 'Karusel', VIDEO: 'Video' };
export const AD_CTA: Record<string, string> = { DAFTAR: 'Daftar', HUBUNGI_KAMI: 'Hubungi kami', KIRIM_PESAN_WHATSAPP: 'Kirim pesan WhatsApp', PELAJARI_SELENGKAPNYA: 'Pelajari selengkapnya' };
export const AD_DESTINATION: Record<string, string> = { FORMULIR: 'Formulir di situs', WHATSAPP: 'WhatsApp nomor 3', FORMULIR_META: 'Formulir Meta (Lead Ads)' };
