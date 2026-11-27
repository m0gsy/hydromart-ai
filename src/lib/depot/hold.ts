import type { PrismaClient } from '@/generated/prisma/client';

/**
 * AI-12a: a depot's quality hold as depot.quality_hold_changed last told us. The AI web only
 * keeps and reads it; it never starts or ends a hold.
 */

/**
 * Keeps the event's state unless the stored one is newer or the same instant: events may arrive
 * out of order, and a replay changes nothing. True when the row was written.
 */
export async function applyHoldChange(
  db: Pick<PrismaClient, '$queryRaw'>,
  e: { depotId: string; status: string; changedAt: string },
): Promise<boolean> {
  const rows = await db.$queryRaw<{ depot_id: string }[]>`
    INSERT INTO depot_hold_states (depot_id, status, changed_at, updated_at)
    VALUES (${e.depotId}::uuid, ${e.status}::"HoldStatus", ${e.changedAt}::timestamptz, now())
    ON CONFLICT (depot_id) DO UPDATE
      SET status = EXCLUDED.status, changed_at = EXCLUDED.changed_at, updated_at = now()
      WHERE EXCLUDED.changed_at > depot_hold_states.changed_at
    RETURNING depot_id`;
  return rows.length > 0;
}

export type HoldVerdict = 'HELD' | 'NOT_HELD' | 'UNKNOWN';

/** No event seen for the depot is UNKNOWN, never NOT_HELD: a check must not pass on silence. */
export async function isDepotOnHold(db: Pick<PrismaClient, 'depotHoldState'>, depotId: string): Promise<HoldVerdict> {
  const row = await db.depotHoldState.findUnique({ where: { depotId: depotId.toLowerCase() }, select: { status: true } });
  return row === null ? 'UNKNOWN' : row.status === 'ACTIVE' ? 'HELD' : 'NOT_HELD';
}
