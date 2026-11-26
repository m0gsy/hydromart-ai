// AI-13b: the Hot/Warm thresholds of a legal entity and the weekly lead-source costs.
import { Prisma, type ProspectSource } from '@/generated/prisma/client';
import { addDays } from '@/lib/read/format';

import { mondayOf } from './queries';
import { type Ctx, type Fail, type Ok } from './service';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import { rescoreEntity, SCORE_TX, scoreSettings } from './scoring';
import { parsePoints, type Points } from './score';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: Fail['error']): Fail => ({ ok: false, error });

/** The thresholds and the points table of one entity: its row, or the defaults (70 and 40, DEFAULT_POINTS). */
export async function getScoreSettings(ctx: Pick<Ctx, 'db' | 'legalEntityIds'>, entityId: string) {
  return withLegalEntities(ctx.db, ctx.legalEntityIds, (tx) => scoreSettings(tx, entityId));
}

const entityOf = (ctx: Ctx, id: string) => ctx.legalEntityIds.find((e) => e.toLowerCase() === id.toLowerCase());

/** An amount of rupiah, whole, 0 to 2 billion. */
export async function setSourceCost(ctx: Ctx, input: { legalEntityId: string; weekStart: string; source: ProspectSource; amountIdr: number }): Promise<Ok | Fail> {
  const entity = entityOf(ctx, input.legalEntityId);
  if (!entity) return fail('ENTITY_NOT_ALLOWED');
  if (!UUID.test(ctx.actor) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.weekStart) || addDays(input.weekStart, 0) !== input.weekStart) return fail('INVALID');
  // The week is written by its Monday; any day of it is taken to its Monday.
  const weekStart = mondayOf(input.weekStart);
  if (!Number.isInteger(input.amountIdr) || input.amountIdr < 0 || input.amountIdr > 2_000_000_000) return fail('INVALID');
  await withLegalEntities(ctx.db, ctx.legalEntityIds, (tx) =>
    tx.leadSourceCost.upsert({
      where: { legalEntityId_weekStart_source: { legalEntityId: entity, weekStart, source: input.source } },
      create: { legalEntityId: entity, weekStart, source: input.source, amountIdr: input.amountIdr, enteredBy: ctx.actor },
      update: { amountIdr: input.amountIdr, enteredBy: ctx.actor, enteredAt: ctx.now ?? new Date() },
    }),
  );
  return { ok: true };
}

/** One log line, no names: who rescored how many prospects of which entity, and why. */
const logRescore = (why: string, entity: string, n: number, by: string) =>
  console.warn('crm: rescored', JSON.stringify({ why, legalEntityId: entity, prospects: n, byAccountId: by }));

/**
 * Hot at `hotMin` and above, Warm at `warmMin` and above, else Cold; 0 <= warmMin < hotMin <= 100.
 * Every prospect of the entity is rescored in the same transaction (no history row per prospect).
 */
export async function setThresholds(ctx: Ctx, input: { legalEntityId: string; hotMin: number; warmMin: number }): Promise<Ok | Fail> {
  const entity = entityOf(ctx, input.legalEntityId);
  if (!entity) return fail('ENTITY_NOT_ALLOWED');
  const { hotMin, warmMin } = input;
  if (!UUID.test(ctx.actor) || !Number.isInteger(hotMin) || !Number.isInteger(warmMin) || warmMin < 0 || warmMin >= hotMin || hotMin > 100) return fail('INVALID');
  const at = ctx.now ?? new Date();
  const n = await withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx) => {
    await tx.leadScoreSettings.upsert({
      where: { legalEntityId: entity },
      create: { legalEntityId: entity, hotMin, warmMin, updatedBy: ctx.actor },
      update: { hotMin, warmMin, updatedBy: ctx.actor, updatedAt: at },
    });
    return rescoreEntity(tx, entity, at);
  }, SCORE_TX);
  logRescore('thresholds', entity, n, ctx.actor);
  return { ok: true };
}

/**
 * Saves the points of every factor option for one entity (null: back to the defaults), after
 * checking the table is whole and every point an integer 0 to 20, and rescores the entity's
 * prospects in the same transaction.
 */
export async function setPoints(ctx: Ctx, input: { legalEntityId: string; points: Points | null }): Promise<Ok | Fail> {
  const entity = entityOf(ctx, input.legalEntityId);
  if (!entity) return fail('ENTITY_NOT_ALLOWED');
  if (!UUID.test(ctx.actor)) return fail('INVALID');
  if (input.points !== null && !parsePoints(input.points)) return fail('POINTS_INVALID');
  const at = ctx.now ?? new Date();
  const stored = input.points === null ? Prisma.DbNull : (input.points as unknown as Prisma.InputJsonValue);
  const n = await withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx) => {
    await tx.leadScoreSettings.upsert({
      where: { legalEntityId: entity },
      create: { legalEntityId: entity, points: stored, updatedBy: ctx.actor },
      update: { points: stored, updatedBy: ctx.actor, updatedAt: at },
    });
    return rescoreEntity(tx, entity, at);
  }, SCORE_TX);
  logRescore(input.points === null ? 'points reset' : 'points', entity, n, ctx.actor);
  return { ok: true };
}
