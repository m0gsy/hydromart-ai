// AI-30c: the ad rules in one place, used by the ad screens, the approval inbox and the service. Pure: no database.
// An ad follows the content rules (claims verbatim, every number from a cited claim, house wording) plus the ad wording below.
import { createHash } from 'node:crypto';

import { breaksContentRules, NO_AI_PEOPLE, numbersFromClaims, validOn, type CitedClaim } from '@/lib/content/rules';
import { formAllowed, metaLeadsConfig } from '@/lib/leads/meta-config';
import { leadFormEntityId } from '@/lib/leads/config';
import { waConfig } from '@/lib/wa/config';

/** Blank = off: the variants, the gate screen and the IKLAN inbox kind answer 404 / stay empty (the way META_LEADS_ENABLED works). */
export const adsOn = (): boolean => ['true', '1'].includes((process.env.ADS_ENABLED ?? '').trim().toLowerCase());

/** Meta's own visible limits. */
export const LIMITS = { headline: 40, primaryText: 500, description: 30, visualBrief: 300, claims: 3, perCampaign: 20 } as const;
export const FORMATS = ['GAMBAR', 'KARUSEL', 'VIDEO'] as const;
export const CTAS = ['DAFTAR', 'HUBUNGI_KAMI', 'KIRIM_PESAN_WHATSAPP', 'PELAJARI_SELENGKAPNYA'] as const;
export const DESTINATIONS = ['FORMULIR', 'WHATSAPP', 'FORMULIR_META'] as const;

// Scarcity and urgency are claims that need a source, and there is none. Assembled from parts, spaces stand for any run of
// whitespace, so a no-break space does not hide a phrase (the text is read in NFKC first).
const AD_PHRASES = ['tanpa modal', 'cepat kaya', 'dijamin laku', 'hanya hari ini', 'buruan', 'segera daftar', 'daftar sekarang juga', 'kesempatan terakhir', 'jangan sampai ketinggalan', ...['stok', 'slot', 'kuota', 'waktu', 'penawaran'].map((w) => `${w} terbatas`)];
const AD_WORDING = new RegExp(`\\b(?:${AD_PHRASES.map((p) => p.replace(/ /g, '\\s+')).join('|')}|tinggal(?:\\s+\\S+){0,3}\\s+slot)\\b`, 'i');

// An ad carries no link, domain or handle of its own: the destination is the one the person sets (the pack builds the URL).
const TLDS = ['com', 'id', 'co.id', 'net', 'link', 'app', 'xyz'];
const LINKISH = new RegExp(['https?:', 'www\\.', 'wa\\.me', `[a-z0-9-]+\\.(?:${TLDS.map((t) => t.replace('.', '\\.')).join('|')})\\b`, '(?:^|[^a-z0-9_])@[a-z0-9_.]{2,}'].join('|'), 'i');

/** The content rules (house wording, promises, testimonials), the ad wording and no link, domain or handle together. */
export const breaksAdRules = (text: string): boolean => {
  const t = text.normalize('NFKC');
  return breaksContentRules(text) || AD_WORDING.test(t) || LINKISH.test(t);
};

/** The brief ends with the fixed no-AI-people line. */
export const withBriefRule = (brief: string): string => {
  const b = brief.trim();
  return b.endsWith(NO_AI_PEOPLE) ? b : `${b} ${NO_AI_PEOPLE}`.trim();
};

export type AdCheckInput = {
  headline: string;
  primaryText: string;
  description: string;
  visualBrief: string;
  planStart: string;
  planEnd: string;
};
/** AK-7a: the codes of the automatic checks, which a revision request may name as the rule that failed. */
export const AD_RULE_CODES = ['claims', 'wording', 'numbers', 'limits', 'brief', 'destination'] as const;
export type AdChecks = { claims: boolean; wording: boolean; numbers: boolean; limits: boolean; brief: boolean; destination: boolean };

/** The brief without its fixed last line (which names the testimonials it bans), as the words to check. */
const briefWords = (brief: string): string => brief.replace(NO_AI_PEOPLE, '');

/**
 * The automatic checks of an ad, recomputed whenever they are needed (on submit, on approve, every time the inbox is read):
 * every cited claim approved and valid from the first to the last planned day, no forbidden wording, every number from a
 * cited claim, the limits 40/500/30, the brief ending in the no-AI-people line, and a destination that is usable now.
 * The legal opinion is NOT a check here: it is a hard stop at LIVE (the database).
 */
export function adChecks(v: AdCheckInput, cited: readonly CitedClaim[], destinationOk: boolean): AdChecks {
  const text = `${v.headline}\n${v.primaryText}\n${v.description}\n${briefWords(v.visualBrief)}`;
  return {
    claims: cited.length > 0 && cited.length <= LIMITS.claims && cited.every((c) => validOn(c, v.planStart) && validOn(c, v.planEnd)),
    wording: !breaksAdRules(text),
    numbers: numbersFromClaims(`${v.headline}\n${v.primaryText}\n${v.description}`, cited),
    limits: v.headline.length >= 1 && v.headline.length <= LIMITS.headline && v.primaryText.length >= 1 && v.primaryText.length <= LIMITS.primaryText && v.description.length <= LIMITS.description,
    brief: v.visualBrief.endsWith(NO_AI_PEOPLE),
    destination: destinationOk,
  };
}
export const adChecksPass = (c: AdChecks): boolean => Object.values(c).every(Boolean);

/** What the approver saw: the ad and the state of the claims it cites. Approval is refused when it changed since. */
export const adVersion = (v: AdCheckInput & { cta: string; destination: string; metaFormId: string | null; status: string; submittedAt: Date | null }, cited: readonly CitedClaim[]): string =>
  createHash('sha256')
    .update(JSON.stringify([v.headline, v.primaryText, v.description, v.visualBrief, v.planStart, v.planEnd, v.cta, v.destination, v.metaFormId, v.status, v.submittedAt?.toISOString() ?? null, cited.map((c) => [c.id, c.status, c.validFrom, c.validTo]).sort()]))
    .digest('hex')
    .slice(0, 16);

/**
 * Whether the place the ad points to works now: the lead form needs its legal entity set, WhatsApp number 3 needs to be ready,
 * a Meta form must be in META_LEADS_FORM_IDS with the confirmed (pinned) consent version.
 */
export function destinationUsable(destination: string, metaFormId: string | null, env: Record<string, string | undefined> = process.env): boolean {
  if (destination === 'FORMULIR') return leadFormEntityId(env) !== null;
  if (destination === 'WHATSAPP') return waConfig(env, 'SALES').ready;
  if (destination === 'FORMULIR_META') {
    const cfg = metaLeadsConfig(env);
    return cfg.ready && metaFormId !== null && formAllowed(cfg, metaFormId);
  }
  return false;
}

/**
 * The owner's "risiko diterima": the statement and its version, pinned here and in ad_variant_go_live (the migration). Changing the
 * words means a new version in both places; an acceptance of an older version then stops counting until it is recorded again.
 */
export const RISK_STATEMENT_VERSION = '2026-12-30';
export const RISK_STATEMENT = 'Saya, pemilik HYDROMART, menerima risiko hukum menayangkan iklan kemitraan tanpa pendapat tertulis pengacara, termasuk untuk klaim di dalam iklan yang belum ditinjau pengacara. Klaim keuntungan atau hasil usaha, dan klaim yang berupa asumsi HQ, tetap harus lolos tinjauan pengacara. Setiap iklan tetap memakai klaim yang disetujui dan persetujuan orang kedua.';
/** Risk accepted by the owner under the CURRENT statement version (a different version does not count). */
export const gateRiskOpen = (g: { riskAcceptedBy?: string | null; riskStatementVersion?: string | null }): boolean => !!g.riskAcceptedBy && g.riskStatementVersion === RISK_STATEMENT_VERSION;

/** The legal half of the gate is open on a day: the owner's risk accepted (current version), or an opinion recorded and its valid-until day (if any) not passed. */
export const gateLegalOpen = (g: { legalReviewId: string | null; riskAcceptedBy?: string | null; riskStatementVersion?: string | null }, validUntil: string | null, day: string): boolean =>
  gateRiskOpen(g) || (g.legalReviewId !== null && (validUntil === null || validUntil >= day));
export const gateMetaOpen = (g: { metaAccountRef: string | null }): boolean => g.metaAccountRef !== null;
