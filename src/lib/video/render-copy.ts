// AI-18c: the words a person reads for each narration code (plan section 3: codes are stored, shown in Indonesian here).
// V3 adds the render codes beside them.

/** Codes a narration or a render can end with. */
export const RENDER_ERROR: Record<string, string> = {
  NARRATION_TOO_LONG: 'Narasi lebih lama dari durasi video. Pendekkan naskah atau tambah durasi.',
  TTS_CAP: 'Plafon narasi bulan ini habis. Pengelola bisa menaikkannya di Pustaka video.',
  TTS_AUTH: 'Narasi belum bisa dibuat: layanan suara menolak permintaan. Kabari admin.',
  TTS_VOICE_GONE: 'Narasi belum bisa dibuat: suara narasi tidak tersedia lagi. Kabari admin.',
  TTS_FAILED: 'Narasi gagal dibuat. Coba lagi beberapa saat lagi.',
};

/** "Dengar narasi" on /video/<post>. */
export const NARRATION_DONE: Record<string, string> = {
  NARRATION_READY: 'Narasi siap. Putar di bagian Narasi.',
};
/** Spread after the clip codes on the storyboard: NOT_ALLOWED there may come from a clip action, "Dengar narasi", or a sign-in whose access lapsed. */
export const NARRATION_ERROR: Record<string, string> = {
  ...RENDER_ERROR,
  NOT_ALLOWED: 'Peran Anda tidak boleh mengubah video ini.',
  DISK: 'Penyimpanan server bermasalah, jadi narasi belum bisa disimpan. Kabari admin.',
  NOT_WRITER: 'Peran Anda tidak boleh membuat narasi.',
  NOT_DRAFT: 'Narasi hanya dibuat selama naskah masih draf atau ditolak.',
  NO_ITEM: 'Naskah video tidak ditemukan.',
  NO_FRAMES: 'Frame naskah ini belum tersusun, jadi narasinya belum bisa dibuat.',
};

/**
 * The narration cap on /video (spread last there, after the storyboard codes a form with a bad id is sent back with).
 * NOT_ALLOWED stays neutral: on /video it may come from the cap editor or from a storyboard form whose sign-in lapsed.
 */
export const CAP_DONE: Record<string, string> = { TTS_CAP_SAVED: 'Plafon narasi disimpan.' };
export const CAP_ERROR: Record<string, string> = {
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan ini.',
  BAD_CAP: 'Plafon harus angka 0 sampai 1.000.000 karakter.',
};
