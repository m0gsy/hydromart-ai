// AI-30c D2: how the Iklan agent words one ad variant. Without a key (or when the model slips) a fixed template per
// objective puts the claim sentences in verbatim. With a key the model words headline, text and description around
// markers (<<A>>, <<B>>, <<C>>): it never writes a digit or a fact; the app puts each claim in verbatim and checks the
// numbers a second time. Nothing here reads CRM data: the request carries claim texts, an objective key, a destination
// key and the approved playbook only.
import type { PrismaClient } from '@/generated/prisma/client';
import { fillMarkers, hasNumberWord, SYSTEM_ACTOR, type DraftClaim, type LlmReason } from '@/lib/content/draft';
import { numbersFromClaims, type CitedClaim } from '@/lib/content/rules';
import { askLlm } from '@/lib/llm/call';

import { adChecks, adChecksPass, breaksAdRules, LIMITS, withBriefRule } from './rules';

export type AdWords = { headline: string; primaryText: string; description: string };
export type AdLlmReason = LlmReason | 'FORMAT';
export type AdLlmDraft = { ok: true; words: AdWords; model: string; costMicroIdr: bigint } | { ok: false; reason: AdLlmReason; costMicroIdr: bigint };

// Three fixed hooks per objective; no digit, and always "calon mitra".
const HOOKS: Record<string, readonly string[]> = {
  FORMULIR: ['Tertarik menjadi calon mitra Hydromart?', 'Kenali kemitraan depot air minum Hydromart, calon mitra.', 'Untuk calon mitra yang ingin tahu lebih dulu.'],
  LEAD_ADS: ['Calon mitra Hydromart, tinggalkan datamu di formulir.', 'Calon mitra ingin tahu kemitraan Hydromart? Isi formulir singkat.', 'Tim kemitraan Hydromart siap menjawab calon mitra.'],
  WHATSAPP: ['Calon mitra Hydromart, tanyakan langsung lewat WhatsApp.', 'Calon mitra punya pertanyaan tentang kemitraan Hydromart?', 'Calon mitra, ngobrol dengan tim kemitraan Hydromart.'],
};
// Headlines are never a claim (a claim does not fit 40 characters). Five, so five variants of one campaign differ.
export const HEADLINES = ['Jadi calon mitra Hydromart', 'Kemitraan depot Hydromart', 'Pelajari kemitraan Hydromart', 'Calon mitra, kenali Hydromart', 'Hydromart mencari calon mitra'] as const;
const CTA_LINE: Record<string, string> = {
  DAFTAR: 'Daftar sebagai calon mitra Hydromart.',
  HUBUNGI_KAMI: 'Calon mitra, hubungi tim kemitraan Hydromart.',
  KIRIM_PESAN_WHATSAPP: 'Calon mitra, kirim pesan WhatsApp ke tim kemitraan Hydromart.',
  PELAJARI_SELENGKAPNYA: 'Calon mitra, pelajari kemitraan Hydromart selengkapnya.',
};
export const AD_BRIEF = 'Foto asli suasana depot atau tim kemitraan Hydromart.';
const MARKERS = ['A', 'B', 'C'];
const CALON_MITRA = /calon mitra/i;

/** The hook of variant number `n` (0-based) of an objective. */
export const hookOf = (objective: string, n: number): string => (HOOKS[objective] ?? HOOKS.FORMULIR!)[n % 3]!;

/**
 * The fixed template: hook, the claim sentences verbatim, the call to action line, trimmed by whole sentences to 500:
 * the last claims go first (one stays), then the hook, then the call to action. `used` is how many claims made it in;
 * null when even one claim alone does not fit.
 */
export function templateWords(objective: string, cta: string, n: number, claims: readonly DraftClaim[]): (AdWords & { used: number }) | null {
  const hook = hookOf(objective, n);
  const line = CTA_LINE[cta] ?? '';
  const build = (k: number, withHook: boolean, withLine: boolean) => [withHook ? hook : '', ...claims.slice(0, k).map((c) => c.text), withLine ? line : ''].filter(Boolean).join(' ');
  const steps: [number, boolean, boolean][] = [];
  for (let k = claims.length; k >= 1; k--) steps.push([k, true, true]);
  steps.push([1, false, true], [1, false, false]);
  for (const [k, h, l] of steps) {
    const primaryText = build(k, h, l);
    // "calon mitra" must survive the trimming: a step without it is not an option.
    if (primaryText.length <= LIMITS.primaryText && CALON_MITRA.test(primaryText)) return { headline: HEADLINES[n % HEADLINES.length]!, primaryText, description: '', used: k };
  }
  return null;
}

export const SYSTEM = [
  'Kamu menulis satu iklan Meta untuk Hydromart, bisnis air minum isi ulang, yang mencari calon mitra pemilik depot.',
  'Aturan: pakai kata "calon mitra"; tanpa emoji; tanpa tanda pisah panjang.',
  'Jangan menulis angka apa pun, dalam bentuk apa pun (juga tidak dengan kata seperti "dua", "puluhan", "persen", "ribu"). Jangan menambah fakta di luar klaim yang diberikan.',
  'Jangan menjanjikan hasil atau keuntungan, jangan menulis testimoni, jangan menulis desakan waktu atau kuota ("hanya hari ini", "kuota terbatas", "tinggal sekian slot").',
  'Setiap klaim diberi penanda seperti <<A>>. Tulis setiap penanda tepat satu kali di TEKS di tempat klaim itu paling pas; aplikasi mengganti penanda dengan kalimat klaimnya.',
  `Jawab tepat tiga baris: "JUDUL: ..." (paling banyak ${LIMITS.headline} karakter), "TEKS: ..." (satu baris), "DESKRIPSI: ..." (paling banyak ${LIMITS.description} karakter). Tanpa penjelasan.`,
].join('\n');

/** The three labelled lines of the answer; null when one is missing or out of order. */
export function parseAnswer(text: string): { headline: string; body: string; description: string } | null {
  const lines = text.trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const [h, b, d] = lines;
  if (lines.length !== 3 || !h?.startsWith('JUDUL:') || !b?.startsWith('TEKS:') || !d?.startsWith('DESKRIPSI:')) return null;
  return { headline: h.slice(6).trim(), body: b.slice(5).trim(), description: d.slice(10).trim() };
}

export async function llmWords(
  db: PrismaClient,
  req: { objective: string; destination: string; cta: string; claims: readonly DraftClaim[]; playbook: string | null; entityId: string },
): Promise<AdLlmDraft> {
  const system = req.playbook ? `${SYSTEM}\n\nPlaybook yang berlaku (tidak boleh melonggarkan aturan di atas):\n${req.playbook}` : SYSTEM;
  const list = req.claims.map((c, i) => `<<${MARKERS[i]}>> ${c.text}`).join('\n');
  const result = await askLlm(db, {
    purpose: 'agent:iklan',
    system,
    messages: [{ role: 'user', content: `Tujuan kampanye: ${req.objective}\nTempat tujuan: ${req.destination}\nKlaim yang boleh dikutip:\n${list}` }],
    maxOutputTokens: 500,
    temperature: 0.5,
    personalData: false,
    numbers: {},
    trail: { legalEntityIds: [req.entityId], actorId: SYSTEM_ACTOR, actorRole: 'SYSTEM', metricKeys: [] },
  });
  const costMicroIdr = result.costMicroIdr ?? 0n;
  if (!result.ok) return { ok: false, reason: result.reason, costMicroIdr };
  const parsed = parseAnswer(result.text);
  if (!parsed) return { ok: false, reason: 'FORMAT', costMicroIdr };
  // What the model wrote itself, before the claims go in: claim sentences inserted verbatim may hold number words.
  if (breaksAdRules(result.text)) return { ok: false, reason: 'WORDING', costMicroIdr };
  if (hasNumberWord(result.text)) return { ok: false, reason: 'NUMBER_WORD', costMicroIdr };
  const primaryText = fillMarkers(parsed.body, req.claims);
  if (primaryText === null || parsed.headline.includes('<<') || parsed.description.includes('<<')) return { ok: false, reason: 'MARKER', costMicroIdr };
  const words = { headline: parsed.headline, primaryText, description: parsed.description };
  if (words.headline.length < 1 || words.headline.length > LIMITS.headline || primaryText.length > LIMITS.primaryText || words.description.length > LIMITS.description) return { ok: false, reason: 'LENGTH', costMicroIdr };
  if (breaksAdRules(`${words.headline}\n${primaryText}\n${words.description}`)) return { ok: false, reason: 'WORDING', costMicroIdr };
  if (!numbersFromClaims(`${words.headline}\n${primaryText}\n${words.description}`, req.claims)) return { ok: false, reason: 'NUMBER', costMicroIdr };
  return { ok: true, words, model: result.model, costMicroIdr };
}

/** The check the agent applies to every text it is about to store (template or model): the same ones the approver sees. */
export const storable = (w: AdWords, claims: readonly CitedClaim[], planStart: string, planEnd: string): boolean =>
  adChecksPass(adChecks({ ...w, visualBrief: withBriefRule(AD_BRIEF), planStart, planEnd }, claims, true));
