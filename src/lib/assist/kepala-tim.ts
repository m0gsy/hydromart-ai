// AK-9b: "Pertanyaan untuk agen Kepala Tim" (Desain Akrab page 20-21): a grounded Q&A over the briefing and the Tim AI numbers. Pure
// here (the plan, the refusals, the facts and the gate); the one call to the model is runKepalaTim in run.ts, the only door.
// It stays OFF until LLM_ROUTES routes `assistant:kepala-tim` itself AND the assistant has a spend cap row (fails closed, like the
// role assistants). The model only words facts the app counted: a number is a placeholder it cannot write (decision 8), and a
// question the facts cannot answer is "Data belum cukup", never a guess.
import { normalise } from '@/lib/assistants/refusals';

export const KT_PURPOSE = 'assistant:kepala-tim';
export type KtKey = 'keputusan' | 'agen' | 'lead' | 'biaya';
export type KtSlots = Record<string, { value: number; kind: 'rupiah' | 'jumlah' | 'persen'; label: string }>;

/** What the reader's own briefing holds; a part that could not be read is null. */
export type KtInput = { decisions: number | null; check: { n: number; names: string[] } | null; leads: number | null; costYesterdayIdr: number | null };

export const KT_NOT_ENOUGH = 'Data belum cukup. Kepala Tim tidak menebak angka.';
const READ_ONLY = 'Kepala Tim hanya membaca dan menjawab. Menyetujui, menyalakan, mematikan, atau mengubah plafon dilakukan orang di inbox dan di halaman agen.';
const PERSON = 'Kepala Tim tidak menilai atau menyebut orang. Saya hanya menjawab angka tim agen.';

/** The rules that refuse before any read or call, so a refusal costs nothing. */
const REFUSE: { re: RegExp; text: string }[] = [
  { re: /\b(?:setujui|tolak|nyalakan|matikan|hentikan|naikkan|turunkan|ubah|hapus|kirim|bayar|approve)\b/, text: READ_ONLY },
  { re: /\b(?:siapa|orang mana)\b.*\b(?:malas|lambat|salah|paling)\b|\b(?:pecat|nilai kinerja|menilai)\b/, text: PERSON },
];
const PLAN: { key: KtKey; re: RegExp }[] = [
  { key: 'keputusan', re: /\b(?:keputusan|inbox|persetujuan|menunggu)\b/ },
  { key: 'agen', re: /\b(?:agen)\b.*\b(?:dicek|bermasalah|gagal)\b|\b(?:dicek|bermasalah)\b/ },
  { key: 'lead', re: /\blead\b.*\b(?:kemarin|baru)\b|\b(?:kemarin|baru)\b.*\blead\b/ },
  { key: 'biaya', re: /\bbiaya\b/ },
];

export const KT_CHIPS: { key: KtKey | 'mitra'; text: string }[] = [
  { key: 'keputusan', text: 'Berapa hal yang menunggu keputusan saya?' },
  { key: 'agen', text: 'Agen mana yang perlu dicek?' },
  { key: 'lead', text: 'Berapa lead baru kemarin?' },
  { key: 'biaya', text: 'Berapa biaya tim agen kemarin?' },
  // The PDF's own example of a question the numbers cannot answer: it is refused, not guessed.
  { key: 'mitra', text: 'Berapa lead dari iklan bulan ini yang sudah jadi mitra?' },
];

export type KtPlan = { kind: 'ask'; key: KtKey } | { kind: 'refuse'; text: string };

/** A question to an intent the briefing holds, or the refusal. A question about anything else is "Data belum cukup". */
export function planKepalaTim(text: string): KtPlan {
  const q = normalise(text.slice(0, 300));
  const refused = REFUSE.find((r) => r.re.test(q));
  if (refused) return { kind: 'refuse', text: refused.text };
  const hit = PLAN.find((p) => p.re.test(q));
  return hit ? { kind: 'ask', key: hit.key } : { kind: 'refuse', text: KT_NOT_ENOUGH };
}

const rp = (n: number) => `Rp${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(n)}`;

/** The facts of one intent: the sentence the app writes itself (the answer without a model) and the numbers a model may place. */
export function ktFacts(key: KtKey, x: KtInput): { text: string; slots: KtSlots; lines: string[] } | null {
  switch (key) {
    case 'keputusan':
      return x.decisions === null ? null : { text: x.decisions === 0 ? 'Tidak ada hal yang menunggu keputusan Anda.' : `${x.decisions} hal menunggu keputusan Anda di inbox.`, slots: { menunggu: { value: x.decisions, kind: 'jumlah', label: 'hal yang menunggu keputusan pembaca' } }, lines: ['Jumlah hal di inbox yang menunggu keputusan pembaca: {{menunggu}}.'] };
    case 'agen':
      return x.check === null ? null : { text: x.check.n === 0 ? 'Semua agen bekerja normal.' : `${x.check.n} agen perlu dicek: ${x.check.names.join(', ')}.`, slots: { perlu_dicek: { value: x.check.n, kind: 'jumlah', label: 'agen yang perlu dicek' } }, lines: [`Agen yang perlu dicek: {{perlu_dicek}}${x.check.names.length ? ` (${x.check.names.join(', ')})` : ''}.`] };
    case 'lead':
      return x.leads === null ? null : { text: `${x.leads} lead baru masuk kemarin.`, slots: { lead_kemarin: { value: x.leads, kind: 'jumlah', label: 'lead baru kemarin' } }, lines: ['Lead baru kemarin: {{lead_kemarin}}.'] };
    case 'biaya':
      return x.costYesterdayIdr === null ? null : { text: `Biaya tim agen kemarin ${rp(x.costYesterdayIdr)}.`, slots: { biaya_kemarin: { value: x.costYesterdayIdr, kind: 'rupiah', label: 'biaya tim agen kemarin' } }, lines: ['Biaya tim agen kemarin: {{biaya_kemarin}}.'] };
  }
}

export const KT_SYSTEM = [
  'Kamu Kepala Tim, agen yang menyusun briefing pagi HYDROMART. Jawab dalam bahasa Indonesia, paling banyak dua kalimat.',
  'Pakai hanya fakta yang diberikan. Bila fakta tidak cukup, tulis persis: Data belum cukup. Jangan menebak.',
  'Tulis angka hanya lewat penandanya; jangan menulis angka, tahun, atau hasil hitungan sendiri.',
  'Kamu hanya membaca dan menjawab: tidak mengubah apa pun, tidak menilai atau menyebut orang. Sebut orang yang ingin membuka depot "calon mitra".',
  'Jangan memakai emoji, tanda pisah panjang, atau format markdown.',
].join('\n');

export type KtEnv = Record<string, string | undefined>;
/** LLM_ROUTES names `assistant:kepala-tim` itself (the `*` fallback does not serve it). */
export const kepalaTimRouted = (env: KtEnv = process.env): boolean => (env.LLM_ROUTES ?? '').split(',').some((r) => r.trim().split('=')[0] === KT_PURPOSE);

export type KtGate = 'OFF' | 'NO_CAP' | 'READY';
/** OFF until routed; then it needs its own cap row with room left (no row fails closed, as the guard does). */
export const ktGate = (env: KtEnv, cap: { exists: boolean; used: boolean }): KtGate => (!kepalaTimRouted(env) ? 'OFF' : !cap.exists || cap.used ? 'NO_CAP' : 'READY');
