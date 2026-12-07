// AI-18c: the words a person reads for each narration code (plan section 3: codes are stored, shown in Indonesian here).
// AI-18d: and for each render code, stored in video_renders.error_code and read on the status line of a render.

/** Codes a narration or a render can end with (a render stores the narration's code when its narration fails). */
export const RENDER_ERROR: Record<string, string> = {
  NARRATION_TOO_LONG: 'Narasi lebih lama dari durasi video. Pendekkan naskah atau tambah durasi.',
  TTS_CAP: 'Plafon narasi bulan ini habis. Pengelola bisa menaikkannya di Pustaka video.',
  TTS_AUTH: 'Narasi belum bisa dibuat: layanan suara menolak permintaan. Kabari admin.',
  TTS_VOICE_GONE: 'Narasi belum bisa dibuat: suara narasi tidak tersedia lagi. Kabari admin.',
  TTS_FAILED: 'Narasi gagal dibuat. Coba lagi beberapa saat lagi.',
  DISK: 'Penyimpanan server bermasalah, jadi narasi belum bisa disimpan. Kabari admin.',
  NO_STPW: 'Nomor STPW yang disetujui belum ada untuk tanggal tayang ini, jadi frame penutup belum bisa dibuat.',
  CLIP_MISSING: 'Ada klip di frame yang sudah tidak ada. Pasang klip lain atau lepas klipnya.',
  CLIP_BAD: 'Ada klip yang tidak bisa dibaca, lebih dari 60 detik, sisi pendeknya di bawah 480 piksel, atau resolusinya di atas 4K. Ganti klipnya.',
  QUOTA: 'Ruang video penuh (20 GB). Hapus klip lama atau tunggu pembersihan.',
  STALLED: 'Pembuatan video terhenti di tengah jalan. Buat lagi.',
  RENDER_FAILED: 'Video gagal dibuat. Coba lagi beberapa saat lagi.',
  SWITCHED_OFF: 'Pembuatan video sedang dihentikan pengelola.',
};

/** The status line of a render; PURGED: the newest finished video's file was removed and no older one is kept. */
export const RENDER_STATUS: Record<string, string> = { QUEUED: 'Antre', RUNNING: 'Sedang dibuat', DONE: 'Selesai', FAILED: 'Gagal', PURGED: 'Sudah dihapus dari server' };

/** "Buat video" on /video/<post>: its own codes beside the stored ones (the storyboard's notice also reads the clip and narration codes). */
export const RENDER_DONE: Record<string, string> = { RENDER_QUEUED: 'Video masuk antrean. Halaman ini memuat ulang sendiri sampai videonya selesai.' };
export const RENDER_REQUEST_ERROR: Record<string, string> = {
  ...RENDER_ERROR,
  NOT_RENDERER: 'Peran Anda tidak boleh membuat video.',
  RENDER_NOT_DRAFT: 'Video hanya dibuat selama naskah masih draf atau ditolak.',
  RENDER_NO_FRAMES: 'Frame naskah ini belum tersusun, jadi videonya belum bisa dibuat.',
  RENDER_BUSY: 'Video naskah ini sedang dibuat. Tunggu sampai selesai.',
  RENDER_CURRENT: 'Video dari naskah dan klip terbaru sudah ada.',
};

/** "Dengar narasi" on /video/<post>. */
export const NARRATION_DONE: Record<string, string> = {
  NARRATION_READY: 'Narasi siap. Putar di bagian Narasi.',
};
/** Spread after the clip codes on the storyboard: NOT_ALLOWED there may come from a clip action, "Dengar narasi", or a sign-in whose access lapsed. */
export const NARRATION_ERROR: Record<string, string> = {
  ...RENDER_ERROR,
  NOT_ALLOWED: 'Peran Anda tidak boleh mengubah video ini.',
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

/** AI-18d: the switch "Hentikan pembuatan video" on /video (manage users; a reason is required both ways). */
export const SWITCH_DONE: Record<string, string> = { RENDER_STOPPED: 'Pembuatan video dihentikan. Video yang antre dibatalkan.', RENDER_STARTED: 'Pembuatan video dinyalakan lagi.' };
export const SWITCH_ERROR: Record<string, string> = { REASON_REQUIRED: 'Tulis alasan (1 sampai 500 karakter).' };
