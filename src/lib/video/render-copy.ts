// AI-18c: the words a person reads for each narration code (plan section 3: codes are stored, shown in Indonesian here).
// V3 adds the render codes beside them.

/** Codes a narration or a render can end with. */
export const RENDER_ERROR: Record<string, string> = {
  NARRATION_TOO_LONG: 'Narasi lebih lama dari durasi video. Pendekkan naskah atau tambah durasi.',
  TTS_CAP: 'Kuota narasi bulan ini habis.',
  TTS_AUTH: 'Narasi belum bisa dibuat: kunci ElevenLabs ditolak atau kreditnya habis. Kabari admin.',
  TTS_VOICE_GONE: 'Narasi belum bisa dibuat: suara narasi tidak tersedia lagi. Kabari admin.',
  TTS_FAILED: 'Narasi gagal dibuat. Coba lagi beberapa saat lagi.',
};

/** "Dengar narasi" on /video/<post>. */
export const NARRATION_DONE: Record<string, string> = {
  NARRATION_READY: 'Narasi siap. Putar di bagian Narasi.',
};
export const NARRATION_ERROR: Record<string, string> = {
  ...RENDER_ERROR,
  DISK: 'Penyimpanan server hampir penuh, jadi narasi belum bisa disimpan. Kabari admin.',
  NOT_WRITER: 'Peran Anda tidak boleh membuat narasi.',
  NOT_DRAFT: 'Narasi hanya dibuat selama naskah masih draf atau ditolak.',
  NO_ITEM: 'Naskah video tidak ditemukan.',
  NO_FRAMES: 'Frame naskah ini belum tersusun, jadi narasinya belum bisa dibuat.',
};

/** The narration cap on /video. */
export const CAP_DONE: Record<string, string> = { TTS_CAP_SAVED: 'Plafon narasi disimpan.' };
export const CAP_ERROR: Record<string, string> = {
  NOT_ALLOWED: 'Hanya pengelola yang boleh mengubah plafon narasi.',
  BAD_CAP: 'Plafon harus angka 0 sampai 1.000.000 karakter.',
};
