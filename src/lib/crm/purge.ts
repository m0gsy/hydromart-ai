import type { PrismaClient } from '@/generated/prisma/client';

/**
 * D8 retention (the database's own clock, no date to hand in): deletes LOST prospects whose lostAt
 * (updatedAt when none) is over 12 months ago, and prospects over 12
 * months old with no consented phone (won and onboarded ones stay), children with them. Returns
 * how many prospects went.
 *
 * It must see every legal entity, and no role may bypass row level security, so the work is one
 * SECURITY DEFINER function in the migration (crm_purge_expired). It walks the legal entities
 * that have prospects and, for each, declares only that entity to the policy before deleting
 * what has expired there. It can delete nothing else.
 */
export async function purgeExpired(db: PrismaClient): Promise<number> {
  const rows = await db.$queryRaw<{ n: number }[]>`SELECT crm_purge_expired() AS n`;
  return rows[0]?.n ?? 0;
}
