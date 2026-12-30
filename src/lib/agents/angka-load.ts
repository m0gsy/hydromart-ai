// AK-9a: the decisions the approval figures count, read from the tables that hold them (no generic approval table):
// agent-written posts and ads that a person approved, rejected or asked to revise (a post approved by the checks has no
// decider and is nobody's decision), and the weekly targets a person
// approved or rejected (a target in force automatically is nobody's decision). Playbooks have no rejection (a draft is approved or superseded), so they are not counted.
import { cache } from 'react';

import type { PrismaClient } from '@/generated/prisma/client';
import { prisma } from '@/lib/db';
import { addDays, wibDate } from '@/lib/read/format';

import { snapshotDay, windows, type Decision, type Result } from './angka';

const wibStart = (day: string) => new Date(`${day}T00:00:00+07:00`);
const RESULT = { APPROVED: 'approved', TAYANG: 'approved', LIVE: 'approved', ENDED: 'approved', REJECTED: 'rejected', REVISI: 'revisi' } as const satisfies Record<string, Result>;

/**
 * Every decision made on a complete WIB day from `from` to `to` (inclusive, default: the 60 days before today, which the
 * 30-day figure, the 30 before it and the six-week trend all fit in).
 */
export async function loadDecisions(db: PrismaClient, now: Date, range?: { from: string; to: string }): Promise<Decision[]> {
  const w = windows(now);
  const from = wibStart(range?.from ?? w.before.from);
  const to = wibStart(addDays(range?.to ?? w.current.to, 1));
  const at = { gte: from, lt: to };
  const [posts, ads, targets] = await Promise.all([
    db.contentItem.findMany({ where: { author: { not: 'PERSON' }, status: { in: ['APPROVED', 'TAYANG', 'REJECTED', 'REVISI'] }, decidedBy: { not: null }, decidedAt: at }, select: { status: true, decidedAt: true } }),
    db.adVariant.findMany({ where: { author: { not: 'PERSON' }, status: { in: ['APPROVED', 'LIVE', 'ENDED', 'REJECTED', 'REVISI'] }, decidedAt: at }, select: { status: true, decidedAt: true } }),
    db.weeklyTarget.findMany({ where: { OR: [{ approvedAt: at, approvedBy: { not: null } }, { rejectedAt: at }] }, select: { agentId: true, approvedAt: true, rejectedAt: true } }),
  ]);
  const out: Decision[] = [];
  for (const p of posts) out.push({ agentId: 'konten', at: p.decidedAt as Date, result: RESULT[p.status as keyof typeof RESULT] });
  for (const a of ads) out.push({ agentId: 'iklan', at: a.decidedAt as Date, result: RESULT[a.status as keyof typeof RESULT] });
  for (const t of targets) out.push({ agentId: t.agentId, at: (t.approvedAt ?? t.rejectedAt) as Date, result: t.approvedAt ? 'approved' : 'rejected' });
  return out;
}

/** Shared by the blocks of one request; a failed read is the block's own state (never a 0 that was not read). */
export const decisionsOfRequest = cache(() => loadDecisions(prisma, new Date()));

/** One WIB day's decisions per agent, for the daily snapshot. */
export async function dayCounts(db: PrismaClient, day: string): Promise<Map<string, { approved: number; rejected: number }>> {
  const rows = await loadDecisions(db, new Date(), { from: day, to: day });
  const out = new Map<string, { approved: number; rejected: number }>();
  for (const d of rows) {
    if (wibDate(d.at) !== day) continue;
    const c = out.get(d.agentId) ?? { approved: 0, rejected: 0 };
    if (d.result === 'approved') c.approved += 1;
    else c.rejected += 1;
    out.set(d.agentId, c);
  }
  return out;
}

export type Yesterday = { normal: number; of: number };

/** Built agents that were running on yesterday (WIB) over all built agents that day; null without a snapshot ("Belum ada data kemarin"). */
export async function yesterdayNormal(db: PrismaClient, now: Date | number): Promise<Yesterday | null> {
  const rows = await db.agentStatusDaily.findMany({ where: { date: snapshotDay(now), status: { not: 'BELUM_DIBANGUN' } }, select: { status: true } });
  return rows.length === 0 ? null : { normal: rows.filter((r) => r.status === 'BERJALAN').length, of: rows.length };
}
