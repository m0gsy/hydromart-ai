import type { PrismaClient } from '@/generated/prisma/client';

/**
 * 'marked': now ONBOARDING. 'already': it was. 'not_won': it is in another stage. 'depot_taken': that depot
 * already marks another calon mitra. 'unknown': no such calon mitra.
 */
export type OnboardResult = 'marked' | 'already' | 'not_won' | 'depot_taken' | 'unknown';

/**
 * depot.onboarded (contract section 4): the calon mitra whose depot HQ activated becomes ONBOARDING.
 * The event carries no legal entity, so this is the one SECURITY DEFINER function of the migration
 * (crm_mark_onboarded), which touches only a WON prospect and is idempotent.
 */
export async function markOnboarded(
  db: Pick<PrismaClient, '$queryRaw'>,
  e: { prospectId: string; depotId: string; depotCode: string; occurredAt: string },
): Promise<OnboardResult> {
  const rows = await db.$queryRaw<{ r: OnboardResult }[]>`SELECT crm_mark_onboarded(${e.prospectId}::uuid, ${e.depotId}::uuid, ${e.depotCode}, ${e.occurredAt}::timestamptz) AS r`;
  return rows[0]?.r ?? 'unknown';
}
