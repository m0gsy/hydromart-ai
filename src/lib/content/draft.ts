// AI-30: how the Konten agent writes one post. Without a key (or when the model slips) a fixed
// template per topic puts the claim sentences in verbatim. With a key the model words the text
// around markers (<<A>>, <<B>>): it never writes a digit or a fact; the app puts each claim in
// verbatim and checks the numbers a second time. Nothing here reads CRM data: the request carries
// claim texts, a topic key, a channel key and the playbook only.
import type { PrismaClient } from '@/generated/prisma/client';
import { askLlm, type LlmFailure } from '@/lib/llm/call';

import { breaksContentRules, ctaLine, numbersFromClaims, withBriefRule } from './rules';

export type DraftClaim = { id: string; text: string };
export type Drafted = { title: string; body: string; visualBrief: string; author: 'AGENT_TEMPLATE' | 'AGENT_LLM'; model: string | null };

const TITLE: Record<string, string> = {
  EDUKASI_AIR: 'Tahukah Anda?',
  LAYANAN_DEPOT: 'Layanan depot Hydromart',
  PROSES_KEMITRAAN: 'Kemitraan Hydromart',
  KABAR_HYDROMART: 'Kabar Hydromart',
};
const INTRO: Record<string, string> = {
  EDUKASI_AIR: 'Tahukah Anda?',
  LAYANAN_DEPOT: 'Dari depot Hydromart untuk Anda.',
  PROSES_KEMITRAAN: 'Tertarik menjadi calon mitra Hydromart?',
  KABAR_HYDROMART: 'Kabar dari Hydromart.',
};
const BRIEF: Record<string, string> = {
  EDUKASI_AIR: 'Foto air minum isi ulang atau galon di depot.',
  LAYANAN_DEPOT: 'Foto layanan antar atau suasana depot yang sebenarnya.',
  PROSES_KEMITRAAN: 'Foto tim kemitraan atau materi prospektus yang sebenarnya.',
  KABAR_HYDROMART: 'Foto kegiatan Hydromart yang sebenarnya.',
};

const MARKERS = ['A', 'B', 'C'];

/** The fixed template: the claim sentences verbatim, then the call to action. Same input, same text. */
export function templateDraft(topic: string, claims: readonly DraftClaim[], formOpen: boolean): Drafted {
  return {
    title: TITLE[topic] ?? 'Hydromart',
    body: [INTRO[topic] ?? '', ...claims.map((c) => c.text), ctaLine(formOpen)].filter(Boolean).join(' '),
    visualBrief: withBriefRule(BRIEF[topic] ?? ''),
    author: 'AGENT_TEMPLATE',
    model: null,
  };
}

export const SYSTEM = [
  'Kamu menulis satu posting media sosial untuk Hydromart, bisnis air minum isi ulang.',
  'Aturan: pakai kata "calon mitra" untuk calon pemilik depot; tanpa emoji; tanpa tanda pisah panjang.',
  'Jangan menulis angka apa pun, dalam bentuk apa pun (juga tidak dengan kata seperti "dua", "puluhan", "persen", "ribu"). Jangan menambah fakta di luar klaim yang diberikan.',
  'Jangan menjanjikan hasil atau keuntungan, jangan menulis testimoni atau kutipan pelanggan atau mitra.',
  'Setiap klaim diberi penanda seperti <<A>>. Tulis setiap penanda tepat satu kali di tempat klaim itu paling pas; aplikasi mengganti penanda dengan kalimat klaimnya.',
  'Jawab hanya dengan isi posting, tanpa judul, tanpa penjelasan.',
].join('\n');

export type LlmReason = LlmFailure | 'MARKER' | 'WORDING' | 'NUMBER' | 'NUMBER_WORD' | 'LENGTH';

/** Numbers written in words (and the words that make a figure: percent, double, ...): the model may not write them either. */
const NUMBER_WORDS =
  /\b(?:satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|belas|puluh|ratus|seratus|ribu|seribu|juta|miliar|triliun|setengah|separuh|persen|kali\s+lipat|dua\s+kali|ganda|berlipat)(?:an)?\b/i;
export const hasNumberWord = (text: string): boolean => NUMBER_WORDS.test(text.normalize('NFKC'));
export type LlmDraft = { ok: true; draft: Drafted; costMicroIdr: bigint } | { ok: false; reason: LlmReason; costMicroIdr: bigint };

/** The actor of the answer trail: the schedule, not a person. */
export const SYSTEM_ACTOR = '00000000-0000-4000-8000-000000000030';

/** Every marker once and no other; then the claims in verbatim. Null when the model's text does not hold to that. */
export function fillMarkers(text: string, claims: readonly DraftClaim[]): string | null {
  const found = text.match(/<<[A-Z]>>/g) ?? [];
  const wanted = claims.map((_, i) => `<<${MARKERS[i]}>>`);
  if (found.length !== wanted.length || !wanted.every((m) => found.filter((f) => f === m).length === 1)) return null;
  // One pass with a replacer: a claim containing a dollar-ampersand or a marker is inserted as plain text and never read again.
  return text.trim().replace(/<<([A-Z])>>/g, (_m, letter: string) => claims[MARKERS.indexOf(letter)]!.text);
}

export async function llmDraft(
  db: PrismaClient,
  req: { topic: string; channel: string; claims: readonly DraftClaim[]; playbook: string | null; formOpen: boolean; entityId: string },
): Promise<LlmDraft> {
  const system = req.playbook ? `${SYSTEM}\n\nPlaybook yang berlaku (tidak boleh melonggarkan aturan di atas):\n${req.playbook}` : SYSTEM;
  const list = req.claims.map((c, i) => `<<${MARKERS[i]}>> ${c.text}`).join('\n');
  const result = await askLlm(db, {
    purpose: 'agent:konten',
    system,
    messages: [{ role: 'user', content: `Topik: ${req.topic}\nKanal: ${req.channel}\nKlaim yang boleh dikutip:\n${list}` }],
    maxOutputTokens: 700,
    temperature: 0.4,
    personalData: false,
    numbers: {},
    trail: { legalEntityIds: [req.entityId], actorId: SYSTEM_ACTOR, actorRole: 'SYSTEM', metricKeys: [] },
  });
  const costMicroIdr = result.costMicroIdr ?? 0n;
  if (!result.ok) return { ok: false, reason: result.reason, costMicroIdr };
  if (breaksContentRules(result.text)) return { ok: false, reason: 'WORDING', costMicroIdr };
  // What the model wrote itself, before the claims go in: claim sentences inserted verbatim may hold number words.
  if (hasNumberWord(result.text)) return { ok: false, reason: 'NUMBER_WORD', costMicroIdr };
  const filled = fillMarkers(result.text, req.claims);
  if (filled === null) return { ok: false, reason: 'MARKER', costMicroIdr };
  const body = `${filled} ${ctaLine(req.formOpen)}`;
  if (body.length > 2000) return { ok: false, reason: 'LENGTH', costMicroIdr };
  if (breaksContentRules(body) || !numbersFromClaims(body, req.claims)) return { ok: false, reason: 'NUMBER', costMicroIdr };
  return { ok: true, costMicroIdr, draft: { title: TITLE[req.topic] ?? 'Hydromart', body, visualBrief: withBriefRule(BRIEF[req.topic] ?? ''), author: 'AGENT_LLM', model: result.model } };
}
