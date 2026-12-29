// AK-4d: every question and caption of the Tim AI screens (Desain Akrab pages 20 to 25), once, for the views, the live
// blocks and the kit's samples. AI-AK9a added the approval figures; AI-AK9b the stored briefing, the review, the cost per lead,
// the agent's own suggestion and the question for the Kepala Tim.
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
  approvalKpi: 'Seberapa sering hasil agen disetujui?',
  normal: 'Berapa agen yang bekerja normal?',
  check: 'Agen mana yang perlu dicek?',
  stopAll: 'Hentikan semua agen',
  assistants: 'Asisten',
  costMonth: 'Biaya bulan ini',
  log: 'Apa saja yang dikerjakan agen ini, dari sumber apa?',
  approval: 'Hasil disetujui, 30 hari',
  trend: 'Apakah persetujuan membaik per minggu?',
  playbook: 'Playbook apa yang dipakai, versi berapa?',
  examples: 'Seperti apa hasil yang disetujui dan ditolak?',
  reviewsIn: 'Apa isi ulasan yang diteruskan ke CS?',
  askKt: 'Pertanyaan untuk agen Kepala Tim',
  suggestion: (name: string) => `Saran agen ${name}, bukan keputusan`,
  proposals: 'Usulan Kepala Tim untuk agen ini',
} as const;

/** What the switch does, as far as code and tests prove (switch-claims.test.ts). */
export const SWITCH_CAPTION = 'Mematikan agen menolak panggilan model berikutnya milik agen ini. Panggilan yang sedang berjalan selesai dulu.';

const SCAN_CAPTION = 'Mematikan agen menghentikan pemeriksaan paginya. Tanda yang sudah ada tetap tersimpan.';
/** The agents whose switch stops something other than model calls: what stops, and what does not. */
const CAPTIONS: Record<string, string> = {
  keuangan: SCAN_CAPTION,
  'stok-depot': SCAN_CAPTION,
  kepatuhan: SCAN_CAPTION,
  'sdm-ops': SCAN_CAPTION,
  'penerima-lead': 'Mematikan agen menahan lead dari iklan Meta sampai agen dinyalakan lagi (disimpan paling lama 90 hari). Formulir web dan WhatsApp tetap menerima calon mitra.',
  'tindak-lanjut': 'Mematikan agen menahan pesan tindak lanjut otomatis. Setelah dinyalakan lagi, pesan tertahan yang masih boleh dikirim akan menyusul; yang sudah tidak berlaku tidak dikirim.',
  penjadwal: 'Mematikan agen menghentikan tawaran jadwal di WhatsApp dan pengingatnya. Tautan jadwal yang sudah terkirim dan pembatalan tetap bekerja.',
  'layanan-pelanggan': 'Mematikan agen membuat setiap pesan pelanggan langsung diteruskan ke CS, dan pemesanan lewat WhatsApp berhenti.',
  reputasi: 'Mematikan agen menghentikan pengambilan ulasan, draf balasan dan kiriman ke Google Bisnis.',
};
export const switchCaption = (agentId: string): string => CAPTIONS[agentId] ?? SWITCH_CAPTION;
