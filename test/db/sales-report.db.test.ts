import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createProspect, type Ctx } from '@/lib/crm/service';
import { lastWeekStart, reportEntities, weeklyNumbers } from '@/lib/crm/weekly';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { runSalesWeekly } from '@/lib/sales-weekly';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const A = randomUUID();
const B = randomUUID();
const ANNA = randomUUID();
const NOW = new Date('2026-12-31T05:00:00Z'); // a Thursday, 12.00 WIB: the week just ended began on 21 Dec
const WEEK = '2026-12-21';

let db: FreshDatabase;
const ctx = (legalEntityId: string): Ctx => ({ db: db.app, legalEntityIds: [legalEntityId], actor: ANNA, now: NOW });

async function lead(legalEntityId: string, phone: string, createdAt: string) {
  const r = await createProspect(ctx(legalEntityId), { legalEntityId, fullName: 'Calon Satu', city: 'Bogor', source: 'FORM_WARALABA', phones: [{ number: phone }] });
  if (!('prospectId' in r)) throw new Error(`could not create: ${JSON.stringify(r)}`);
  await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = '${createdAt}' WHERE id = '${r.prospectId}'`);
}

describeDb('the AI-26 weekly Sales report on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities, sales_report_runs, lead_source_costs CASCADE');
    await lead(A, '081200000001', '2026-12-22T03:00:00Z');
    await lead(A, '081200000002', '2026-12-27T17:30:00Z'); // Monday 28 Dec 00.30 WIB: the next week (the WIB boundary)
    await lead(B, '081200000003', '2026-12-23T03:00:00Z');
  });

  it('knows the week that just ended', () => {
    expect(lastWeekStart(NOW)).toBe(WEEK);
  });

  it('lists the legal entities that have calon mitra, for a role that may not read the registry', async () => {
    expect((await reportEntities(db.app)).sort()).toEqual([A, B].sort());
  });

  it('counts the week of one legal entity only', async () => {
    const n = await weeklyNumbers(db.app, A, WEEK, NOW);
    expect(n.newLeads).toBe(1);
    expect(n.newBySource).toEqual({ FORM_WARALABA: 1 });
    expect(n.cost).toEqual({ totalIdr: null, perLeadIdr: null });
    expect(n.trend.map((t) => t.weekStart)).toEqual(['2026-11-30', '2026-12-07', '2026-12-14', WEEK]);
  });

  it('makes one run per legal entity and week, and makes none twice', async () => {
    const first = await runSalesWeekly(db.app, WEEK, NOW);
    expect(first).toMatchObject({ made: 2, skipped: 0, failed: 0 });
    expect([...first.legalEntityIds].sort()).toEqual([A, B].sort());
    const again = await runSalesWeekly(db.app, WEEK, NOW);
    expect(again).toMatchObject({ made: 0, skipped: 2, failed: 0 });
    const rows = await db.superuser.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM sales_report_runs');
    expect(rows[0]!.n).toBe(2);
  });

  it('shows an entity its own run only, and nothing outside a legal entity scope', async () => {
    await runSalesWeekly(db.app, WEEK, NOW);
    const own = await withLegalEntities(db.app, [A], (tx) => tx.salesReportRun.findMany());
    expect(own.map((r) => r.legalEntityId)).toEqual([A]);
    expect(own[0]).toMatchObject({ weekStart: WEEK, status: 'READY', narrativeSource: 'TEMPLATE' });
    expect(await db.app.salesReportRun.findMany()).toEqual([]);
    await expect(
      withLegalEntities(db.app, [A], (tx) => tx.salesReportRun.create({ data: { legalEntityId: B, weekStart: WEEK, numbers: {}, narrative: 'x', narrativeSource: 'TEMPLATE' } })),
    ).rejects.toThrow();
  });

  it('refuses a week that is not a Monday', async () => {
    await expect(
      withLegalEntities(db.app, [A], (tx) => tx.salesReportRun.create({ data: { legalEntityId: A, weekStart: '2026-12-22', numbers: {}, narrative: 'x', narrativeSource: 'TEMPLATE' } })),
    ).rejects.toThrow();
  });
});
