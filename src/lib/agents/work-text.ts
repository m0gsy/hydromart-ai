// AK-9a: "Kerja terakhir" as a sentence. The work log keeps a kind and a summary of ids and counts; this turns the newest line
// into the words the design shows. One text per kind; a kind not listed gets a neutral sentence, never the raw summary.
import type { TeamAccess } from './rules';

/** `a=1 b=x` to {a: '1', b: 'x'}; a word that is not key=value is skipped. */
export function pairs(summary: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const w of summary.split(/\s+/)) {
    const i = w.indexOf('=');
    if (i > 0) out[w.slice(0, i)] = w.slice(i + 1);
  }
  return out;
}

/** A count only if it is digits: any other value is never put into a sentence. */
const n = (v: string | undefined): number | null => (v !== undefined && /^\d{1,6}$/.test(v) ? Number(v) : null);
const plural = (v: string | undefined, one: string, many: (c: number) => string): string => {
  const c = n(v);
  return c === null ? one : many(c);
};

type Maker = (kv: Record<string, string>) => string;
const fixed =
  (text: string): Maker =>
  () =>
    text;

const MAKERS: Record<string, Maker> = {
  AD_DRAFT: (kv) => (kv.made ? plural(kv.made, 'Menyiapkan variasi iklan', (c) => `Menyiapkan ${c} variasi iklan untuk uji A/B`) : 'Menyiapkan draf iklan'),
  AD_WEEKLY: (kv) => {
    const made = n(kv.made);
    const submitted = n(kv.submitted);
    return made === null || submitted === null ? 'Menulis variasi iklan mingguan' : `Menulis variasi iklan mingguan: ${made} dibuat, ${submitted} diajukan`;
  },
  AD_APPROVED: fixed('Variasi iklan disetujui'),
  AD_REJECTED: fixed('Variasi iklan ditolak'),
  AD_REVISION: fixed('Variasi iklan diminta direvisi'),
  AD_LIVE: fixed('Variasi iklan ditandai tayang'),
  CONTENT_DRAFT: fixed('Menyusun draf konten'),
  CONTENT_APPROVED: fixed('Naskah konten disetujui'),
  CONTENT_AUTO_APPROVED: fixed('Naskah konten disetujui otomatis, lulus semua pemeriksaan'),
  CONTENT_TAKEN_BACK: fixed('Persetujuan otomatis naskah konten ditarik kembali'),
  CONTENT_REJECTED: fixed('Naskah konten ditolak'),
  CONTENT_REVISION: fixed('Naskah konten diminta direvisi'),
  CONTENT_CALENDAR: fixed('Menyusun jadwal konten'),
  WEEKLY_TARGETS: (kv) => plural(kv.proposals, 'Menetapkan target mingguan', (c) => `Menetapkan target mingguan untuk ${c} agen`),
  SCAN: (kv) => plural(kv.flags, 'Memindai kas depot', (c) => (c === 0 ? 'Memindai kas depot, tidak ada tanda baru' : `Memindai kas depot, ${c} tanda baru`)),
  STOCK_SCAN: (kv) => plural(kv.flags, 'Memeriksa stok semua depot', (c) => (c === 0 ? 'Memeriksa stok semua depot, tidak ada tanda baru' : `Memeriksa stok semua depot, ${c} tanda baru`)),
  COMPLIANCE_SCAN: (kv) => plural(kv.flags, 'Memeriksa uji air dan izin depot', (c) => (c === 0 ? 'Memeriksa uji air dan izin depot, tidak ada tanda baru' : `Memeriksa uji air dan izin depot, ${c} tanda baru`)),
  OPERATIONS_SCAN: (kv) => plural(kv.flags, 'Memeriksa kunjungan dan kehadiran', (c) => (c === 0 ? 'Memeriksa kunjungan dan kehadiran, tidak ada tanda baru' : `Memeriksa kunjungan dan kehadiran, ${c} tanda baru`)),
  LEADS_DAY: (kv) => plural(kv.new, 'Merekap calon mitra yang masuk kemarin', (c) => (c === 0 ? 'Rekap kemarin: tidak ada calon mitra baru' : `Rekap kemarin: ${c} calon mitra baru diterima`)),
  FOLLOW_UPS_DAY: (kv) => plural(kv.sent, 'Merekap pesan tindak lanjut kemarin', (c) => (c === 0 ? 'Rekap kemarin: tidak ada pesan tindak lanjut yang perlu dikirim' : `Rekap kemarin: ${c} pesan tindak lanjut terkirim`)),
  BOOKINGS_DAY: (kv) => plural(kv.booked, 'Merekap jadwal konsultasi', (c) => `Rekap kemarin: ${c} jadwal konsultasi dibuat${n(kv.today) === null ? '' : `, ${n(kv.today)} konsultasi hari ini`}`),
  ANSWERS_DAY: (kv) => plural(kv.replies, 'Merekap jawaban WhatsApp kemarin', (c) => (c === 0 ? 'Rekap kemarin: tidak ada pesan yang perlu dijawab' : `Rekap kemarin: ${c} jawaban terkirim ke pelanggan`)),
  COMPETITOR_WEEKLY: (kv) => plural(kv.sightings, 'Merangkum pantauan pesaing minggu ini', (c) => `Merangkum pantauan pesaing minggu ini, ${c} temuan`),
  COMPETITOR_ERASED: fixed('Menghapus catatan pesaing'),
  COMPETITOR_DEACTIVATED: fixed('Menonaktifkan catatan pesaing'),
  GBP_REVIEWS: (kv) => plural(kv.fetched, 'Mengambil ulasan Google', (c) => `Mengambil ${c} ulasan Google`),
  GBP_DRAFT: fixed('Menyusun draf balasan ulasan'),
  GBP_REPLIES: (kv) => plural(kv.posted, 'Memeriksa balasan ulasan', (c) => `Mengirim ${c} balasan ulasan`),
  GBP_REPLY_APPROVED: fixed('Balasan ulasan disetujui'),
  GBP_REPLY_REJECTED: fixed('Balasan ulasan ditolak'),
  GBP_SYNC: (kv) => plural(kv.posted, 'Memeriksa kiriman Google Bisnis', (c) => `Memposting ${c} kiriman ke Google Bisnis`),
  GBP_RETENTION: fixed('Merapikan data ulasan lama'),
  GBP_PAUSED: fixed('Pengiriman Google Bisnis dijeda'),
  GBP_RELEASED: fixed('Pengiriman Google Bisnis dilanjutkan'),
  CLAIM_APPROVED: fixed('Klaim disetujui'),
  CLAIM_WITHDRAWN: fixed('Klaim ditarik'),
  PLAYBOOK_DRAFT: fixed('Draf playbook baru disimpan'),
  PLAYBOOK_APPROVED: fixed('Playbook disetujui'),
  BRIEFING: fixed('Menyusun briefing pagi'),
  CAP_PROPOSAL_REJECTED: fixed('Usulan plafon ditolak'),
  CAP_PROPOSAL_EXPIRED: fixed('Usulan plafon kedaluwarsa'),
  CAP_PROPOSED: fixed('Mengusulkan plafon baru untuk satu agen'),
  PLAYBOOK_PROPOSED: fixed('Mengusulkan aturan playbook baru untuk satu agen'),
  SUGGESTION_ACCEPTED: fixed('Saran agen diterima menjadi draf playbook'),
  SUGGESTION_IGNORED: fixed('Saran agen diabaikan'),
  STOPPED: fixed('Agen dihentikan oleh seorang atasan'),
  STARTED: fixed('Agen dinyalakan lagi'),
  CAP_SET: fixed('Plafon agen diubah'),
  SETTINGS_SET: fixed('Setelan agen diubah'),
  LLM_PRIMARY_SET: fixed('Kunci utama model diubah'),
  CHART_NOTE_ADDED: fixed('Catatan grafik ditambahkan'),
  CHART_NOTE_DELETED: fixed('Catatan grafik dihapus'),
};

const NEUTRAL = 'Mencatat pekerjaan';

/** The sentence for one log line: `Gagal: ...` when it failed, a neutral sentence for a kind nobody wrote a text for. */
export function workSentence(line: { kind: string; summary: string; outcome: string }): string {
  const make = MAKERS[line.kind];
  const text = make ? make(pairs(line.summary)) : NEUTRAL;
  return line.outcome === 'FAILED' ? `Gagal: ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
}

/** A line with names or personal data is seen by the agent's boss and whoever manages the team: nobody else. */
export const maySeeSensitive = (a: Pick<TeamAccess, 'manage' | 'role'>, agent: { bossRole: string }): boolean => a.manage || a.role === agent.bossRole;
