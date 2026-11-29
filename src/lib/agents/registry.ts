// AI-29: the team as the Tim AI screens show it: each agent with its status chip, cap and spend.
import type { PrismaClient } from '@/generated/prisma/client';
import { adsOn } from '@/lib/ads/rules';
import { envRoutes, parseRoute, vendorKey } from '@/lib/llm/config';

import { agentChip, fromMicro, type Chip, type Lock } from './rules';
import { monthSpendByAgent } from './spend';

/** Whether the agent's purpose has a route and its vendor's key, i.e. whether a call could be made. No key means "belum aktif", not an error. */
export async function keyReady(agentId: string, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  try {
    const route = await envRoutes(env)(`agent:${agentId}`);
    if (!route) return false;
    vendorKey(parseRoute(route).vendor, env);
    return true;
  } catch {
    return false;
  }
}

export type TeamRow = {
  id: string;
  name: string;
  bossRole: string;
  description: string;
  built: boolean;
  chip: Chip;
  lock: Lock;
  capIdr: number | null;
  spentIdr: number;
};

export type Team = { rows: TeamRow[]; teamCapIdr: number | null; teamSpentIdr: number };

/** The whole team now. A switch that cannot be read counts as engaged, as in the guard. */
export async function loadTeam(db: PrismaClient, now: Date = new Date(), env: Record<string, string | undefined> = process.env): Promise<Team> {
  const [agents, caps, locks, spend, team] = await Promise.all([
    db.agent.findMany({ orderBy: { sortOrder: 'asc' } }),
    db.agentSpendCap.findMany(),
    db.agentLock.findMany(),
    monthSpendByAgent(db, now),
    db.spendCap.findUnique({ where: { scope: 'agent-team' } }),
  ]);
  const engaged = new Set((await db.killSwitch.findMany({ where: { engaged: true } }).catch(() => null))?.map((k) => k.scope) ?? ['all']);
  const rows = await Promise.all(
    agents.map(async (a): Promise<TeamRow> => {
      const cap = caps.find((c) => c.agentId === a.id);
      const spent = spend.get(a.id) ?? 0n;
      const lock = locks.find((l) => l.agentId === a.id);
      return {
        id: a.id,
        name: a.name,
        bossRole: a.bossRole,
        description: a.description,
        built: a.build === 'BUILT',
        chip: agentChip({
          built: a.build === 'BUILT',
          switchedOff: engaged.has('all') || engaged.has(`agent:${a.id}`),
          lock: lock ? { lockedByRole: lock.lockedByRole } : null,
          bossRole: a.bossRole,
          capped: cap !== undefined && spent >= cap.monthlyCapMicroIdr,
          keyReady: await keyReady(a.id, env),
          featureOff: a.id === 'iklan' && !adsOn(),
        }),
        lock: lock ? { lockedByRole: lock.lockedByRole } : null,
        capIdr: cap ? fromMicro(cap.monthlyCapMicroIdr) : null,
        spentIdr: fromMicro(spent),
      };
    }),
  );
  return { rows, teamCapIdr: team ? fromMicro(team.monthlyCapMicroIdr) : null, teamSpentIdr: fromMicro([...spend.values()].reduce((x, y) => x + y, 0n)) };
}
