import { describe, expect, it, vi } from 'vitest';

import { escalateOverdue, loadInbox } from './inbox';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const DEPOT = ID(9);
const NOW = new Date('2026-12-01T00:00:00Z');
const OLD = new Date('2026-11-20T00:00:00Z');

function fakeDb(over: { escalations?: { kind: string; itemId: string; escalatedTo: string }[]; hold?: 'ACTIVE' | 'ENDED' | null } = {}) {
  const createMany = vi.fn(async ({ data }: { data: unknown[]; skipDuplicates?: boolean }) => ({ count: data.length }));
  const db = {
    agent: {
      findMany: vi.fn(async () => [{ id: 'kepala-tim', name: 'Kepala Tim' }]),
      findUnique: vi.fn(async () => ({ bossRole: 'FINANCE' })),
    },
    playbookVersion: {
      // version 1 is superseded by version 2 of the same agent
      findMany: vi.fn(async () => [
        { id: ID(1), agentId: 'kepala-tim', version: 1, createdAt: OLD },
        { id: ID(2), agentId: 'kepala-tim', version: 2, createdAt: OLD },
      ]),
      groupBy: vi.fn(async () => [{ agentId: 'kepala-tim', _max: { version: 2 } }]),
    },
    weeklyTarget: { findMany: vi.fn(async () => [{ id: ID(3), agentId: 'kepala-tim', weekStart: '2026-11-30', proposedAt: NOW }]) },
    financeFlag: { findMany: vi.fn(async () => [{ id: ID(4), rule: 'LARGE_SHORTFALL', period: '2026-11-20..2026-11-26', depotId: DEPOT, createdAt: OLD }]) },
    approvalEscalation: { findMany: vi.fn(async () => over.escalations ?? []), createMany },
    depotHoldState: { findUnique: vi.fn(async () => (over.hold ? { status: over.hold } : null)) },
  };
  return { db: db as never, createMany };
}

const me = (role: string, manage: boolean) => ({ read: true, manage, stop: false, role });

describe('loadInbox', () => {
  it('lists a manager every open kind, hides a superseded playbook version, and marks what is overdue', async () => {
    const { db } = fakeDb();
    const items = await loadInbox(db, me('DIREKTUR', true), NOW);
    expect(items.map((i) => `${i.kind}:${i.id}`).sort()).toEqual([`FLAG:${ID(4)}`, `PLAYBOOK:${ID(2)}`, `TARGET:${ID(3)}`]);
    const by = Object.fromEntries(items.map((i) => [i.kind, i]));
    expect(by.PLAYBOOK!.overdue).toBe(true);
    expect(by.FLAG!.overdue).toBe(true);
    // Target of Monday 30 Nov is due 12.00 WIB that day: 1 Dec 00:00Z is after it.
    expect(by.TARGET!.overdue).toBe(true);
    expect(by.PLAYBOOK!.href).toBe('/tim-ai/kepala-tim');
  });

  it('shows the Keuangan boss only the flags, and a person with neither right nothing', async () => {
    const boss = await loadInbox(fakeDb().db, me('FINANCE', false), NOW);
    expect(boss.map((i) => i.kind)).toEqual(['FLAG']);
    expect(await loadInbox(fakeDb().db, me('HEAD_OFFICE', false), NOW)).toEqual([]);
  });

  it('shows who an item was escalated to', async () => {
    const { db } = fakeDb({ escalations: [{ kind: 'PLAYBOOK', itemId: ID(2), escalatedTo: 'SUPER_ADMIN' }] });
    const items = await loadInbox(db, me('DIREKTUR', true), NOW);
    expect(items.find((i) => i.kind === 'PLAYBOOK')!.escalatedTo).toBe('SUPER_ADMIN');
    expect(items.find((i) => i.kind === 'FLAG')!.escalatedTo).toBeNull();
  });

  it.each([
    ['ACTIVE', 'fail'],
    ['ENDED', 'pass'],
    [null, 'manual'],
  ] as const)('checks the flag depot hold: %s gives %s', async (hold, result) => {
    const items = await loadInbox(fakeDb({ hold }).db, me('DIREKTUR', true), NOW);
    expect(items.find((i) => i.kind === 'FLAG')!.checks[0]!.result).toBe(result);
    expect(items.find((i) => i.kind === 'PLAYBOOK')!.checks.map((c) => c.result)).toEqual(['manual']);
  });
});

describe('escalateOverdue', () => {
  it('marks only what is overdue, each to its next approver', async () => {
    const { db, createMany } = fakeDb();
    // 30 Nov 11.00 WIB: the target (due 12.00 WIB) is still on time; the playbook and the flag are overdue.
    const res = await escalateOverdue(db, new Date('2026-11-30T04:00:00Z'));
    expect(res.escalated).toBe(2);
    const data = (createMany.mock.calls[0]![0] as { data: { kind: string; itemId: string; escalatedTo: string }[]; skipDuplicates: boolean });
    expect(data.skipDuplicates).toBe(true);
    expect(data.data.map((d) => `${d.kind}>${d.escalatedTo}`).sort()).toEqual(['FLAG>DIREKTUR', 'PLAYBOOK>SUPER_ADMIN']);
  });

  it('asks the table to skip what is already marked, so a second run adds nothing', async () => {
    const { db, createMany } = fakeDb();
    createMany.mockResolvedValueOnce({ count: 3 }).mockResolvedValueOnce({ count: 0 });
    expect((await escalateOverdue(db, NOW)).escalated).toBe(3);
    expect((await escalateOverdue(db, NOW)).escalated).toBe(0);
    expect(createMany.mock.calls.every(([a]) => (a as { skipDuplicates: boolean }).skipDuplicates)).toBe(true);
  });
});
