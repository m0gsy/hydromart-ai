// AI-30: the words of the content calendar. A result travels in the query string as one of these codes.
import { GBP_ERROR } from '@/lib/gbp/labels';

export type ContentError =
  | 'NOT_ALLOWED'
  | 'NO_ITEM'
  | 'WRONG_STATE'
  | 'BAD_FIELDS'
  | 'BAD_DAY'
  | 'NO_CLAIM'
  | 'CLAIM_NOT_VALID'
  | 'BAD_WORDING'
  | 'STRAY_NUMBER'
  | 'SAME_PERSON'
  | 'NOTE_REQUIRED'
  | 'BAD_URL'
  | 'STALE'
  | 'BAD_VIDEO'
  | 'TOO_LONG'
  | 'NOT_CLEARED'
  | 'NO_LOCATION'
  | 'GBP_RULES'
  | 'REVISION_NOTE'
  | 'BAD_RULE'
  | 'HAS_NEXT'
  | 'VIDEO_RULES'
  | 'CLIP_UPLOADER'
  | 'NO_RENDER'
  | 'RENDER_PENDING';
export type ContentDone = 'CREATED' | 'SAVED' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'TAYANG' | 'REVISION' | 'NEXT_VERSION' | 'TAKEN_BACK';

export const CONTENT_ERROR: Record<ContentError, string> = {
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan itu.',
  NO_ITEM: 'Naskah tidak ditemukan.',
  WRONG_STATE: 'Naskah ini tidak dalam keadaan yang memungkinkan langkah itu.',
  BAD_FIELDS: 'Judul 1 sampai 100 karakter, isi 1 sampai 2000, brief visual paling banyak 300; pilih kanal dan topik dari daftar.',
  BAD_DAY: 'Hari tayang harus tanggal yang nyata (YYYY-MM-DD).',
  NO_CLAIM: 'Naskah harus mengutip paling sedikit satu klaim yang disetujui (kecuali kabar tanpa angka).',
  CLAIM_NOT_VALID: 'Ada klaim yang dikutip yang belum disetujui, sudah ditarik, atau tidak berlaku pada hari tayang.',
  BAD_WORDING: 'Naskah memuat kata terlarang (janji pasti, testimoni), emoji, tanda pisah panjang, atau tidak memakai "calon mitra".',
  STRAY_NUMBER: 'Ada angka di naskah yang tidak berasal dari klaim yang dikutip.',
  SAME_PERSON: 'Naskah disetujui orang lain, bukan penulis, pengaju, atau penyunting terakhirnya.',
  CLIP_UPLOADER: 'Video ini memakai klip yang Anda unggah, jadi orang lain yang menyetujuinya.',
  STALE: 'Naskah atau klaim yang dikutipnya berubah sejak Anda membukanya. Buka lagi, baca ulang, lalu putuskan.',
  NOTE_REQUIRED: 'Tulis catatan penolakan (1 sampai 300 karakter).',
  BAD_URL: 'Tautan harus dimulai dengan https:// dan paling banyak 300 karakter. Untuk video: alamat publik di YouTube, TikTok, Instagram, atau Facebook.',
  BAD_VIDEO: 'Detail video: durasi 5 sampai 600 detik, rasio dari daftar, daftar adegan 1 sampai 1200 karakter, teks layar paling banyak 300, tanpa alamat web, @, atau deretan 7 angka.',
  TOO_LONG: 'Narasi terlalu panjang untuk durasi video (paling banyak 15 karakter per detik).',
  NOT_CLEARED: 'Ada klaim yang dikutip yang wajib tinjauan hukum dan belum lolos pada hari unggah. Video baru bisa ditandai sudah diunggah setelah klaimnya lolos.',
  NO_LOCATION: GBP_ERROR.NO_LOCATION!,
  GBP_RULES: GBP_ERROR.GBP_RULES!,
  REVISION_NOTE: 'Tulis catatan revisi 1 sampai 500 karakter, tanpa kata terlarang, tautan, @, atau deretan 7 angka.',
  BAD_RULE: 'Aturan yang dipilih tidak dikenal.',
  HAS_NEXT: 'Versi berikutnya dari naskah ini sudah dibuat.',
  VIDEO_RULES: 'Ada aturan video yang belum lolos (lihat daftar cek di inbox atau di halaman naskah), jadi video ini belum bisa disetujui.',
  NO_RENDER: 'Buat video dulu dari naskah dan klip terbaru.',
  RENDER_PENDING: 'Tunggu video selesai dibuat.',
};

export const CONTENT_DONE: Record<ContentDone, string> = {
  CREATED: 'Naskah disimpan sebagai draf.',
  SAVED: 'Naskah disimpan.',
  SUBMITTED: 'Naskah diajukan untuk disetujui.',
  APPROVED: 'Naskah disetujui. Tayangnya dilakukan manual di kanal, lalu tandai di sini.',
  REJECTED: 'Naskah ditolak.',
  TAYANG: 'Naskah ditandai sudah tayang.',
  REVISION: 'Revisi diminta. Naskah ini ditutup; penulis membuat versi berikutnya.',
  NEXT_VERSION: 'Versi berikutnya dibuat sebagai draf. Sunting, lalu ajukan.',
  TAKEN_BACK: 'Persetujuan otomatis ditarik. Naskah kembali menjadi draf dan menunggu orang.',
};

export const STATUS_TEXT: Record<string, string> = { DRAFT: 'Draf', PENDING: 'Menunggu persetujuan', APPROVED: 'Disetujui', REJECTED: 'Ditolak', TAYANG: 'Sudah tayang', REVISI: 'Revisi diminta' };
export const CHANNEL_TEXT: Record<string, string> = {
  INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook',
  TIKTOK: 'TikTok',
  WHATSAPP_STATUS: 'Status WhatsApp',
  WEBSITE: 'Situs',
  GOOGLE_BUSINESS: 'Google Bisnis',
  LAINNYA: 'Lainnya',
  YOUTUBE: 'YouTube (Shorts)',
};
export const TOPIC_TEXT: Record<string, string> = {
  EDUKASI_AIR: 'Edukasi air',
  LAYANAN_DEPOT: 'Layanan depot',
  PROSES_KEMITRAAN: 'Proses kemitraan',
  KABAR_HYDROMART: 'Kabar Hydromart',
};
export const FORMAT_TEXT: Record<string, string> = { POSTINGAN: 'Postingan', KARUSEL: 'Karusel', ARTIKEL: 'Artikel', VIDEO: 'Video' };
export const AUTHOR_TEXT: Record<string, string> = { AGENT_TEMPLATE: 'Agen (templat)', AGENT_LLM: 'Agen (LLM)', PERSON: 'Orang' };
/** AK-7b (Penyesuaian 19): who made a video, as the storyboard says it; a person is named by the page. */
export const MADE_BY: Record<string, string> = { AGENT_TEMPLATE: 'Dibuat agen Konten (templat)', AGENT_LLM: 'Dibuat agen Konten (model AI)' };

/** AK-7a: the rule a revision request names, by the code of the automatic check (a post's and an ad's). */
export const RULE_TEXT: Record<string, string> = {
  claims: 'Klaim yang dikutip',
  wording: 'Kata terlarang',
  numbers: 'Angka dari klaim',
  fits: 'Narasi muat dalam durasi',
  promise: 'Janji imbal hasil',
  label: 'Label AI di platform',
  subtitle: 'Subtitle di zona aman',
  legal: 'Nama badan usaha dan nomor STPW',
  limits: 'Batas panjang teks',
  brief: 'Brief visual',
  destination: 'Tujuan iklan',
};
