import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createIntake, formVia } from '@/lib/leads/intake';
import { FORM_QUEUE_ACCOUNT } from '@/lib/leads/queue';
import { sweepLeads } from '@/lib/leads/sla';
import { readQueue } from '@/lib/crm/board';
import { filterWhere } from '@/lib/crm/queries';
import { takeFromQueue } from '@/lib/crm/service';
import { purgeExpired } from '@/lib/crm/purge';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const A = randomUUID();
const B = randomUUID();
const ANNA = randomUUID();
const BUDI = randomUUID();
// Monday 23 Nov 2026, 09:00 WIB
const T0 = new Date('2026-11-23T02:00:00Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

let db: FreshDatabase;
const input = (phone: string, over = {}) => ({
  fullName: 'Calon Satu',
  phone,
  city: 'Bekasi',
  province: 'Jawa Barat',
  capitalRange: 'UNKNOWN' as const,
  locationOwnership: 'UNKNOWN' as const,
  startPlan: 'UNDECIDED' as const,
  src: null,
  ...over,
});
const events = (event: string) => db.superuser.hdEvent.findMany({ where: { event }, orderBy: { eventId: 'asc' } });

describeDb('the AI-14 public lead form on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities, hd_events CASCADE');
  });

  it('writes one lead in the queue with its consent rows and its event, and a repeat changes nothing', async () => {
    expect((await createIntake(db.app, A, input('0812 0000 0001'), T0)).status).toBe('created');
    const again = await createIntake(db.app, A, input('+6281200000001', { fullName: 'Orang Lain' }), at(5));
    expect(again.status).toBe('repeat');
    await createIntake(db.app, A, input('081200000001'), at(10)); // same day: no second DETAILS row
    const seen = await withLegalEntities(db.app, [A], async (tx) => ({
      prospects: await tx.prospect.findMany(),
      phones: await tx.prospectPhone.findMany(),
      history: await tx.prospectHistory.findMany({ orderBy: { at: 'asc' } }),
    }));
    expect(seen.prospects).toHaveLength(1);
    expect(seen.prospects[0]).toMatchObject({ fullName: 'Calon Satu', picAccountId: FORM_QUEUE_ACCOUNT, createdBy: FORM_QUEUE_ACCOUNT, source: 'FORM_WARALABA', stage: 'NEW' });
    expect(seen.phones[0]).toMatchObject({ e164: '+6281200000001', consent: true, consentSource: 'FORM_PUBLIK', consentVersion: '2026-11-28' });
    expect(seen.history.map((h) => h.kind)).toEqual(['STAGE', 'CONSENT', 'DETAILS']);
    const submitted = await events('ai.lead_submitted');
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({ state: 'PENDING', data: { legalEntityId: A, city: 'Bekasi', province: 'Jawa Barat' } });
    expect(JSON.stringify(submitted[0]!.data)).not.toContain('Calon Satu');
  });

  it('lists and counts a lead from every door in the queue, until somebody takes it', async () => {
    const doors = ['FORM_WARALABA', 'LEAD_ADS', 'WA_NUMBER_3'] as const;
    for (const [i, source] of doors.entries()) await createIntake(db.app, A, input(`08120000010${i}`), at(i), { ...formVia(null), source });
    const listed = () => withLegalEntities(db.app, [A], (tx) => tx.prospect.findMany({ where: filterWhere({ antrean: true }), select: { id: true, source: true }, orderBy: { createdAt: 'asc' } }));
    const queue = await listed();
    expect(queue.map((p) => p.source).sort()).toEqual([...doors].sort());
    expect(await readQueue(db.app, [A])).toBe(3);

    const chat = queue.find((p) => p.source === 'WA_NUMBER_3')!;
    expect(await takeFromQueue({ db: db.app, legalEntityIds: [A], actor: ANNA, now: at(10) }, chat.id)).toEqual({ ok: true });
    expect((await listed()).map((p) => p.source).sort()).toEqual(['FORM_WARALABA', 'LEAD_ADS']);
    expect(await readQueue(db.app, [A])).toBe(2);
  });

  it('makes two parallel posts of one phone one lead', async () => {
    const results = await Promise.all([createIntake(db.app, A, input('081200000002'), T0), createIntake(db.app, A, input('081200000002'), T0)]);
    expect(results.map((r) => r.status).sort()).toEqual(['created', 'repeat']);
    expect(await db.superuser.prospect.count()).toBe(1);
  });

  it('lets exactly one of two takers have the lead', async () => {
    await createIntake(db.app, A, input('081200000003'), T0);
    const id = (await db.superuser.prospect.findFirstOrThrow()).id;
    const run = (actor: string) => takeFromQueue({ db: db.app, legalEntityIds: [A], actor, now: at(1) }, id);
    const [x, y] = await Promise.all([run(ANNA), run(BUDI)]);
    expect([x.ok, y.ok].sort()).toEqual([false, true]);
    expect([x, y].find((r) => !r.ok)).toMatchObject({ error: 'ALREADY_TAKEN' });
    const after = await db.superuser.prospect.findFirstOrThrow();
    expect([ANNA, BUDI]).toContain(after.picAccountId);
  });

  describe('the SLA sweep', () => {
    it('marks REMIND at 2 and ESCALATE at 4 working hours, each once, with one event each', async () => {
      await createIntake(db.app, A, input('081200000004'), T0);
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = '${T0.toISOString()}'`);
      expect(await sweepLeads(db.app, at(60 + 5))).toEqual({ reminded: 0, escalated: 0, missingEvents: 0 });
      expect(await sweepLeads(db.app, at(125))).toEqual({ reminded: 1, escalated: 0, missingEvents: 0 });
      expect(await sweepLeads(db.app, at(130))).toEqual({ reminded: 0, escalated: 0, missingEvents: 0 });
      expect(await sweepLeads(db.app, at(245))).toEqual({ reminded: 0, escalated: 1, missingEvents: 0 });
      const overdue = await events('ai.lead_overdue');
      expect(overdue.map((e) => (e.data as { level: string }).level).sort()).toEqual(['ESCALATE', 'REMIND']);
      expect(overdue.every((e) => !('picAccountId' in (e.data as object)))).toBe(true);
    });

    it('names the PIC once Sales took the lead, and stops when the lead leaves NEW', async () => {
      await createIntake(db.app, A, input('081200000005'), T0);
      await createIntake(db.app, A, input('081200000006'), T0);
      const [first, second] = await db.superuser.prospect.findMany({ orderBy: { id: 'asc' } });
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = '${T0.toISOString()}'`);
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET pic_account_id = '${ANNA}' WHERE id = '${first!.id}'`);
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = 'CONSULTATION' WHERE id = '${second!.id}'`);
      expect(await sweepLeads(db.app, at(125))).toMatchObject({ reminded: 1 });
      const [event] = await events('ai.lead_overdue');
      expect(event!.data).toMatchObject({ prospectId: first!.id, picAccountId: ANNA });
    });

    it('raises the lead event a crash left out, and sees no other entity or imported lead', async () => {
      await createIntake(db.app, A, input('081200000007'), T0);
      await createIntake(db.app, B, input('081200000008'), T0);
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = '${T0.toISOString()}'`);
      await db.superuser.$executeRawUnsafe(`DELETE FROM hd_events`);
      expect(await sweepLeads(db.app, at(3))).toEqual({ reminded: 0, escalated: 0, missingEvents: 2 });
      expect(await events('ai.lead_submitted')).toHaveLength(2);
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET legacy_application_id = gen_random_uuid()`);
      await db.superuser.$executeRawUnsafe(`DELETE FROM hd_events`);
      expect(await sweepLeads(db.app, at(300))).toEqual({ reminded: 0, escalated: 0, missingEvents: 0 });
    });

    it('hides the marks outside their entity and deletes them with the prospect', async () => {
      await createIntake(db.app, A, input('081200000009'), T0);
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = '${T0.toISOString()}'`);
      await sweepLeads(db.app, at(125));
      expect(await db.app.leadSlaMark.count()).toBe(0); // no scope, nothing
      expect(await withLegalEntities(db.app, [B], (tx) => tx.leadSlaMark.count())).toBe(0);
      expect(await withLegalEntities(db.app, [A], (tx) => tx.leadSlaMark.count())).toBe(1);
      await db.superuser.$executeRawUnsafe('DELETE FROM prospects');
      expect(await db.superuser.leadSlaMark.count()).toBe(0);
    });
  });

  it('still purges a form lead that was never consented once it is over 12 months old', async () => {
    await createIntake(db.app, A, input('081200000010'), T0);
    await db.superuser.$executeRawUnsafe(`UPDATE prospect_phones SET consent = false, withdrawn_at = now()`);
    await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = now() - interval '13 months'`);
    expect(await purgeExpired(db.app)).toBeGreaterThanOrEqual(1);
    expect(await db.superuser.prospect.count()).toBe(0);
  });
});
