// AK-4d: every question and caption of the Tim AI screens (Desain Akrab pages 20 to 25), once, for the views, the live
// blocks and the kit's samples. Nothing of AI-AK9 is written here: no approval rate, no stored briefing, no review, no
// cost per lead, no agent suggestion.
export const TQ = {
  briefing: 'Briefing pagi',
  decide: 'Perlu keputusan Anda',
  attention: 'Agen yang perlu dicek',
  attentionNone: 'Semua agen bekerja normal.',
  results: 'Hasil kerja tim kemarin',
  other: 'Info lainnya',
  offAgent: (name: string) => `Apa yang dikerjakan agen ${name} kemarin?`,
  noData: 'Belum ada data, bukan nol',
  list: 'Tim agen AI',
  cost: 'Berapa biaya tim agen bulan ini?',
  normal: 'Berapa agen yang bekerja normal?',
  check: 'Agen mana yang perlu dicek?',
  stopAll: 'Hentikan semua agen',
  assistants: 'Asisten',
  costMonth: 'Biaya bulan ini',
  log: 'Apa saja yang dikerjakan agen ini?',
  playbook: 'Playbook apa yang dipakai, versi berapa?',
  examples: 'Seperti apa hasil yang disetujui dan ditolak?',
} as const;

/** What the switch does, as far as code and tests prove (switch-claims.test.ts). */
export const SWITCH_CAPTION = 'Mematikan agen menolak panggilan model berikutnya milik agen ini. Panggilan yang sedang berjalan selesai dulu.';
