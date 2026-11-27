import { isUuid } from '@/lib/read/format';

import { normalise } from './refusals';
import type { AssistantId } from './registry';

/**
 * AI-21: a question becomes an intent, a fixed set of metrics and a period, by a chip or a keyword
 * router. The data is chosen by these rules and never by the model: a model that picked what to
 * read could be talked into reading anything. ponytail: keywords, not understanding; an unknown
 * question is refused politely, and a better router is a later PR with its own eval.
 */
export type Intent = {
  /** The key the trail holds (`cash-cod`): a shape check refuses anything else. */
  key: string;
  assistant: AssistantId;
  /** The suggested question, as a chip. */
  question: string;
  keywords: RegExp;
  /** The snapshot keys (read.ts SPECS) this intent reads. */
  reads: readonly string[];
  /** Answered with this fixed text: no data, no LLM. */
  fixed?: string;
};

export const INTENTS: readonly Intent[] = [
  // Supervisor
  { key: 'stale', assistant: 'supervisor', question: 'Depot mana yang sudah lama tidak dikunjungi?', keywords: /\b(?:lama|belum pernah|jarang)\b/, reads: ['V-02'] },
  { key: 'priority', assistant: 'supervisor', question: 'Depot mana yang perlu saya kunjungi minggu ini?', keywords: /\b(?:kunjungi|dikunjungi|kunjungan|prioritas|datangi|depot mana)\b/, reads: ['V-01', 'V-02', 'V-03', 'V-04', 'T-01', 'U-04'] },
  { key: 'overdue', assistant: 'supervisor', question: 'Berapa tindak lanjut yang terlambat?', keywords: /\b(?:tindak lanjut|tenggat|terlambat|telat)\b/, reads: ['V-03'] },
  { key: 'target', assistant: 'supervisor', question: 'Bagaimana capaian omzet depot ini dibanding target?', keywords: /\b(?:target|capaian|omzet)\b/, reads: ['T-01'] },
  // Keuangan
  {
    key: 'glossary',
    assistant: 'keuangan',
    question: 'Apa beda laba bersih dan arus kas?',
    keywords: /\b(?:beda|bedanya|perbedaan)\b.*\b(?:laba|arus kas)\b/,
    reads: [],
    fixed: 'Laba bersih adalah omzet dikurangi biaya menurut rumus HQ, termasuk gaji pokok dan tunjangan. Arus kas adalah uang yang benar-benar masuk dan keluar, termasuk pembelian stok yang diterima, jadi bukan laba. Keduanya bisa berbeda jauh dalam satu bulan.',
  },
  { key: 'flags', assistant: 'keuangan', question: 'Apa saja kejanggalan kas yang masih terbuka?', keywords: /\b(?:kejanggalan|janggal|tanda|anomali|flag)\b/, reads: [] },
  { key: 'cash-cod', assistant: 'keuangan', question: 'Berapa selisih kas COD bulan ini dan di depot mana terbesar?', keywords: /\b(?:cod|setoran|selisih|kekurangan|kas)\b/, reads: ['U-04'] },
  { key: 'waiting-8', assistant: 'keuangan', question: 'Berapa pembayaran yang menunggu lebih dari 8 hari?', keywords: /\b(?:menunggu|pembayaran|belum lunas|8 hari)\b/, reads: ['U-02'] },
  { key: 'profit-last', assistant: 'keuangan', question: 'Bagaimana laba bersih bulan lalu?', keywords: /\b(?:laba|margin|untung|rugi)\b/, reads: ['L-06.prev', 'L-07.prev', 'L-08.prev'] },
  { key: 'omzet', assistant: 'keuangan', question: 'Berapa omzet bersih bulan ini?', keywords: /\b(?:omzet|penjualan|refund)\b/, reads: ['P-03', 'P-02'] },
  // SDM
  { key: 'late', assistant: 'sdm', question: 'Berapa hari terlambat bulan ini?', keywords: /\b(?:terlambat|telat|keterlambatan)\b/, reads: ['H-02'] },
  { key: 'attendance', assistant: 'sdm', question: 'Berapa tingkat kehadiran bulan ini dibanding bulan lalu?', keywords: /\b(?:kehadiran|hadir|absen|bolos)\b/, reads: ['H-02', 'H-02.prev'] },
  { key: 'turnover', assistant: 'sdm', question: 'Berapa turnover bulan lalu?', keywords: /\b(?:turnover|keluar|resign|berhenti|mundur)\b/, reads: ['H-07'] },
  { key: 'headcount', assistant: 'sdm', question: 'Berapa karyawan aktif sekarang?', keywords: /\b(?:karyawan|aktif|pegawai|staf|headcount)\b/, reads: ['H-01'] },
];

export const intentsOf = (a: AssistantId): Intent[] => INTENTS.filter((i) => i.assistant === a);

/** The intent of a chip (its key) or, failing that, of the typed question; null when neither fits. */
export function planQuestion(a: AssistantId, input: { chip?: string; text?: string }): Intent | null {
  const mine = intentsOf(a);
  if (input.chip) return mine.find((i) => i.key === input.chip) ?? null;
  const text = normalise(input.text ?? '');
  return text ? (mine.find((i) => i.keywords.test(text)) ?? null) : null;
}

/** The depot of `?depot=` when the reader may read it; anything else is ignored without a word (no existence leak). */
export function focusDepot(raw: string | undefined, readable: readonly { depotId: string }[]): string | null {
  if (!raw || !isUuid(raw)) return null;
  const id = raw.toLowerCase();
  return readable.some((d) => d.depotId === id) ? id : null;
}

export const UNKNOWN = 'Pertanyaan ini belum bisa saya jawab. Pilih salah satu di bawah.';
