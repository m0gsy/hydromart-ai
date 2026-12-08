// AI-15: the read API of the claims registry for the site renderer and AI-24 (same repo, so a module, not HTTP).
// It is the only code that obtains "the number" for a public page: APPROVED, valid on the day and, when asked,
// legal-cleared if the claim needs it. It never returns who created or approved a claim.
import type { PrismaClient } from '@/generated/prisma/client';
import { addDays } from '@/lib/read/format';

import { SOURCE_LABEL } from './labels';
import { claimSiteCleared, expiryWindow, LEGAL_REQUIRED, legalState, type LegalState } from './rules';

export type LiveClaim = {
  id: string;
  text: string;
  category: string;
  figureKey: string | null;
  validFrom: string;
  validTo: string | null;
  sourceLabel: string;
  prospectusLabel: string | null;
  legal: LegalState;
};
export type LiveQuery = { day: string; /** SITE: CLEARED, or no review and the owner's current site risk acceptance (the public site's rule). */ legal: 'CLEARED' | 'ANY' | 'SITE'; ids?: string[]; figureKeys?: string[]; categories?: string[] };

export async function liveClaims(db: Pick<PrismaClient, 'claim'>, q: LiveQuery): Promise<LiveClaim[]> {
  const rows = await db.claim.findMany({
    where: {
      status: 'APPROVED',
      validFrom: { lte: q.day },
      OR: [{ validTo: null }, { validTo: { gte: q.day } }],
      ...(q.ids ? { id: { in: q.ids } } : {}),
      ...(q.figureKeys ? { figureKey: { in: q.figureKeys } } : {}),
      ...(q.categories ? { category: { in: q.categories as never[] } } : {}),
    },
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    select: {
      id: true, text: true, approvedAt: true,
      siteRisk: { where: { revokedAt: null }, select: { statementVersion: true, claimApprovedAt: true, revokedAt: true } }, category: true, figureKey: true, validFrom: true, validTo: true, sourceKind: true, sourceRef: true,
      prospectusVersion: { select: { label: true } },
      legalItems: { select: { outcome: true, review: { select: { reviewedOn: true, recordedAt: true, validUntil: true } } } },
    },
  });
  return rows
    .map((c) => ({
      id: c.id,
      text: c.text,
      category: c.category as string,
      figureKey: c.figureKey,
      validFrom: c.validFrom,
      validTo: c.validTo,
      sourceLabel: `${SOURCE_LABEL[c.sourceKind] ?? c.sourceKind}: ${c.sourceRef}`,
      prospectusLabel: c.prospectusVersion?.label ?? null,
      legal: legalOf(c, q.day),
      cleared: q.legal === 'SITE' ? claimSiteCleared(legalOf(c, q.day), c.siteRisk, c.approvedAt) : legalOf(c, q.day) === 'CLEARED',
    }))
    .filter((c) => q.legal === 'ANY' || !LEGAL_REQUIRED(c) || c.cleared)
    .map((c) => ({ id: c.id, text: c.text, category: c.category, figureKey: c.figureKey, validFrom: c.validFrom, validTo: c.validTo, sourceLabel: c.sourceLabel, prospectusLabel: c.prospectusLabel, legal: c.legal }));
}

/** The one valid claim holding a figure on a day, or null (the database allows at most one). Legal-cleared unless asked otherwise. */
export async function figureFor(db: Pick<PrismaClient, 'claim'>, key: string, day: string, legal: 'CLEARED' | 'ANY' = 'CLEARED'): Promise<LiveClaim | null> {
  return (await liveClaims(db, { day, legal, figureKeys: [key] }))[0] ?? null;
}

/** A claim's legal state on a day, from its review items (each with its review's dates). */
export const legalOf = (c: { legalItems: { outcome: string; review: { reviewedOn: string; recordedAt: Date; validUntil: string | null } }[] }, day: string): LegalState =>
  legalState(c.legalItems.map((i) => ({ outcome: i.outcome, reviewedOn: i.review.reviewedOn, recordedAt: i.review.recordedAt, validUntil: i.review.validUntil })), day);

export type Expiring = { id: string; text: string; validTo: string; left: number; /** Live posts (approved or published) that cite it. */ cited: number };

/** Approved claims whose end day is inside their window (14 days, 30 for figures and legal-required claims), soonest first. Computed on read. */
export async function expiringClaims(db: Pick<PrismaClient, 'claim'>, day: string): Promise<Expiring[]> {
  const rows = await db.claim.findMany({
    where: { status: 'APPROVED', validTo: { gte: day, lte: addDays(day, 30) } },
    orderBy: [{ validTo: 'asc' }, { id: 'asc' }],
    take: 500,
    select: { id: true, text: true, category: true, figureKey: true, validTo: true, content: { select: { content: { select: { status: true } } } } },
  });
  return rows.flatMap((c) => {
    const left = expiryWindow(c, day);
    if (left === null || c.validTo === null) return [];
    return [{ id: c.id, text: c.text, validTo: c.validTo, left, cited: c.content.filter((x) => x.content.status === 'APPROVED' || x.content.status === 'TAYANG').length }];
  });
}
