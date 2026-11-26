// AI-13c: keeping the stored score of prospects in step with their inputs, the thresholds and the
// points table of their legal entity. Everything here takes the caller's transaction, so a score
// is never recomputed outside the transaction that changed what it is made of.
import type { Prisma } from '@/generated/prisma/client';

import { computeScore, readPoints, type Points, type ScoreInput, type Thresholds } from './score';

export const DEFAULT_THRESHOLDS: Thresholds = { hotMin: 70, warmMin: 40 };

/** The thresholds and points table of one legal entity: its settings row, or the defaults. */
export async function scoreSettings(tx: Prisma.TransactionClient, legalEntityId: string): Promise<{ thresholds: Thresholds; points: Points }> {
  const row = await tx.leadScoreSettings.findUnique({ where: { legalEntityId } });
  return {
    thresholds: row ? { hotMin: row.hotMin, warmMin: row.warmMin } : DEFAULT_THRESHOLDS,
    points: readPoints(row?.points),
  };
}

/** The columns of a prospect row that hold its score. */
export function scoreColumns(input: ScoreInput, settings: { thresholds: Thresholds; points: Points }, at: Date) {
  const s = computeScore(input, settings.thresholds, settings.points);
  return { scoreValue: s.value, scoreLabel: s.label, scoreFactors: s.factors as unknown as Prisma.InputJsonValue, scoredAt: at };
}

/** jsonb does not keep key order, so factors are compared by what they say. */
const sameFactors = (stored: unknown, next: { key: string; input: string; points: number }[]) =>
  Array.isArray(stored) && stored.length === next.length && next.every((f, i) => stored[i]?.key === f.key && stored[i]?.input === f.input && stored[i]?.points === f.points);

/** Rescores every prospect of the entity whose score would change. Returns how many were rewritten. */
export async function rescoreEntity(tx: Prisma.TransactionClient, legalEntityId: string, at: Date): Promise<number> {
  const settings = await scoreSettings(tx, legalEntityId);
  const rows = await tx.prospect.findMany({
    where: { legalEntityId },
    select: { id: true, capitalRange: true, locationOwnership: true, seriousness: true, startPlan: true, responsiveness: true, scoreValue: true, scoreLabel: true, scoreFactors: true },
  });
  let changed = 0;
  for (const r of rows) {
    const next = computeScore(r, settings.thresholds, settings.points);
    if (r.scoreValue === next.value && r.scoreLabel === next.label && sameFactors(r.scoreFactors, next.factors)) continue;
    await tx.prospect.update({ where: { id: r.id }, data: scoreColumns(r, settings, at) });
    changed += 1;
  }
  return changed;
}

/** Rescores one prospect. */
export async function rescoreProspect(tx: Prisma.TransactionClient, id: string, at: Date): Promise<void> {
  const p = await tx.prospect.findUnique({ where: { id } });
  if (!p) return;
  await tx.prospect.update({ where: { id }, data: scoreColumns(p, await scoreSettings(tx, p.legalEntityId), at) });
}
