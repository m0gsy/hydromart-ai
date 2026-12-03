// AK-4d: the team as the three Tim AI screens read it: the registry rows (loadTeam) with each agent's latest work that
// is not a control entry, who switched it off and since when, and its 7-day spend. One load per page.
import { cache } from 'react';

import type { PrismaClient } from '@/generated/prisma/client';
import { prisma } from '@/lib/db';

import { approvalOf, type AgentApproval, type Decision } from './angka';
import { loadDecisions, yesterdayNormal, type Yesterday } from './angka-load';
import { loadTeam, type Team, type TeamRow } from './registry';
import { fromMicro } from './rules';
import { weekSpendByAgent } from './spend';
import { checkReasons, CONTROL_KINDS, statusOf, type CheckReason, type StatusId } from './tim';

export type LastWork = { kind: string; summary: string; outcome: string; at: Date; sensitive: boolean };
export type TimRow = TeamRow & {
  status: StatusId;
  lastWork: LastWork | null;
  reasons: CheckReason[];
  needsCheck: boolean;
  /** When a person last switched it off (the kill switch's own time), and when the boss's lock was set. */
  offSince: Date | null;
  lockedAt: Date | null;
  /** The lock table could not be read: the switch is disabled (fail closed). */
  lockUnreadable: boolean;
  /** The last-work read failed: the page says "tidak terbaca", never "Belum ada kerja tercatat". */
  lastUnreadable: boolean;
  weekSpentIdr: number;
  /** Approval of the last 30 days (AK-9a); null when the decisions could not be read. */
  approval: AgentApproval | null;
};
/** `decisions` is null when they could not be read; `yesterday` null without a snapshot, undefined when it could not be read. */
export type Tim = Omit<Team, 'rows'> & { rows: TimRow[]; at: Date; decisions: Decision[] | null; approval: AgentApproval | null; yesterday: Yesterday | null | undefined };

export async function loadTim(db: PrismaClient, now: Date = new Date()): Promise<Tim> {
  const [team, last, switches, locks, week, decisions, yesterday] = await Promise.all([
    loadTeam(db, now),
    // An unreadable last-work read is told as such (null), never as "no work yet".
    db.agentWorkLog.findMany({ where: { kind: { notIn: [...CONTROL_KINDS] } }, orderBy: { at: 'desc' }, distinct: ['agentId'] }).catch(() => null),
    db.killSwitch.findMany({ where: { engaged: true, scope: { startsWith: 'agent:' } } }).catch(() => []),
    // An unreadable lock table fails closed: every agent is treated as locked.
    db.agentLock.findMany().catch(() => null),
    weekSpendByAgent(db, now),
    // An unreadable decisions read is told as such (null): no rate, no "Data belum cukup" in its place.
    loadDecisions(db, now).catch(() => null),
    yesterdayNormal(db, now).catch(() => undefined),
  ]);
  const rows = team.rows.map((r): TimRow => {
    const w = last?.find((l) => l.agentId === r.id);
    const lastWork = w ? { kind: w.kind, summary: w.summary, outcome: w.outcome, at: w.at, sensitive: w.sensitive } : null;
    const approval = decisions ? approvalOf(decisions, now, r.id) : null;
    const status = statusOf(r.chip, lastWork?.outcome ?? null);
    // A switched-off agent's approval "tidak berlaku": it is no reason to check it.
    const reasons = checkReasons({ built: r.built, spentIdr: r.spentIdr, capIdr: r.capIdr, lastOutcome: lastWork?.outcome ?? null, approval: status === 'MATI' ? null : (approval?.percent ?? null) });
    return {
      ...r,
      status,
      lastWork,
      reasons,
      needsCheck: reasons.length > 0,
      offSince: switches.find((s) => s.scope === `agent:${r.id}`)?.changedAt ?? null,
      lockedAt: locks?.find((l) => l.agentId === r.id)?.lockedAt ?? null,
      lockUnreadable: locks === null,
      lastUnreadable: last === null,
      weekSpentIdr: fromMicro(week.get(r.id) ?? 0n),
      approval,
    };
  });
  return { ...team, rows, at: now, decisions, approval: decisions ? approvalOf(decisions, now) : null, yesterday };
}

/** Shared by the blocks of one request. */
export const timOfRequest = cache(() => loadTim(prisma));
