import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { createProspect, type Ctx } from '@/lib/crm/service';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// Owner, 30 Nov: calon mitra belong to the franchisor. crm_rehome_entity(from, to) moves the prospects (children by ON UPDATE CASCADE) and the report runs.
const A = randomUUID();
const B = randomUUID();
const ANNA = randomUUID();
let db: FreshDatabase;

describeDb('crm_rehome_entity on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
    await db.superuser.$executeRawUnsafe(`INSERT INTO crm_legal_entities (legal_entity_id) VALUES ('${A}'), ('${B}') ON CONFLICT DO NOTHING`);
  }, 180_000);
  afterAll(async () => db?.drop());

  it('moves the prospect, its phone, history and the report run; a second call moves nothing; the app role is refused; the trigger is back on', async () => {
    const ctx: Ctx = { db: db.app, legalEntityIds: [A], actor: ANNA };
    const r = await createProspect(ctx, { legalEntityId: A, fullName: 'Calon Satu', city: 'Bogor', source: 'WA_NUMBER_3', phones: [{ number: '081100020001' }] });
    if (!('prospectId' in r)) throw new Error(JSON.stringify(r));
    const id = r.prospectId;
    await db.superuser.salesReportRun.create({ data: { legalEntityId: A, weekStart: '2026-12-21', numbers: {}, narrative: 'x', narrativeSource: 'TEMPLATE' } });

    await expect(db.app.$queryRawUnsafe(`SELECT crm_rehome_entity('${A}'::uuid, '${B}'::uuid)`)).rejects.toThrow(/permission denied/);
    const moved = await db.owner.$queryRawUnsafe<{ n: number }[]>(`SELECT crm_rehome_entity('${A}'::uuid, '${B}'::uuid) AS n`);
    expect(moved[0]!.n).toBe(1);

    expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id } })).legalEntityId).toBe(B);
    expect((await db.superuser.prospectPhone.findMany({ where: { prospectId: id } })).map((p) => p.legalEntityId)).toEqual([B]);
    const history = await db.superuser.prospectHistory.findMany({ where: { prospectId: id } });
    expect(history.length).toBeGreaterThan(0);
    expect(history.every((h) => h.legalEntityId === B)).toBe(true);
    expect((await db.superuser.salesReportRun.findMany()).map((x) => x.legalEntityId)).toEqual([B]);
    const reg = (await db.superuser.crmLegalEntity.findMany()).map((e) => e.legalEntityId);
    expect(reg).toContain(B);
    expect(reg).not.toContain(A);

    const again = await db.owner.$queryRawUnsafe<{ n: number }[]>(`SELECT crm_rehome_entity('${A}'::uuid, '${B}'::uuid) AS n`);
    expect(again[0]!.n).toBe(0);

    await expect(db.superuser.$executeRawUnsafe(`UPDATE prospects SET legal_entity_id = '${A}' WHERE id = '${id}'`)).rejects.toThrow(/never changes legal entity/);
  });

  it('refuses a prospect with a handover, moves nothing and leaves the trigger on', async () => {
    const C = randomUUID();
    await db.superuser.$executeRawUnsafe(`INSERT INTO crm_legal_entities (legal_entity_id) VALUES ('${C}') ON CONFLICT DO NOTHING`);
    const ctx: Ctx = { db: db.app, legalEntityIds: [C], actor: ANNA };
    const r = await createProspect(ctx, { legalEntityId: C, fullName: 'Calon Dua', city: 'Bogor', source: 'WA_NUMBER_3', phones: [{ number: '081100020002' }] });
    if (!('prospectId' in r)) throw new Error(JSON.stringify(r));
    const id = r.prospectId;
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.$executeRawUnsafe(
        `INSERT INTO prospectus_handovers (id, prospect_id, legal_entity_id, handed_on, version_label, sha256, receipt_ref, status, recorded_by) VALUES ('${randomUUID()}', '${id}', '${C}', '2026-12-01', 'v1', '${'a'.repeat(64)}', 'r1', 'ACTIVE', '${ANNA}')`,
      );
    });
    await expect(db.owner.$queryRawUnsafe(`SELECT crm_rehome_entity('${C}'::uuid, '${B}'::uuid)`)).rejects.toThrow(/prospectus_handovers/);
    expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id } })).legalEntityId).toBe(C);
    const t = await db.superuser.$queryRawUnsafe<{ tgenabled: string }[]>(`SELECT tgenabled::text AS tgenabled FROM pg_trigger WHERE tgname = 'prospect_entity_fixed'`);
    expect(t[0]!.tgenabled).toBe('O');
  });
});
