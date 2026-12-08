// AI-30: what a claim may say and who may handle it. Pure, so every rule is tested without a database;
// the database holds the same shapes as CHECK constraints (migration 20261128150000).
import { createHash } from 'node:crypto';

import type { TeamAccess } from '@/lib/agents/rules';
import { breaksContentRules } from '@/lib/content/rules';

export const CATEGORIES = ['PRODUK', 'HARGA', 'KEMITRAAN', 'DUKUNGAN', 'KEUANGAN', 'LAINNYA'] as const;
export const SOURCE_KINDS = ['PROSPEKTUS', 'DOKUMEN', 'PENGUKURAN', 'ASUMSI_HQ'] as const;
export type Category = (typeof CATEGORIES)[number];
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const ASSUMPTION_LABEL = 'Asumsi HQ: ';
const DAY = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const SHA = /^[0-9a-f]{64}$/;

/** A real calendar day in the form YYYY-MM-DD. */
export const isDay = (s: string): boolean => DAY.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export type ClaimInput = {
  text: string;
  category: string;
  sourceKind: string;
  sourceRef: string;
  sourceSha256: string | null;
  validFrom: string;
  validTo: string | null;
  /** AI-15: an official figure (its key), the registered prospectus version it follows, the claim it replaces. */
  figureKey?: string | null;
  prospectusVersionId?: string | null;
  replacesId?: string | null;
};
export type ClaimProblem = 'BAD_TEXT' | 'BAD_CATEGORY' | 'BAD_SOURCE' | 'FINANCE_SOURCE' | 'ASSUMPTION_LABEL' | 'BAD_DAYS' | 'BAD_FIGURE' | 'BAD_COMPANY_TEXT' | 'NO_VERSION';

const FIGURE_KEY = /^[a-z][a-z0-9_.]{2,60}$/;
const FIGURE_CATEGORIES = ['KEUANGAN', 'KEMITRAAN', 'HARGA'];

/** Facts about the company that come from an official document (the STPW number, the registered address): not figures, never legal-required. */
export const COMPANY_FACT_KEYS = ['perusahaan.stpw', 'perusahaan.alamat'] as const;
const isCompanyKey = (key: string | null | undefined): boolean => (COMPANY_FACT_KEYS as readonly string[]).includes(key ?? '');
/** A company fact is identified by its shape: a company key AND category LAINNYA (the database CHECK then forces DOKUMEN and no version). An older KEUANGAN/KEMITRAAN/HARGA row with such a key is an ordinary figure. */
export const isCompanyFact = (c: { category: string; figureKey?: string | null }): boolean => isCompanyKey(c.figureKey) && c.category === 'LAINNYA';

/**
 * The only characters a company fact may hold: ASCII letters, digits, space and . , ( ) / -. So no percent or currency sign,
 * no invisible character and no look-alike letter from another script. The database CHECK claims_figure_shape holds the same pattern.
 */
export const COMPANY_TEXT_CHARS = '^[A-Za-z0-9 .,()/-]+$';
/**
 * Money and return words a company fact never carries, in any case, also when a digit or a sign touches them ("Rp5.000", "50jt");
 * a longer word that only contains one ("Rpa", "omsetan") passes. The words of a phrase may be joined by anything but a letter
 * ("bagi-hasil"). The database CHECK claims_figure_shape holds the same list.
 */
export const COMPANY_BANNED_TERMS = ['rp', 'rupiah', 'idr', 'usd', 'ribu', 'rb', 'juta', 'jt', 'miliar', 'triliun', 'jutaan', 'ribuan', 'untung', 'keuntungan', 'laba', 'rugi', 'profit', 'cuan', 'margin', 'return', 'income', 'gaji', 'pemasukan', 'royalti', 'fee', 'cashback', 'omzet', 'omset', 'modal', 'penghasilan', 'pendapatan', 'dividen', 'bep', 'roi', 'persen', 'bonus', 'komisi', 'cicilan', 'bagi hasil', 'balik modal'] as const;
export const COMPANY_BANNED_SQL = `(^|[^A-Za-z])(${COMPANY_BANNED_TERMS.map((t) => t.replace(' ', '[^A-Za-z]*')).join('|')})($|[^A-Za-z])`;
const COMPANY_BANNED = new RegExp(COMPANY_BANNED_SQL, 'i');
/**
 * The text of a company fact: only COMPANY_TEXT_CHARS, no money or return word, no amount written with a separator ("50.000", "5 000");
 * the STPW text starts with "STPW ", the address holds no run of six digits or more (a postal code has five).
 */
const companyTextOk = (key: string, text: string): boolean =>
  new RegExp(COMPANY_TEXT_CHARS).test(text) && !COMPANY_BANNED.test(text) && !/[0-9]([.,][0-9]| [0-9]{3})/.test(text) && (key === 'perusahaan.stpw' ? text.startsWith('STPW ') : !/[0-9]{6}/.test(text));

/** The first thing wrong with a claim as typed, or null. */
export function claimProblem(c: ClaimInput): ClaimProblem | null {
  if (c.text.length < 4 || c.text.length > 280 || breaksContentRules(c.text)) return 'BAD_TEXT';
  if (!(CATEGORIES as readonly string[]).includes(c.category) || !(SOURCE_KINDS as readonly string[]).includes(c.sourceKind)) return 'BAD_CATEGORY';
  if (c.sourceRef.length < 1 || c.sourceRef.length > 200 || (c.sourceSha256 !== null && !SHA.test(c.sourceSha256))) return 'BAD_SOURCE';
  if (c.category === 'KEUANGAN' && c.sourceKind !== 'PROSPEKTUS' && c.sourceKind !== 'ASUMSI_HQ') return 'FINANCE_SOURCE';
  if (c.sourceKind === 'ASUMSI_HQ' && !c.text.startsWith(ASSUMPTION_LABEL)) return 'ASSUMPTION_LABEL';
  if (!isDay(c.validFrom) || (c.validTo !== null && (!isDay(c.validTo) || c.validTo < c.validFrom))) return 'BAD_DAYS';
  if (c.prospectusVersionId && c.sourceKind !== 'PROSPEKTUS') return 'BAD_SOURCE';
  if (isCompanyKey(c.figureKey)) {
    if (c.category !== 'LAINNYA' || c.sourceKind !== 'DOKUMEN' || c.prospectusVersionId) return 'BAD_FIGURE';
    return companyTextOk(c.figureKey as string, c.text) ? null : 'BAD_COMPANY_TEXT';
  }
  if (c.figureKey != null && (!FIGURE_KEY.test(c.figureKey) || !FIGURE_CATEGORIES.includes(c.category) || (c.sourceKind !== 'PROSPEKTUS' && c.sourceKind !== 'ASUMSI_HQ'))) return 'BAD_FIGURE';
  // A new official money claim (and any figure from a prospectus) names its registered version.
  if (!c.prospectusVersionId && ((c.category === 'KEUANGAN' && c.sourceKind === 'PROSPEKTUS') || (c.figureKey != null && c.sourceKind === 'PROSPEKTUS'))) return 'NO_VERSION';
  return null;
}

/**
 * What the approver saw, as a short hash the page posts back: approval is refused when the claim changed since
 * (an edit, a new submission, another decision).
 */
export const claimVersion = (c: ClaimInput & { status: string; submittedAt: Date | null; lastEditedBy: string | null }): string =>
  createHash('sha256')
    .update(JSON.stringify([c.text, c.category, c.sourceKind, c.sourceRef, c.sourceSha256, c.validFrom, c.validTo, c.figureKey ?? null, c.prospectusVersionId ?? null, c.replacesId ?? null, c.status, c.submittedAt?.toISOString() ?? null, c.lastEditedBy]))
    .digest('hex')
    .slice(0, 16);

/** Writing or editing a draft: Marketing (the Konten boss) or whoever may manage the team. */
export const mayWriteClaim = (a: TeamAccess): boolean => a.manage || a.role === 'MARKETING';
/** Approving and withdrawing: aiTeamManage (Direksi, SUPER_ADMIN); approving never by the claim's own writer. */
export const mayDecideClaim = (a: TeamAccess): boolean => a.manage;

/** The automatic inbox check of a claim: its text holds no forbidden wording. */
export const claimTextClean = (text: string): boolean => !breaksContentRules(text);

/** Claims that need a legal clearance before a public page may carry them: finance and partnership, and any official figure (a company fact is not one). */
export const LEGAL_REQUIRED = (c: { category: string; figureKey?: string | null }): boolean =>
  c.category === 'KEUANGAN' || c.category === 'KEMITRAAN' || (c.figureKey != null && !isCompanyFact(c));

export type LegalState = 'NONE' | 'CLEARED' | 'CHANGES' | 'NOT_CLEARED' | 'EXPIRED';
export type LegalItem = { outcome: string; reviewedOn: string; recordedAt: Date; validUntil: string | null };

/** The twin of the SQL function claim_legal_state: the newest item decides; CLEARED expires after its valid-until day. */
export function legalState(items: readonly LegalItem[], day: string): LegalState {
  const latest = [...items].sort((a, b) => b.reviewedOn.localeCompare(a.reviewedOn) || b.recordedAt.getTime() - a.recordedAt.getTime())[0];
  if (!latest) return 'NONE';
  if (latest.outcome === 'CLEARED') return latest.validUntil !== null && latest.validUntil < day ? 'EXPIRED' : 'CLEARED';
  return latest.outcome === 'CLEARED_WITH_CHANGES' ? 'CHANGES' : 'NOT_CLEARED';
}

/**
 * The owner's "risiko diterima" for the public site, per claim (migration 20261223100000): the statement and its version, pinned here and in
 * claim_site_cleared() / the guard trigger. A new wording means a new version in both places; older acceptances then stop counting.
 */
export const SITE_RISK_VERSION = '2026-12-08';
export const SITE_RISK_STATEMENT =
  'Saya, pemilik, menerima risiko menayangkan klaim ini di situs publik tanpa opini pengacara. Klaim ini hanya harga atau ketentuan paket kemitraan, bukan janji hasil usaha. Saya bisa mencabutnya kapan saja.';
export type SiteRisk = { statementVersion: string; claimApprovedAt: Date; revokedAt: Date | null };

/** An acceptance counts now: not revoked, the current statement, recorded against the claim's present approval. */
export const siteRiskCurrent = (r: SiteRisk, approvedAt: Date | null): boolean =>
  r.revokedAt === null && r.statementVersion === SITE_RISK_VERSION && approvedAt !== null && r.claimApprovedAt.getTime() === approvedAt.getTime();

/** The twin of the SQL function claim_site_cleared: cleared by a lawyer, or no review at all and a current owner acceptance. */
export const claimSiteCleared = (state: LegalState, risks: readonly SiteRisk[], approvedAt: Date | null): boolean =>
  state === 'CLEARED' || (state === 'NONE' && risks.some((r) => siteRiskCurrent(r, approvedAt)));

/** What the owner may accept: a legal-required KEMITRAAN or HARGA claim that is not an HQ assumption (KEUANGAN never). */
export const siteRiskEligible = (c: { category: string; sourceKind: string; figureKey?: string | null }): boolean =>
  LEGAL_REQUIRED(c) && (c.category === 'KEMITRAAN' || c.category === 'HARGA') && c.sourceKind !== 'ASUMSI_HQ';

/** Days left (0 to the window) when the end day falls inside the window, else null: 14 days, 30 for a figure or a legal-required claim. */
export function expiryWindow(c: { category: string; figureKey?: string | null; validTo: string | null }, day: string): number | null {
  if (c.validTo === null) return null;
  const left = Math.round((Date.parse(`${c.validTo}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  return left >= 0 && left <= (LEGAL_REQUIRED(c) ? 30 : 14) ? left : null;
}
