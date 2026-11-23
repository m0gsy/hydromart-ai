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

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

/**
 * Reaches the database and asks whether this connection's role gets around row level security
 * (a superuser or BYPASSRLS). No answer about the role counts as getting around it.
 */
export async function pingDatabase(): Promise<{ rowSecurityBypassed: boolean }> {
  const rows = await prisma.$queryRaw<{ bypass: boolean }[]>`
    SELECT (rolsuper OR rolbypassrls) AS bypass FROM pg_roles WHERE rolname = current_user`;
  return { rowSecurityBypassed: rows[0]?.bypass !== false };
}
