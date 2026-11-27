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
});
