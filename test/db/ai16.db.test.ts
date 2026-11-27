import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { buildAssumptions } from '@/lib/area/assumptions';
import { createProspect, requestPurge, type Ctx } from '@/lib/crm/service';
import { saveSimulation } from '@/lib/crm/simulation';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const A = randomUUID();
const B = randomUUID();
const ANNA = randomUUID();
const INPUT = { package: 'OWNER' as const, gallonsPerDay: 200, shareGrosir: 0, shareAgen: 0, shareDepot: 100, investmentIdr: null };

let db: FreshDatabase;
const ctx = (over: Partial<Ctx> = {}): Ctx => ({ db: db.app, legalEntityIds: [A], actor: ANNA, now: new Date('2026-12-31T05:00:00Z'), ...over });
async function make(entity = A): Promise<string> {
  const r = await createProspect(ctx({ legalEntityIds: [entity] }), { legalEntityId: entity, fullName: 'Calon Satu', city: 'Bogor', source: 'FORM_WARALABA', phones: [{ number: '081111111111' }] });
  if (!('prospectId' in r)) throw new Error(JSON.stringify(r));
  return r.prospectId;
}

describeDb('AI-16 saved simulation runs on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities CASCADE');
  });

  it('has the table with FORCE RLS and the SIMULATION history kind', async () => {
    const [t] = await db.superuser.$queryRawUnsafe<{ rls: boolean; force: boolean }[]>(`SELECT relrowsecurity AS rls, relforcerowsecurity AS force FROM pg_class WHERE relname = 'prospect_simulations'`);
    expect(t).toEqual({ rls: true, force: true });
    const kinds = await db.superuser.$queryRawUnsafe<{ e: string }[]>(`SELECT unnest(enum_range(NULL::"HistoryKind"))::text AS e`);
    expect(kinds.map((k) => k.e)).toContain('SIMULATION');
  });

  it('saves a run with a history row, hidden from another entity and from no scope', async () => {
    const p = await make();
    const saved = await saveSimulation(ctx(), p, buildAssumptions(null, null, []), INPUT);
    expect(saved).toMatchObject({ ok: true });
    const seen = (ids: string[]) => withLegalEntities(db.app, ids, (tx) => tx.prospectSimulation.count());
    expect(await seen([A])).toBe(1);
    expect(await seen([B])).toBe(0);
    expect(await seen([])).toBe(0);
    const kinds = await db.superuser.$queryRawUnsafe<{ kind: string }[]>(`SELECT kind::text FROM prospect_history WHERE kind::text = 'SIMULATION'`);
    expect(kinds).toHaveLength(1);
  });

  it('refuses invalid inputs and writes nothing', async () => {
    const p = await make();
    expect(await saveSimulation(ctx(), p, buildAssumptions(null, null, []), { ...INPUT, shareDepot: 50 })).toEqual({ ok: false, error: 'SIM_INPUT_INVALID' });
    expect(await db.superuser.prospectSimulation.count()).toBe(0);
  });

  it('is append-only for the app role', async () => {
    const p = await make();
    await saveSimulation(ctx(), p, buildAssumptions(null, null, []), INPUT);
    await expect(withLegalEntities(db.app, [A], (tx) => tx.prospectSimulation.updateMany({ data: { package: 'GROUP' } }))).rejects.toThrow();
    await expect(withLegalEntities(db.app, [A], (tx) => tx.prospectSimulation.deleteMany({}))).rejects.toThrow();
    expect(await db.superuser.prospectSimulation.count()).toBe(1);
  });

  it('refuses a row naming another entity\'s prospect (composite foreign key)', async () => {
    const p = await make();
    await expect(
      withLegalEntities(db.app, [A, B], (tx) =>
        tx.prospectSimulation.create({ data: { prospectId: p, legalEntityId: B, package: 'OWNER', inputs: {}, parameters: [], results: {}, createdBy: ANNA } }),
      ),
    ).rejects.toThrow();
  });

  it('goes with the prospect when it is purged', async () => {
    const p = await make();
    await saveSimulation(ctx(), p, buildAssumptions(null, null, []), INPUT);
    expect(await requestPurge(ctx(), p)).toEqual({ ok: true });
    expect(await db.superuser.prospectSimulation.count()).toBe(0);
  });
});
