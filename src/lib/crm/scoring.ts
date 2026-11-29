// AI-13c: keeping the stored score of prospects in step with their inputs, the thresholds and the
// points table of their legal entity. Everything here takes the caller's transaction, so a score
// is never recomputed outside the transaction that changed what it is made of.
import { Prisma } from '@/generated/prisma/client';

import { computeScore, readPoints, type Points, type ScoreInput, type Thresholds } from './score';

export const DEFAULT_THRESHOLDS: Thresholds = { hotMin: 70, warmMin: 40 };

/** The thresholds and points table of one legal entity: its settings row, or the defaults. */
export async function scoreSettings(
  tx: Prisma.TransactionClient,
  legalEntityId: string,
  /** A creator takes the row FOR SHARE: a save of the settings in flight finishes first, so the new prospect is scored from what it saved. */
  share = false,
): Promise<{ thresholds: Thresholds; points: Points }> {
  if (share) await tx.$queryRaw`SELECT 1 FROM lead_score_settings WHERE legal_entity_id = ${legalEntityId}::uuid FOR SHARE`;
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

/** How many rows one UPDATE ... FROM (VALUES ...) carries. */
export const RESCORE_BATCH = 500;

/**
 * Rescores every prospect of the entity whose score would change. Returns how many were rewritten.
 *
 * The entity's prospects are locked FOR UPDATE first, in id order, so a setAssessment (or any
 * writer of a prospect row) running at the same moment waits for this transaction and then
 * rescores from the new settings, instead of being overwritten by a score computed from rows read
 * before its write. The writes go in batches of RESCORE_BATCH, one UPDATE ... FROM (VALUES ...)
 * each. Callers run this in a transaction with a longer timeout (SCORE_TX).
 */
export async function rescoreEntity(tx: Prisma.TransactionClient, legalEntityId: string, at: Date): Promise<number> {
  await tx.$queryRaw`SELECT id FROM prospects WHERE legal_entity_id = ${legalEntityId}::uuid ORDER BY id FOR UPDATE`;
  const settings = await scoreSettings(tx, legalEntityId);
  const rows = await tx.prospect.findMany({
    where: { legalEntityId },
    orderBy: { id: 'asc' },
    select: { id: true, capitalRange: true, locationOwnership: true, seriousness: true, startPlan: true, responsiveness: true, scoreValue: true, scoreLabel: true, scoreFactors: true },
  });
  const bands = new Map((await tx.leadAttribution.findMany({ where: { legalEntityId }, select: { prospectId: true, sourceBand: true } })).map((a) => [a.prospectId, a.sourceBand]));
  const changed: { id: string; value: number; label: string; factors: string }[] = [];
  for (const r of rows) {
    const next = computeScore({ ...r, sourceBand: bands.get(r.id) }, settings.thresholds, settings.points);
    if (r.scoreValue === next.value && r.scoreLabel === next.label && sameFactors(r.scoreFactors, next.factors)) continue;
    changed.push({ id: r.id, value: next.value, label: next.label, factors: JSON.stringify(next.factors) });
  }
  for (let i = 0; i < changed.length; i += RESCORE_BATCH) {
    const values = changed.slice(i, i + RESCORE_BATCH).map((c) => Prisma.sql`(${c.id}::uuid, ${c.value}::int, ${c.label}::"ScoreLabel", ${c.factors}::jsonb)`);
    await tx.$executeRaw`UPDATE prospects p SET score_value = v.value, score_label = v.label, score_factors = v.factors, scored_at = ${at}::timestamptz, updated_at = now()
      FROM (VALUES ${Prisma.join(values)}) AS v(id, value, label, factors) WHERE p.id = v.id`;
  }
  return changed.length;
}

/** The transaction options for work that rescores a whole entity. */
export const SCORE_TX = { timeout: 30_000, maxWait: 10_000 } as const;
/** Rescores one prospect. */
export async function rescoreProspect(tx: Prisma.TransactionClient, id: string, at: Date): Promise<void> {
  const p = await tx.prospect.findUnique({ where: { id }, include: { attributions: { select: { sourceBand: true } } } });
  if (!p) return;
  await tx.prospect.update({ where: { id }, data: scoreColumns({ ...p, sourceBand: p.attributions[0]?.sourceBand }, await scoreSettings(tx, p.legalEntityId), at) });
}
