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
};
export type ClaimProblem = 'BAD_TEXT' | 'BAD_CATEGORY' | 'BAD_SOURCE' | 'FINANCE_SOURCE' | 'ASSUMPTION_LABEL' | 'BAD_DAYS';

/** The first thing wrong with a claim as typed, or null. */
export function claimProblem(c: ClaimInput): ClaimProblem | null {
  if (c.text.length < 4 || c.text.length > 280 || breaksContentRules(c.text)) return 'BAD_TEXT';
  if (!(CATEGORIES as readonly string[]).includes(c.category) || !(SOURCE_KINDS as readonly string[]).includes(c.sourceKind)) return 'BAD_CATEGORY';
  if (c.sourceRef.length < 1 || c.sourceRef.length > 200 || (c.sourceSha256 !== null && !SHA.test(c.sourceSha256))) return 'BAD_SOURCE';
  if (c.category === 'KEUANGAN' && c.sourceKind !== 'PROSPEKTUS' && c.sourceKind !== 'ASUMSI_HQ') return 'FINANCE_SOURCE';
  if (c.sourceKind === 'ASUMSI_HQ' && !c.text.startsWith(ASSUMPTION_LABEL)) return 'ASSUMPTION_LABEL';
  if (!isDay(c.validFrom) || (c.validTo !== null && (!isDay(c.validTo) || c.validTo < c.validFrom))) return 'BAD_DAYS';
  return null;
}

/**
 * What the approver saw, as a short hash the page posts back: approval is refused when the claim changed since
 * (an edit, a new submission, another decision).
 */
export const claimVersion = (c: ClaimInput & { status: string; submittedAt: Date | null; lastEditedBy: string | null }): string =>
  createHash('sha256')
    .update(JSON.stringify([c.text, c.category, c.sourceKind, c.sourceRef, c.sourceSha256, c.validFrom, c.validTo, c.status, c.submittedAt?.toISOString() ?? null, c.lastEditedBy]))
    .digest('hex')
    .slice(0, 16);

/** Writing or editing a draft: Marketing (the Konten boss) or whoever may manage the team. */
export const mayWriteClaim = (a: TeamAccess): boolean => a.manage || a.role === 'MARKETING';
/** Approving and withdrawing: aiTeamManage (Direksi, SUPER_ADMIN); approving never by the claim's own writer. */
export const mayDecideClaim = (a: TeamAccess): boolean => a.manage;

/** The automatic inbox check of a claim: its text holds no forbidden wording. */
export const claimTextClean = (text: string): boolean => !breaksContentRules(text);
