import type { Prisma, PrismaClient } from '@/generated/prisma/client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Runs `work` in one transaction that sees, and may write, only rows of these legal entities
 * (Plan Eksekusi section 4, decision 3). Row level security reads the list from the
 * transaction-local setting `app.legal_entity_ids` (prisma/migrations, AI-4); outside such a
 * transaction the setting is unset and an entity-scoped table shows nothing and takes nothing.
 *
 * The caller decides the list: the caller's own depot scope first, then the role and legal
 * entity matrix of hydromart-digital (HD-5), which only narrows it.
 */
export async function withLegalEntities<T>(
  db: PrismaClient,
  legalEntityIds: readonly string[],
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  /** For work that may outlast Prisma's 5 s default (rescoring a whole entity). */
  options?: { timeout?: number; maxWait?: number },
): Promise<T> {
  const ids = [...new Set(legalEntityIds.map((id) => id.toLowerCase()))];
  // A malformed id would fail the policy's uuid cast for every row; refuse it here, by name.
  const bad = ids.find((id) => !UUID.test(id));
  if (bad !== undefined) throw new Error(`not a legal entity id: ${JSON.stringify(bad)}`);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.legal_entity_ids', ${ids.join(',')}, true)`;
    return work(tx);
  }, options);
}
