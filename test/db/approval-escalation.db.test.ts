import { afterAll, beforeAll, expect, it } from 'vitest';
import { escalateOverdue, loadInbox } from '@/lib/approvals/inbox';
import { describeDb, freshDatabase, type FreshDatabase } from './fresh-db';

let db: FreshDatabase;

describeDb('the approval inbox on Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());

  it('escalates an overdue open item once, and drops it from the inbox once approved', async () => {
    const agent = await db.app.agent.findFirstOrThrow({ where: { build: 'BUILT' } });
    const target = await db.app.weeklyTarget.create({ data: { agentId: agent.id, weekStart: '2026-11-23', proposal: {} } });
    const now = new Date('2026-11-24T00:00:00Z');
    expect((await escalateOverdue(db.app, now)).escalated).toBe(1);
    expect((await escalateOverdue(db.app, now)).escalated).toBe(0);
    const me = { read: true, manage: true, stop: false, role: 'DIREKTUR' };
    const items = await loadInbox(db.app, me, now);
    expect(items.find((i) => i.id === target.id)).toMatchObject({ overdue: true, escalatedTo: 'DIREKTUR' });
    await db.app.weeklyTarget.update({ where: { id: target.id }, data: { approvedAt: now } });
    expect((await loadInbox(db.app, me, now)).some((i) => i.id === target.id)).toBe(false);
  });

  const me = { read: true, manage: true, stop: false, role: 'DIREKTUR' };
  const later = new Date('2026-12-30T00:00:00Z');

  it('lists and escalates only the newest playbook version, and only open finance flags', async () => {
    const agent = await db.app.agent.findFirstOrThrow({ where: { build: 'BUILT' } });
    const by = '00000000-0000-4000-8000-000000000001';
    const old = new Date('2026-12-01T00:00:00Z');
    const v1 = await db.app.playbookVersion.create({ data: { agentId: agent.id, version: 901, body: 'a', createdBy: by, createdAt: old } });
    const v2 = await db.app.playbookVersion.create({ data: { agentId: agent.id, version: 902, body: 'b', createdBy: by, createdAt: old } });
    const open = await db.app.financeFlag.create({ data: { rule: 'LARGE_SHORTFALL', period: '2026-11', severity: 'HIGH', detail: {}, createdAt: old } });
    const done = await db.app.financeFlag.create({ data: { rule: 'LARGE_SHORTFALL', period: '2026-10', severity: 'HIGH', detail: {}, createdAt: old, status: 'DISMISSED' } });
    const listed = (await loadInbox(db.app, me, later)).map((i) => i.id);
    expect(listed).toContain(v2.id);
    expect(listed).toContain(open.id);
    expect(listed).not.toContain(v1.id);
    expect(listed).not.toContain(done.id);
    await escalateOverdue(db.app, later);
    const marked = (await db.app.approvalEscalation.findMany()).map((m) => m.itemId);
    expect(marked).toContain(v2.id);
    expect(marked).toContain(open.id);
    expect(marked).not.toContain(v1.id);
    expect(marked).not.toContain(done.id);
  });

  it('does not escalate an already approved weekly target, and marks an overdue one exactly once over two runs', async () => {
    const agent = await db.app.agent.findFirstOrThrow({ where: { build: 'BUILT' } });
    const approved = await db.app.weeklyTarget.create({ data: { agentId: agent.id, weekStart: '2026-12-07', proposal: {}, approvedAt: new Date('2026-12-07T00:00:00Z') } });
    const pending = await db.app.weeklyTarget.create({ data: { agentId: agent.id, weekStart: '2026-12-14', proposal: {} } });
    await escalateOverdue(db.app, later);
    await escalateOverdue(db.app, later);
    const marks = await db.app.approvalEscalation.findMany({ where: { itemId: { in: [approved.id, pending.id] } } });
    expect(marks.map((m) => m.itemId)).toEqual([pending.id]);
  });
});
