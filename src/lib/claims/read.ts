// AI-15: the read API of the claims registry for the site renderer and AI-24 (same repo, so a module, not HTTP).
// It is the only code that obtains "the number" for a public page: APPROVED, valid on the day and, when asked,
// legal-cleared if the claim needs it. It never returns who created or approved a claim.
import type { PrismaClient } from '@/generated/prisma/client';

import { SOURCE_LABEL } from './labels';
import { LEGAL_REQUIRED, legalState, type LegalState } from './rules';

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
export type LiveQuery = { day: string; legal: 'CLEARED' | 'ANY'; ids?: string[]; figureKeys?: string[]; categories?: string[] };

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
      id: true, text: true, category: true, figureKey: true, validFrom: true, validTo: true, sourceKind: true, sourceRef: true,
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
      legal: legalState(c.legalItems.map((i) => ({ outcome: i.outcome, ...i.review })), q.day),
    }))
    .filter((c) => q.legal === 'ANY' || !LEGAL_REQUIRED(c) || c.legal === 'CLEARED');
}

/** The one valid claim holding a figure on a day, or null (the database allows at most one). Legal-cleared unless asked otherwise. */
export async function figureFor(db: Pick<PrismaClient, 'claim'>, key: string, day: string, legal: 'CLEARED' | 'ANY' = 'CLEARED'): Promise<LiveClaim | null> {
  return (await liveClaims(db, { day, legal, figureKeys: [key] }))[0] ?? null;
}
