// AI-12b: everything waiting for the signed-in person's decision, read from the tables that already
// hold it (no generic approval table), and the hourly escalation of what is overdue. The decision
// itself stays on the existing Tim AI screens (control.ts): the inbox only links to them.
import type { RuleCheck } from '@/components/approval';
import type { PrismaClient } from '@/generated/prisma/client';
import { RULE } from '@/lib/agents/labels';
import type { TeamAccess } from '@/lib/agents/rules';
import { isDepotOnHold } from '@/lib/depot/hold';

import { checksFor, dueAt, ESCALATE_TO, isOverdue, KINDS, mayDecide, type ApprovalKind } from './rules';

export type OpenItem = {
  kind: ApprovalKind;
  id: string;
  title: string;
  createdAt: Date;
  dueAt: Date;
  /** The existing screen where it is decided today. */
  href: string;
  depotId: string | null;
};
export type InboxItem = OpenItem & { overdue: boolean; escalatedTo: string | null; checks: RuleCheck[] };

/** What is open now, for the given kinds. A playbook draft is open until approved or until a newer version of its agent exists. */
export async function openItems(db: PrismaClient, kinds: readonly ApprovalKind[]): Promise<OpenItem[]> {
  const out: OpenItem[] = [];
  const agents = new Map((await db.agent.findMany({ select: { id: true, name: true } })).map((a) => [a.id, a.name]));
  const name = (id: string) => agents.get(id) ?? id;
  if (kinds.includes('PLAYBOOK')) {
    const drafts = await db.playbookVersion.findMany({ where: { approvedAt: null } });
    const newest = await db.playbookVersion.groupBy({ by: ['agentId'], where: { agentId: { in: drafts.map((d) => d.agentId) } }, _max: { version: true } });
    const top = new Map(newest.map((n) => [n.agentId, n._max.version]));
    for (const d of drafts) {
      if (top.get(d.agentId) !== d.version) continue; // superseded by a newer version
      out.push({ kind: 'PLAYBOOK', id: d.id, title: `Playbook ${name(d.agentId)}, versi ${d.version}`, createdAt: d.createdAt, dueAt: dueAt('PLAYBOOK', d.createdAt), href: `/tim-ai/${d.agentId}`, depotId: null });
    }
  }
  if (kinds.includes('TARGET')) {
    for (const t of await db.weeklyTarget.findMany({ where: { approvedAt: null } })) {
      const due = dueAt('TARGET', t.weekStart);
      // A malformed weekStart gives an Invalid Date: never overdue (so never escalated); sorted last below.
      if (Number.isNaN(due.getTime())) console.warn(`approval inbox: target ${t.id} has an invalid weekStart`);
      out.push({ kind: 'TARGET', id: t.id, title: `Target mingguan ${name(t.agentId)}, pekan ${t.weekStart}`, createdAt: t.proposedAt, dueAt: due, href: `/tim-ai/${t.agentId}`, depotId: null });
    }
  }
  if (kinds.includes('FLAG')) {
    for (const f of await db.financeFlag.findMany({ where: { status: 'OPEN' } })) {
      out.push({ kind: 'FLAG', id: f.id, title: `Tanda Keuangan: ${RULE[f.rule] ?? f.rule} (${f.period})`, createdAt: f.createdAt, dueAt: dueAt('FLAG', f.createdAt), href: '/tim-ai/keuangan', depotId: f.depotId });
    }
  }
  const when = (i: OpenItem) => (Number.isNaN(i.dueAt.getTime()) ? Infinity : i.dueAt.getTime());
  return out.sort((a, b) => (when(a) === when(b) ? 0 : when(a) < when(b) ? -1 : 1)); // Infinity - Infinity would be NaN
}

/** The inbox of one person: only the kinds they may decide, each with its checks and escalation mark. */
export async function loadInbox(db: PrismaClient, access: TeamAccess, now: Date = new Date()): Promise<InboxItem[]> {
  const keuangan = await db.agent.findUnique({ where: { id: 'keuangan' }, select: { bossRole: true } });
  const kinds = KINDS.filter((k) => mayDecide(k, access, keuangan?.bossRole ?? null));
  const items = await openItems(db, kinds);
  const marks = await db.approvalEscalation.findMany({ where: { itemId: { in: items.map((i) => i.id) } } });
  const escalated = new Map(marks.map((m) => [`${m.kind}:${m.itemId}`, m.escalatedTo]));
  return Promise.all(
    items.map(async (i) => ({
      ...i,
      overdue: isOverdue(i.dueAt, now),
      escalatedTo: escalated.get(`${i.kind}:${i.id}`) ?? null,
      checks: checksFor(i.kind, i.depotId ? await isDepotOnHold(db, i.depotId) : null),
    })),
  );
}

/**
 * Marks every overdue item not yet escalated (once: kind + item id is unique) with the role it goes
 * to. The notice is in-app ("dieskalasi ke ..." on /inbox): hydromart's ai-agent-notice route only
 * carries agent events, not this. Returns how many were newly marked.
 */
export async function escalateOverdue(db: PrismaClient, now: Date = new Date()): Promise<{ escalated: number }> {
  const overdue = (await openItems(db, KINDS)).filter((i) => isOverdue(i.dueAt, now));
  if (overdue.length === 0) return { escalated: 0 };
  const { count } = await db.approvalEscalation.createMany({
    data: overdue.map((i) => ({ kind: i.kind, itemId: i.id, escalatedAt: now, escalatedTo: ESCALATE_TO[i.kind] })),
    skipDuplicates: true,
  });
  return { escalated: count };
}
