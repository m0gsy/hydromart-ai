// AI-29: the words of the Tim AI screens. A result travels in the query string as one of these
// codes, never as text.
import type { AgentError, Done } from './control';

export const ERROR: Record<AgentError, string> = {
  NO_AGENT: 'Agen tidak ditemukan.',
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan itu.',
  LOCKED: 'Agen ini dikunci atasannya. Hanya atasan itu atau Direksi yang boleh menyalakannya lagi.',
  REASON_REQUIRED: 'Tulis alasan (1 sampai 500 karakter).',
  BAD_CAP: 'Plafon harus bilangan rupiah utuh, paling banyak 100.000.000.',
  CAP_OVER_TEAM: 'Plafon satu agen tidak boleh melebihi plafon tim.',
  BAD_TEXT: 'Teks kosong, terlalu panjang, atau melanggar aturan tulisan (pakai "calon mitra", tanpa emoji dan tanda pisah panjang).',
  NO_DRAFT: 'Yang dimaksud tidak ditemukan.',
  ALREADY_DONE: 'Sudah diputuskan sebelumnya.',
  BAD_SETTINGS: 'Setelan tidak masuk akal: periksa rentang tiap angka.',
  NOTE_REQUIRED: 'Tulis alasan penolakan (1 sampai 300 karakter).',
  EXPIRED: 'Usulan ini sudah kedaluwarsa: bulannya sudah lewat. Kepala Tim membuat usulan baru bila masih perlu.',
  DRAFT_WAITING: 'Masih ada draf playbook agen ini yang menunggu persetujuan di inbox. Putuskan draf itu dulu; saran ini tidak menimpanya.',
};

export const DONE: Record<Done, string> = {
  STOPPED: 'Agen dihentikan.',
  STOPPED_ALL: 'Semua agen dihentikan. Tanya AI tetap berjalan.',
  STARTED: 'Agen dinyalakan.',
  ASSISTANT_STOPPED: 'Asisten dihentikan. Halamannya tetap menampilkan angka, tanpa jawaban tertulis.',
  ASSISTANT_STARTED: 'Asisten dinyalakan lagi.',
  CAP_SET: 'Plafon agen disimpan.',
  PLAYBOOK_DRAFTED: 'Draf playbook disimpan. Versi yang berlaku tidak berubah sampai draf ini disetujui.',
  PLAYBOOK_APPROVED: 'Playbook disetujui dan sekarang berlaku.',
  PLAYBOOK_APPROVED_ON: 'Playbook disetujui dan sekarang berlaku. Agen dinyalakan lagi.',
  PLAYBOOK_APPROVED_OFF: 'Playbook disetujui dan sekarang berlaku. Agen tetap mati karena dikunci atasannya: hanya atasan itu atau Direksi yang menyalakannya.',
  PLAFON_APPROVED: 'Plafon dinaikkan sampai akhir bulan ini.',
  PLAFON_REJECTED: 'Usulan plafon ditolak. Usulannya tetap tercatat.',
  SUGGESTION_ACCEPTED: 'Saran diterima. Draf playbook menunggu persetujuan di inbox.',
  SUGGESTION_IGNORED: 'Saran diabaikan. Catatannya tersimpan.',
  BRIEFING_COMPOSED: 'Briefing disusun ulang.',
  TARGET_APPROVED: 'Target disetujui.',
  TARGET_REJECTED: 'Target ditolak. Usulannya tetap tercatat.',
  FLAG_ACKNOWLEDGED: 'Tanda ditandai sudah dilihat.',
  FLAG_DISMISSED: 'Tanda ditutup.',
  SETTINGS_SET: 'Setelan disimpan.',
  LLM_PRIMARY_SET: 'Kunci utama disimpan. Panggilan berikutnya memakainya dalam setengah menit.',
};

export const RULE: Record<string, string> = {
  REPEATED_SHORTFALL: 'Selisih kas berulang',
  LARGE_SHORTFALL: 'Selisih kas besar dalam sehari',
  PAYMENT_AGE_8_PLUS: 'Pembayaran menunggu 8 hari atau lebih',
  AGENT_SPEND_PACE: 'Biaya agen lebih cepat dari jatah bulan berjalan',
};
