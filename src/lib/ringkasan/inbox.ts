// AK-4a: what the Ringkasan and Depot pages read from this app's own database: the AI inbox of the signed-in
// person (the loader the Inbox page uses) and the open Keuangan flags. A database or access answer that fails
// is 'failed', which a block writes as its own state; it never becomes an empty list that reads as "nothing waits".
import { mayViewFlags } from '@/lib/agents/finance/view';
import { teamAccess } from '@/lib/agents/access';
import { loadInbox, type InboxItem } from '@/lib/approvals/inbox';
import type { Session } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import type { Run } from '@/lib/read/load';
import { readHolds } from './reads';

export type FlagRow = { id: string; rule: string; period: string; severity: string; createdAt: Date; depotId: string | null };
export type InboxRead = {
  /** Open items for this person; [] for a person with no Tim AI access (nothing is theirs to decide). */
  ai: InboxItem[] | 'failed';
  /** Open Keuangan flags; 'none' when this role does not see them. */
  flags: FlagRow[] | 'failed' | 'none';
  /** How many Keuangan flags are open (a count query: the list above stops at 50). */
  flagCount: number | 'failed' | 'none';
};

/** The person's Tim AI access (asked of HYDROMART once per page); also what lets them write chart notes. */
export const readTeam = (run: Run, session: Pick<Session, 'token'>) => run.memo('team', () => teamAccess(session.token));

export const readCrm = (run: Run, session: Pick<Session, 'token'>) => run.memo('crm', () => crmAccess(session.token));

export function readInbox(run: Run, session: Pick<Session, 'token' | 'role'>): Promise<InboxRead> {
  return run.memo('inbox', async () => {
    const [ai, flags, flagCount] = await Promise.all([
      (async (): Promise<InboxRead['ai']> => {
        try {
          const access = await readTeam(run, session);
          if (access.kind === 'none') return [];
          if (access.kind !== 'ok') return 'failed';
          const crm = await readCrm(run, session);
          const entityIds = crm.kind === 'full' || crm.kind === 'aggregate' ? crm.legalEntities.map((e) => e.id) : [];
          const q02 = await readHolds(run);
          return await loadInbox(prisma, access, new Date(run.now), entityIds, { holds: q02.holds, remembered: q02.view.remembered });
        } catch {
          return 'failed';
        }
      })(),
      (async (): Promise<InboxRead['flags']> => {
        if (!mayViewFlags(session.role)) return 'none';
        try {
          return await prisma.financeFlag.findMany({
            where: { status: 'OPEN' },
            select: { id: true, rule: true, period: true, severity: true, createdAt: true, depotId: true },
            orderBy: { createdAt: 'desc' },
            take: 50,
          });
        } catch {
          return 'failed';
        }
      })(),
      (async (): Promise<InboxRead['flagCount']> => {
        if (!mayViewFlags(session.role)) return 'none';
        try {
          return await prisma.financeFlag.count({ where: { status: 'OPEN' } });
        } catch {
          return 'failed';
        }
      })(),
    ]);
    return { ai, flags, flagCount };
  });
}
