// AI-13b: the Hot/Warm thresholds of a legal entity and the weekly lead-source costs.
import type { ProspectSource } from '@/generated/prisma/client';
import { addDays } from '@/lib/read/format';

import { mondayOf } from './queries';
import { type Ctx, type Fail, type Ok } from './service';
import { withLegalEntities } from '@/lib/legal-entity-scope';

export const DEFAULT_THRESHOLDS = { hotMin: 70, warmMin: 40 } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: Fail['error']): Fail => ({ ok: false, error });

/** The thresholds of one entity, the defaults (70 and 40) when none were set. */
export async function getThresholds(ctx: Pick<Ctx, 'db' | 'legalEntityIds'>, entityId: string) {
  const row = await withLegalEntities(ctx.db, ctx.legalEntityIds, (tx) => tx.leadScoreSettings.findUnique({ where: { legalEntityId: entityId } }));
  return { hotMin: row?.hotMin ?? DEFAULT_THRESHOLDS.hotMin, warmMin: row?.warmMin ?? DEFAULT_THRESHOLDS.warmMin };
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

/** Hot at `hotMin` and above, Warm at `warmMin` and above, else Cold; 0 <= warmMin < hotMin <= 100. */
export async function setThresholds(ctx: Ctx, input: { legalEntityId: string; hotMin: number; warmMin: number }): Promise<Ok | Fail> {
  const entity = entityOf(ctx, input.legalEntityId);
  if (!entity) return fail('ENTITY_NOT_ALLOWED');
  const { hotMin, warmMin } = input;
  if (!UUID.test(ctx.actor) || !Number.isInteger(hotMin) || !Number.isInteger(warmMin) || warmMin < 0 || warmMin >= hotMin || hotMin > 100) return fail('INVALID');
  await withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx) => {
    await tx.leadScoreSettings.upsert({
      where: { legalEntityId: entity },
      create: { legalEntityId: entity, hotMin, warmMin, updatedBy: ctx.actor },
      update: { hotMin, warmMin, updatedBy: ctx.actor, updatedAt: ctx.now ?? new Date() },
    });
  });
  return { ok: true };
}
