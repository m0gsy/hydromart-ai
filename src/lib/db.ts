import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';

// One client per process. `next dev` re-evaluates modules on every edit, and a new client
// each time would use up Postgres's connections within an afternoon.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

// A database that never answers must not hold a connection attempt forever: pg waits
// without limit by default, so probes would queue behind the pool long after the health
// check gave up at 2 s.
export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 2000,
    }),
  });

// Kept on globalThis in production too: Next compiles src/instrumentation.ts apart from the
// routes, and one process must still share one pool.
globalForPrisma.prisma = prisma;

/**
 * Reaches the database and asks whether row level security holds for this connection. It does
 * not when the role is a superuser or BYPASSRLS, when the role owns answer_trail or is a member
 * of its owner (it could SET ROLE and switch the policy off), or when the table is missing or
 * its policy is not enabled and
 * FORCEd. No answer counts as not holding.
 */
export async function pingDatabase(
  db: Pick<PrismaClient, '$queryRaw'> = prisma,
): Promise<{ rowSecurityBypassed: boolean }> {
  const rows = await db.$queryRaw<{ bypass: boolean }[]>`
    SELECT (
      r.rolsuper OR r.rolbypassrls OR c.oid IS NULL
      OR NOT c.relrowsecurity OR NOT c.relforcerowsecurity
      OR pg_has_role(current_user, c.relowner, 'MEMBER')
    ) AS bypass
    FROM pg_roles r
    LEFT JOIN pg_class c
      ON c.relname = 'answer_trail' AND c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
    WHERE r.rolname = current_user`;
  return { rowSecurityBypassed: rows[0]?.bypass !== false };
}
