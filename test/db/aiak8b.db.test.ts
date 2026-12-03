import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Prisma } from '@/generated/prisma/client';
import { acceptSuggestion, makeSuggestions, syncInvite } from '@/lib/crm/suggestion-service';
import { readSources } from '@/lib/crm/board';
import { setSourceCost } from '@/lib/crm/settings';
import type { Ctx } from '@/lib/crm/service';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const A = randomUUID();
const ANNA = '00000000-0000-4000-8000-0000000000a1';
const T0 = new Date('2026-12-09T03:00:00Z'); // Wed 9 Dec 2026, 10.00 WIB
const KEC = '3201010';

let db: FreshDatabase;
const ctx = (): Ctx => ({ db: db.app, legalEntityIds: [A], actor: ANNA, now: T0 });
const seed = (over: Partial<Prisma.ProspectUncheckedCreateInput> = {}) =>
  db.superuser.prospect.create({
    data: { legalEntityId: A, fullName: 'Calon Dua', city: 'Bogor', source: 'B2B_RISET', picAccountId: ANNA, createdBy: ANNA, stage: 'NEW', districtCode: KEC, districtName: 'Cileungsi', createdAt: T0, ...over },
  });
const open = () => db.superuser.prospectSuggestion.findMany({ where: { status: 'BARU', kind: 'INVITE_MEETING' } });

describeDb('the AI-AK8b source and rule 3 on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities, hd_events, lead_source_costs CASCADE');
  });

  it('stores a B2B_RISET lead and counts it, with its weekly cost, in its own group', async () => {
    await seed();
    await seed({ source: 'LEAD_ADS' });
    expect(await setSourceCost(ctx(), { legalEntityId: A, weekStart: '2026-12-09', source: 'B2B_RISET', amountIdr: 85_000 })).toEqual({ ok: true });
    // A week counts in the month of its Monday: 2 Dec is in the week of Mon 30 Nov, so its cost is November's.
    expect(await setSourceCost(ctx(), { legalEntityId: A, weekStart: '2026-12-02', source: 'LEAD_ADS', amountIdr: 999_000 })).toEqual({ ok: true });
    const s = await readSources(db.app, [A], T0);
    expect(s.groups.find((g) => g.group === 'Riset B2B (badan usaha)')).toEqual({ group: 'Riset B2B (badan usaha)', count: 1, perLead: 'Biaya per lead Rp85.000' });
    expect(s.groups.find((g) => g.group === 'Iklan')?.perLead).toBe('Biaya belum diisi');
  });

  it('suggests the invitation for open leads in the rank-1 kecamatan, once, and the daily job leaves it alone', async () => {
    const inside = await seed();
    await seed({ districtCode: '3216010', districtName: 'Setu' });
    await seed({ stage: 'LOST' });
    expect(await syncInvite(db.app, [A], { code: KEC, name: 'Cileungsi' }, T0)).toEqual({ created: 1, withdrawn: 0 });
    expect((await open()).map((r) => [r.prospectId, r.text, r.basis])).toEqual([[inside.id, 'Undang konsultasi tatap muka', 'Kecamatan peringkat 1: Cileungsi']]);
    expect(await syncInvite(db.app, [A], { code: KEC, name: 'Cileungsi' }, T0)).toEqual({ created: 0, withdrawn: 0 });
    expect(await makeSuggestions(db.app, T0)).toEqual({ created: 0, withdrawn: 0 });
    expect(await open()).toHaveLength(1);
  });

  it('two concurrent syncs leave exactly one open invitation per lead', async () => {
    await seed();
    await Promise.all([syncInvite(db.app, [A], { code: KEC, name: 'Cileungsi' }, T0), syncInvite(db.app, [A], { code: KEC, name: 'Cileungsi' }, T0)]);
    expect(await open()).toHaveLength(1);
  });

  it('withdraws it when the kecamatan is no longer first, and does not ask again after a person decided', async () => {
    await seed();
    await syncInvite(db.app, [A], { code: KEC, name: 'Cileungsi' }, T0);
    expect(await syncInvite(db.app, [A], { code: '3216010', name: 'Setu' }, T0)).toEqual({ created: 0, withdrawn: 1 });
    expect(await open()).toHaveLength(0);
    await syncInvite(db.app, [A], { code: KEC, name: 'Cileungsi' }, T0);
    const s = (await open())[0]!;
    expect(await acceptSuggestion(ctx(), s.id, [ANNA])).toMatchObject({ ok: true });
    expect(await db.superuser.prospectFollowUp.findFirstOrThrow({ where: { prospectId: s.prospectId } })).toMatchObject({ note: 'Saran AI: Undang konsultasi tatap muka', assignedTo: ANNA });
    expect(await syncInvite(db.app, [A], { code: KEC, name: 'Cileungsi' }, T0)).toEqual({ created: 0, withdrawn: 0 });
    expect(await syncInvite(db.app, [A], null, T0)).toEqual({ created: 0, withdrawn: 0 });
  });
});
