import { randomUUID } from 'node:crypto';
vi.mock('@/lib/alarm', () => ({ sendAlarm: vi.fn(async () => false) }));
import { sendAlarm } from '@/lib/alarm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { purgeExpired } from '@/lib/crm/purge';
import {
  addNote,
  assignPic,
  changeStage,
  completeFollowUp,
  addFollowUp,
  createProspect,
  decideProspectusCorrection,
  overrideLabel,
  setAssessment,
  updateDetails,
  recordProspectus,
  requestProspectusCorrection,
  requestPurge,
  setChecklistItem,
  setPhoneConsent,
  withdrawConsent,
  type Ctx,
  type NewProspect,
} from '@/lib/crm/service';
import { createDraft } from '@/lib/crm/draft-service';
import { importLegacy, previewLegacy, type LegacyApp } from '@/lib/crm/legacy';
import { markOnboarded } from '@/lib/crm/onboarded';
import { listProspects, summary } from '@/lib/crm/queries';
import { DEFAULT_POINTS } from '@/lib/crm/score';
import { setPoints, setThresholds } from '@/lib/crm/settings';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const A = randomUUID();
const B = randomUUID();
const ANNA = randomUUID();
const BUDI = randomUUID();
const NOW = new Date('2026-12-31T05:00:00Z'); // 31 Dec 2026, 12.00 WIB
const SHA = 'a'.repeat(64);
// The retention sweep reads the database's own clock, so rows are aged against the real now.
const month = (n: number) => new Date(Date.now() - n * 31 * 86_400_000);
const insertHandover = (client: PrismaClient, p: string, status: string, by: string, supersedes: string | null = null) =>
  withLegalEntities(client, [A], (tx) =>
    tx.$executeRawUnsafe(
      `INSERT INTO prospectus_handovers (id, prospect_id, legal_entity_id, handed_on, version_label, sha256, receipt_ref, status, recorded_by, supersedes_id)
       VALUES (gen_random_uuid(), '${p}', '${A}', '2026-12-02', 'v', '${SHA}', 'r', '${status}', '${by}', ${supersedes ? `'${supersedes}'` : 'NULL'})`,
    ),
  );

let db: FreshDatabase;
const ctx = (over: Partial<Ctx> = {}): Ctx => ({ db: db.app, legalEntityIds: [A], actor: ANNA, now: NOW, ...over });
const prospect = (phone: string, over: Partial<NewProspect> = {}): NewProspect => ({
  legalEntityId: A,
  fullName: 'Calon Satu',
  city: 'Bogor',
  source: 'FORM_WARALABA',
  phones: [{ number: phone }],
  ...over,
});
async function make(phone: string, over: Partial<NewProspect> = {}, c: Ctx = ctx()): Promise<string> {
  const r = await createProspect(c, prospect(phone, over));
  if (!('prospectId' in r)) throw new Error(`could not create: ${JSON.stringify(r)}`);
  return r.prospectId;
}
const count = (client: PrismaClient, table: string) =>
  client.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${table}`).then((r) => r[0]!.n);

describeDb('the AI-13a CRM on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities, lead_score_settings, lead_source_costs CASCADE');
  });

  describe('row level security', () => {
    it('shows an entity only its own prospects, and every child table likewise', async () => {
      const a = await make('081111111111');
      await make('082222222222', { legalEntityId: B }, ctx({ legalEntityIds: [B] }));
      await addNote(ctx(), a, 'catatan');
      const seen = (ids: string[]) =>
        withLegalEntities(db.app, ids, async (tx) => ({
          prospects: await tx.prospect.count(),
          phones: await tx.prospectPhone.count(),
          history: await tx.prospectHistory.count(),
          notes: await tx.prospectNote.count(),
        }));
      expect(await seen([A])).toEqual({ prospects: 1, phones: 1, history: 1, notes: 1 });
      expect(await seen([B])).toEqual({ prospects: 1, phones: 1, history: 1, notes: 0 });
      expect(await seen([A, B])).toMatchObject({ prospects: 2, phones: 2 });
      expect(await seen([randomUUID()])).toEqual({ prospects: 0, phones: 0, history: 0, notes: 0 });
      expect(await seen([])).toEqual({ prospects: 0, phones: 0, history: 0, notes: 0 });
    });

    it('shows nothing with no setting, even to the owning role', async () => {
      await make('081111111111');
      expect(await db.app.prospect.count()).toBe(0);
      expect(await db.owner.prospect.count()).toBe(0);
    });

    it('refuses a row, and a child row, for an entity outside the scope', async () => {
      const data = { fullName: 'X Y', city: 'Z', source: 'OTHER' as const, picAccountId: ANNA, createdBy: ANNA };
      await expect(withLegalEntities(db.app, [A], (tx) => tx.prospect.create({ data: { ...data, legalEntityId: B } }))).rejects.toThrow(
        /row-level security/,
      );
      const a = await make('081111111111');
      // A child naming A's prospect with B's entity id breaks the composite foreign key.
      await expect(
        withLegalEntities(db.app, [A, B], (tx) =>
          tx.prospectNote.create({ data: { prospectId: a, legalEntityId: B, body: 'x', byAccountId: ANNA } }),
        ),
      ).rejects.toThrow();
    });

    it('keeps the lead tables per entity and the thresholds sane', async () => {
      const set = (ids: string[], entity: string, hot: number, warm: number) =>
        withLegalEntities(db.app, ids, (tx) =>
          tx.leadScoreSettings.create({ data: { legalEntityId: entity, hotMin: hot, warmMin: warm, updatedBy: ANNA } }),
        );
      await set([A], A, 70, 40);
      await expect(set([A], B, 70, 40)).rejects.toThrow(/row-level security/);
      await expect(set([B], B, 40, 40)).rejects.toThrow(/lead_score_settings_range/);
      await expect(set([B], B, 101, 40)).rejects.toThrow(/lead_score_settings_range/);
      await expect(set([B], B, 70, -1)).rejects.toThrow(/lead_score_settings_range/);
      const cost = (weekStart: string, amountIdr = 1000) =>
        withLegalEntities(db.app, [A], (tx) =>
          tx.leadSourceCost.create({ data: { legalEntityId: A, weekStart, source: 'LEAD_ADS', amountIdr, enteredBy: ANNA } }),
        );
      await cost('2026-12-28'); // a Monday
      await expect(cost('2026-12-29')).rejects.toThrow(/lead_source_costs_shape/);
      await expect(cost('2026-12-21', -1)).rejects.toThrow(/lead_source_costs_shape/);
      await expect(cost('2026-12-28')).rejects.toThrow(/Unique/i);
      expect(await withLegalEntities(db.app, [B], (tx) => tx.leadSourceCost.count())).toBe(0);
    });

    it('keeps the registry out of the app role, and a prospect in its entity', async () => {
      const p = await make('081234567890');
      expect((await db.superuser.crmLegalEntity.findMany()).map((r) => r.legalEntityId)).toEqual([A]);
      await expect(db.app.$executeRawUnsafe('DELETE FROM crm_legal_entities')).rejects.toThrow(/permission denied/);
      await expect(db.app.$executeRawUnsafe('INSERT INTO crm_legal_entities VALUES (gen_random_uuid())')).rejects.toThrow(/permission denied/);
      await expect(
        withLegalEntities(db.app, [A, B], (tx) => tx.$executeRawUnsafe(`UPDATE prospects SET legal_entity_id = '${B}' WHERE id = '${p}'`)),
      ).rejects.toThrow(/never changes legal entity/);
      expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } })).toMatchObject({ legalEntityId: A });
    });

    it('lets the app role neither switch the policy off nor rewrite the history', async () => {
      await expect(db.app.$executeRawUnsafe('ALTER TABLE prospects DISABLE ROW LEVEL SECURITY')).rejects.toThrow(/owner/);
      await make('081111111111');
      await expect(
        withLegalEntities(db.app, [A], (tx) => tx.prospectHistory.updateMany({ data: { note: 'x' } })),
      ).rejects.toThrow(/permission denied/);
      await expect(withLegalEntities(db.app, [A], (tx) => tx.prospectHistory.deleteMany())).rejects.toThrow(/permission denied/);
    });
  });

  describe('dedupe by phone', () => {
    it('answers duplicateOf for any spelling of a number already held', async () => {
      const first = await make('0812-3456-7890');
      for (const spelling of ['+62 812 3456 7890', '6281234567890', '081234567890']) {
        expect(await createProspect(ctx(), prospect(spelling, { fullName: 'Lain Orang' }))).toEqual({ ok: false, duplicateOf: first });
      }
      // Any of a prospect's numbers counts.
      const two = await createProspect(ctx(), prospect('085555555555', { phones: [{ number: '085555555555' }, { number: '081234567890' }] }));
      expect(two).toEqual({ ok: false, duplicateOf: first });
      expect(await count(db.superuser, 'prospects')).toBe(1);
    });

    it('sees across the caller entities, and only those', async () => {
      const first = await make('081234567890');
      const both = ctx({ legalEntityIds: [A, B] });
      expect(await createProspect(both, prospect('081234567890', { legalEntityId: B }))).toEqual({ ok: false, duplicateOf: first });
      const onlyB = ctx({ legalEntityIds: [B] });
      expect(await createProspect(onlyB, prospect('081234567890', { legalEntityId: B }))).toMatchObject({ ok: true });
    });

    it('settles two creates at once with one prospect', async () => {
      const results = await Promise.all([make('081234567890').catch(() => null), createProspect(ctx(), prospect('081234567890'))]);
      expect(await count(db.superuser, 'prospects')).toBe(1);
      expect(results.length).toBe(2);
    });

    it('refuses a number that is not Indonesian mobile, and an entity the caller lacks', async () => {
      expect(await createProspect(ctx(), prospect('021-555'))).toEqual({ ok: false, error: 'PHONE_INVALID' });
      expect(await createProspect(ctx(), prospect('081234567890', { legalEntityId: B }))).toEqual({ ok: false, error: 'ENTITY_NOT_ALLOWED' });
    });
  });

  describe('the stage gate', () => {
    it('keeps a history row for every change, with who and what', async () => {
      const p = await make('081234567890');
      await assignPic(ctx(), p, BUDI, 'serah terima');
      expect(await changeStage(ctx(), p, { to: 'CONTACTED' })).toEqual({ ok: true });
      expect(await changeStage(ctx(), p, { to: 'NEW' })).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
      expect(await changeStage(ctx(), p, { to: 'NEW', note: 'salah catat' })).toEqual({ ok: true });
      await setChecklistItem(ctx(), p, 'KTP_NPWP', 'VERIFIED');
      // The clock is fixed here, so rows share their time: compare without the order.
      const rows = await withLegalEntities(db.app, [A], (tx) => tx.prospectHistory.findMany({ where: { prospectId: p } }));
      expect(rows.map((r) => [r.kind, r.fromValue, r.toValue]).sort()).toEqual(
        [
          ['STAGE', null, 'NEW'],
          ['PIC', ANNA, BUDI],
          ['STAGE', 'NEW', 'CONTACTED'],
          ['STAGE', 'CONTACTED', 'NEW'],
          ['CHECKLIST', 'KTP_NPWP:NOT_STARTED', 'KTP_NPWP:VERIFIED'],
        ].sort(),
      );
      expect(rows.every((r) => r.byAccountId === ANNA)).toBe(true);
    });

    it('needs the handover for PRESENTATION and the 14 days for WON', async () => {
      const p = await make('081234567890');
      expect(await changeStage(ctx(), p, { to: 'PRESENTATION' })).toEqual({ ok: false, error: 'PROSPECTUS_REQUIRED' });
      expect(await recordProspectus(ctx(), p, { handedOn: '2026-12-31', versionLabel: 'v1', sha256: SHA, receiptRef: 'WA-1' })).toMatchObject({ ok: true });
      // The stage IS "prospectus handed over": recording it moved the prospect there.
      expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } })).toMatchObject({ stage: 'PRESENTATION' });
      expect(await changeStage(ctx(), p, { to: 'PRESENTATION' })).toEqual({ ok: false, error: 'SAME_STAGE' });
      // handed on 31 Dec: 14 days is 14 Jan, and today is 31 Dec.
      expect(await changeStage(ctx(), p, { to: 'WON', agreementSignedOn: '2026-12-31' })).toEqual({
        ok: false,
        error: 'COOLING_OFF_NOT_MET',
        earliestOn: '2027-01-14',
      });
      expect(await changeStage(ctx({ now: new Date('2027-01-13T17:30:00Z') }), p, { to: 'WON', agreementSignedOn: '2027-01-13' })).toMatchObject({
        error: 'COOLING_OFF_NOT_MET',
      });
      // 14 Jan 00.30 WIB is still 13 Jan in UTC: the day is the WIB day.
      expect(await changeStage(ctx({ now: new Date('2027-01-13T17:30:00Z') }), p, { to: 'WON', agreementSignedOn: '2027-01-14' })).toEqual({ ok: true });
      const row = await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } });
      expect(row).toMatchObject({ stage: 'WON', agreementSignedOn: '2027-01-14' });
      const won = await db.superuser.prospectHistory.findFirstOrThrow({ where: { prospectId: p, toValue: 'WON' } });
      expect(won.note).toContain('2027-01-14');
      expect(await changeStage(ctx(), p, { to: 'NEW', note: 'x' })).toEqual({ ok: false, error: 'TERMINAL' });
    });

    it('stamps lost_at from the database clock when a prospect becomes LOST by any writer', async () => {
      const p = await make('081234567890');
      await withLegalEntities(db.app, [A], (tx) => tx.$executeRawUnsafe(`UPDATE prospects SET stage = 'LOST' WHERE id = '${p}'`));
      const row = await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } });
      expect(row.lostAt).not.toBeNull();
      expect(Math.abs(row.lostAt!.getTime() - Date.now())).toBeLessThan(60_000);
      // An explicit lost_at is kept.
      const q = await make('082222222222');
      await withLegalEntities(db.app, [A], (tx) => tx.$executeRawUnsafe(`UPDATE prospects SET stage = 'LOST', lost_at = '2026-01-01T00:00:00Z' WHERE id = '${q}'`));
      expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id: q } })).lostAt).toEqual(new Date('2026-01-01T00:00:00Z'));
    });

    it('stamps lost_at on a prospect inserted already LOST, too', async () => {
      const row = await withLegalEntities(db.app, [A], (tx) =>
        tx.prospect.create({ data: { legalEntityId: A, fullName: 'Lama Kalah', city: 'Bogor', source: 'OTHER', picAccountId: ANNA, createdBy: ANNA, stage: 'LOST' } }),
      );
      const stored = await db.superuser.prospect.findUniqueOrThrow({ where: { id: row.id } });
      expect(stored.lostAt).not.toBeNull();
      expect(Math.abs(stored.lostAt!.getTime() - Date.now())).toBeLessThan(60_000);
    });

    it('keeps the ladder: skips only among the early stages, recordProspectus moves into PRESENTATION', async () => {
      const p = await make('081234567890');
      expect(await changeStage(ctx(), p, { to: 'CONSULTATION' })).toEqual({ ok: true });
      expect(await changeStage(ctx(), p, { to: 'NEGOTIATION' })).toEqual({ ok: false, error: 'STAGE_ORDER' });
      expect(await changeStage(ctx(), p, { to: 'WON', agreementSignedOn: '2026-12-01' })).toEqual({ ok: false, error: 'STAGE_ORDER' });
      await recordProspectus(ctx(), p, { handedOn: '2026-12-01', versionLabel: 'v1', sha256: SHA, receiptRef: 'WA-1' });
      const moves = await db.superuser.prospectHistory.findMany({ where: { prospectId: p, kind: 'STAGE', toValue: 'PRESENTATION' } });
      expect(moves.map((r) => r.fromValue)).toEqual(['CONSULTATION']);
      // Back below PRESENTATION keeps the handover, so the way forward is changeStage.
      expect(await changeStage(ctx(), p, { to: 'QUALIFIED' })).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
      expect(await changeStage(ctx(), p, { to: 'QUALIFIED', note: 'tunda' })).toEqual({ ok: true });
      expect(await changeStage(ctx(), p, { to: 'NEGOTIATION' })).toEqual({ ok: false, error: 'STAGE_ORDER' });
      expect(await changeStage(ctx(), p, { to: 'PRESENTATION' })).toEqual({ ok: true });
      expect(await changeStage(ctx(), p, { to: 'NEGOTIATION' })).toEqual({ ok: true });
      expect(await changeStage(ctx(), p, { to: 'WON', agreementSignedOn: '2026-12-15' })).toEqual({ ok: true });
    });

    it('refuses bad input with INVALID, never a database error', async () => {
      const p = await make('081234567890');
      expect(await changeStage(ctx(), 'nope', { to: 'CONTACTED' })).toEqual({ ok: false, error: 'INVALID' });
      expect(await changeStage(ctx(), p, { to: 'CONTACTED', note: 'x'.repeat(2001) })).toEqual({ ok: false, error: 'INVALID' });
      expect(await changeStage(ctx(), p, { to: 'LOST', lostReason: 'x'.repeat(2001) })).toEqual({ ok: false, error: 'INVALID' });
      expect(await assignPic(ctx(), p, 'not-a-uuid')).toEqual({ ok: false, error: 'INVALID' });
      expect(await addFollowUp(ctx(), p, { dueAt: NOW, assignedTo: 'x' })).toEqual({ ok: false, error: 'INVALID' });
      expect(await createProspect(ctx(), prospect('081234567891', { fullName: 'x'.repeat(121) }))).toEqual({ ok: false, error: 'INVALID' });
      expect(await createProspect(ctx(), prospect('081234567891', { city: 'x'.repeat(81) }))).toEqual({ ok: false, error: 'INVALID' });
      expect(await createProspect(ctx(), prospect('081234567891', { packageInterest: 'x'.repeat(61) }))).toEqual({ ok: false, error: 'INVALID' });
      expect(await createProspect(ctx(), prospect('081234567891', { picAccountId: 'x' }))).toEqual({ ok: false, error: 'INVALID' });
      // The limits are the database's too.
      await expect(db.superuser.$executeRawUnsafe(`UPDATE prospects SET city = '${'x'.repeat(81)}'`)).rejects.toThrow(/prospects_shape/);
      expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } })).toMatchObject({ stage: 'NEW' });
    });

    it('goes to LOST only with a reason, and not into ONBOARDING by hand', async () => {
      const p = await make('081234567890');
      expect(await changeStage(ctx(), p, { to: 'LOST' })).toEqual({ ok: false, error: 'LOST_REASON_REQUIRED' });
      expect(await changeStage(ctx(), p, { to: 'ONBOARDING' })).toEqual({ ok: false, error: 'ONBOARDING_SYSTEM_ONLY' });
      expect(await changeStage(ctx(), p, { to: 'LOST', lostReason: 'modal kurang' })).toEqual({ ok: true });
      expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } })).toMatchObject({ stage: 'LOST', lostAt: NOW });
    });

    it('does not find a prospect of another entity', async () => {
      const p = await make('081234567890');
      const other = ctx({ legalEntityIds: [B] });
      expect(await changeStage(other, p, { to: 'CONTACTED' })).toEqual({ ok: false, error: 'NOT_FOUND' });
      expect(await addNote(other, p, 'x')).toEqual({ ok: false, error: 'NOT_FOUND' });
      expect(await requestPurge(other, p)).toEqual({ ok: false, error: 'NOT_FOUND' });
    });
  });

  describe('the locked prospectus date', () => {
    const handover = { handedOn: '2026-12-01', versionLabel: 'v1', sha256: SHA, receiptRef: 'WA-1' };

    it('is corrected only by a new row that a different account approves', async () => {
      const p = await make('081234567890');
      await recordProspectus(ctx(), p, handover);
      expect(await recordProspectus(ctx(), p, handover)).toEqual({ ok: false, error: 'PROSPECTUS_EXISTS' });
      const asked = await requestProspectusCorrection(ctx(), p, { ...handover, handedOn: '2026-12-10', receiptRef: 'WA-2' });
      if (!('handoverId' in asked)) throw new Error('no correction');
      expect(await requestProspectusCorrection(ctx(), p, handover)).toEqual({ ok: false, error: 'CORRECTION_PENDING' });
      // The one who asked cannot approve it.
      expect(await decideProspectusCorrection(ctx(), asked.handoverId, true)).toEqual({ ok: false, error: 'SAME_PERSON' });
      expect((await db.superuser.prospectusHandover.findMany({ orderBy: { handedOn: 'asc' } })).map((r) => r.status)).toEqual(['ACTIVE', 'PENDING_CORRECTION']);
      // The old date still gates the stage while the correction waits.
      expect(await decideProspectusCorrection(ctx({ actor: BUDI }), asked.handoverId, true)).toEqual({ ok: true });
      const rows = await db.superuser.prospectusHandover.findMany({ orderBy: { handedOn: 'asc' } });
      expect(rows.map((r) => [r.handedOn, r.status])).toEqual([
        ['2026-12-01', 'SUPERSEDED'],
        ['2026-12-10', 'ACTIVE'],
      ]);
      expect(rows[1]).toMatchObject({ approvedBy: BUDI, supersedesId: rows[0]!.id, recordedBy: ANNA });
      expect(await decideProspectusCorrection(ctx({ actor: BUDI }), asked.handoverId, true)).toEqual({ ok: false, error: 'NOT_PENDING' });
    });

    it('can be refused, and then asked again', async () => {
      const p = await make('081234567890');
      await recordProspectus(ctx(), p, handover);
      const asked = await requestProspectusCorrection(ctx(), p, { ...handover, handedOn: '2026-12-10' });
      if (!('handoverId' in asked)) throw new Error('no correction');
      expect(await decideProspectusCorrection(ctx({ actor: BUDI }), asked.handoverId, false)).toEqual({ ok: true });
      expect((await db.superuser.prospectusHandover.findMany({ orderBy: { handedOn: 'asc' } })).map((r) => r.status)).toEqual(['ACTIVE', 'REJECTED']);
      expect(await requestProspectusCorrection(ctx(), p, { ...handover, handedOn: '2026-12-11' })).toMatchObject({ ok: true });
    });

    it('has one ACTIVE and one PENDING_CORRECTION row at most, and a decision carries who and when', async () => {
      const p = await make('081234567890');
      await recordProspectus(ctx(), p, handover);
      await expect(insertHandover(db.app, p, 'ACTIVE', ANNA)).rejects.toThrow(/at most one ACTIVE/);
      const active = await db.superuser.prospectusHandover.findFirstOrThrow({ where: { prospectId: p, status: 'ACTIVE' } });
      await expect(insertHandover(db.app, p, 'PENDING_CORRECTION', ANNA)).rejects.toThrow(/must name the active handover/);
      await insertHandover(db.app, p, 'PENDING_CORRECTION', ANNA, active.id);
      await expect(insertHandover(db.app, p, 'PENDING_CORRECTION', BUDI, active.id)).rejects.toThrow(/at most one PENDING_CORRECTION/);
      await expect(insertHandover(db.app, p, 'SUPERSEDED', BUDI)).rejects.toThrow(/starts ACTIVE or PENDING_CORRECTION/);
      const decide = (status: string, set = '') =>
        withLegalEntities(db.app, [A], (tx) => tx.$executeRawUnsafe(`UPDATE prospectus_handovers SET status = '${status}'${set} WHERE status = 'PENDING_CORRECTION'`));
      await expect(decide('REJECTED')).rejects.toThrow(/who approved it and when/);
      await expect(decide('ACTIVE', `, approved_by = '${BUDI}'`)).rejects.toThrow(/who approved it and when/);
      // With who and when, but the old row still ACTIVE: a second ACTIVE is refused.
      await expect(decide('ACTIVE', `, approved_by = '${BUDI}', approved_at = now()`)).rejects.toThrow(/one active prospectus handover/);
      await decide('REJECTED', `, approved_by = '${BUDI}', approved_at = now()`);
      expect((await db.superuser.prospectusHandover.findMany({ orderBy: { handedOn: 'asc' } })).map((r) => r.status)).toEqual(['ACTIVE', 'REJECTED']);
    });

    it('cannot be bypassed with raw statements: supersede and re-insert', async () => {
      const p = await make('081234567890');
      await recordProspectus(ctx(), p, handover);
      const active = await db.superuser.prospectusHandover.findFirstOrThrow({ where: { prospectId: p, status: 'ACTIVE' } });
      const raw = (sql: string) => withLegalEntities(db.app, [A], (tx) => tx.$executeRawUnsafe(sql));
      // No correction waits, so the ACTIVE row cannot be superseded, and a second ACTIVE cannot come in.
      await expect(raw(`UPDATE prospectus_handovers SET status = 'SUPERSEDED' WHERE id = '${active.id}'`)).rejects.toThrow(/only by a pending correction/);
      await expect(insertHandover(db.app, p, 'ACTIVE', ANNA)).rejects.toThrow(/at most one ACTIVE/);
      // Someone else's PENDING row (another prospect's ACTIVE row) cannot be used either.
      const other = await make('082222222222');
      await recordProspectus(ctx(), other, handover);
      const otherActive = await db.superuser.prospectusHandover.findFirstOrThrow({ where: { prospectId: other, status: 'ACTIVE' } });
      await expect(insertHandover(db.app, p, 'PENDING_CORRECTION', ANNA, otherActive.id)).rejects.toThrow(/must name the active handover/);
      expect((await db.superuser.prospectusHandover.findMany({ where: { prospectId: p } })).map((r) => [r.handedOn, r.status])).toEqual([['2026-12-01', 'ACTIVE']]);
    });

    it('after an approved correction, a new ACTIVE row still cannot be inserted, and the next correction works', async () => {
      const p = await make('081234567890');
      await recordProspectus(ctx(), p, handover);
      const first = await requestProspectusCorrection(ctx(), p, { ...handover, handedOn: '2026-12-10' });
      if (!('handoverId' in first)) throw new Error('no correction');
      expect(await decideProspectusCorrection(ctx({ actor: BUDI }), first.handoverId, true)).toEqual({ ok: true });
      await expect(insertHandover(db.app, p, 'ACTIVE', ANNA)).rejects.toThrow(/at most one ACTIVE/);
      const second = await requestProspectusCorrection(ctx(), p, { ...handover, handedOn: '2026-12-12' });
      if (!('handoverId' in second)) throw new Error('no second correction');
      expect(await decideProspectusCorrection(ctx({ actor: BUDI }), second.handoverId, true)).toEqual({ ok: true });
      expect((await db.superuser.prospectusHandover.findMany({ orderBy: { handedOn: 'asc' } })).map((r) => r.status)).toEqual(['SUPERSEDED', 'SUPERSEDED', 'ACTIVE']);
    });

    it('answers HANDOVER_STATE, not an exception, when the row a correction replaces was superseded behind its back', async () => {
      const p = await make('081234567890');
      await recordProspectus(ctx(), p, handover);
      const asked = await requestProspectusCorrection(ctx(), p, { ...handover, handedOn: '2026-12-10' });
      if (!('handoverId' in asked)) throw new Error('no correction');
      // A raw statement is allowed to supersede it while the correction waits (the trigger checks that).
      await withLegalEntities(db.app, [A], (tx) => tx.$executeRawUnsafe(`UPDATE prospectus_handovers SET status = 'SUPERSEDED' WHERE status = 'ACTIVE'`));
      expect(await decideProspectusCorrection(ctx({ actor: BUDI }), asked.handoverId, false)).toEqual({ ok: false, error: 'HANDOVER_STATE' });
      expect((await db.superuser.prospectusHandover.findMany({ orderBy: { handedOn: 'asc' } })).map((r) => r.status)).toEqual(['SUPERSEDED', 'PENDING_CORRECTION']);
      // Approving it still lands the new date.
      expect(await decideProspectusCorrection(ctx({ actor: BUDI }), asked.handoverId, true)).toEqual({ ok: true });
    });

    it('is never deleted by the app role, and still goes with its prospect', async () => {
      const p = await make('081234567890');
      await recordProspectus(ctx(), p, handover);
      await expect(withLegalEntities(db.app, [A], (tx) => tx.prospectusHandover.deleteMany())).rejects.toThrow(/permission denied/);
      expect(await requestPurge(ctx(), p)).toEqual({ ok: true });
      expect(await count(db.superuser, 'prospectus_handovers')).toBe(0);
    });

    it('is locked in the database too: only the status moves, and not every way', async () => {
      const p = await make('081234567890');
      await recordProspectus(ctx(), p, handover);
      const edit = (sql: string) => withLegalEntities(db.app, [A], (tx) => tx.$executeRawUnsafe(sql));
      await expect(edit(`UPDATE prospectus_handovers SET handed_on = '2026-12-02'`)).rejects.toThrow(/locked/);
      await expect(edit(`UPDATE prospectus_handovers SET sha256 = '${'b'.repeat(64)}'`)).rejects.toThrow(/locked/);
      await expect(edit(`UPDATE prospectus_handovers SET status = 'REJECTED'`)).rejects.toThrow(/cannot go from/);
      // Whoever recorded a row cannot be the one who approved it.
      await expect(edit(`UPDATE prospectus_handovers SET approved_by = recorded_by`)).rejects.toThrow(/prospectus_handovers_shape/);
    });
  });

  describe('consent, follow-ups and purge on request', () => {
    it('writes consent history and keeps the next follow-up on the prospect', async () => {
      const p = await make('081234567890');
      const phone = await db.superuser.prospectPhone.findFirstOrThrow({ where: { prospectId: p } });
      expect(await setPhoneConsent(ctx(), phone.id, { source: 'FORM', version: 'v1' })).toEqual({ ok: true });
      expect(await withdrawConsent(ctx(), phone.id)).toEqual({ ok: true });
      expect(await db.superuser.prospectPhone.findUniqueOrThrow({ where: { id: phone.id } })).toMatchObject({ consent: false, withdrawnAt: NOW });
      const kinds = await db.superuser.prospectHistory.findMany({ where: { prospectId: p, kind: 'CONSENT' } });
      expect(kinds.map((r) => [r.fromValue, r.toValue]).sort()).toEqual([['GIVEN', 'WITHDRAWN'], ['NONE', 'GIVEN']]);

      const soon = await addFollowUp(ctx(), p, { dueAt: new Date('2027-01-05T02:00:00Z') });
      await addFollowUp(ctx(), p, { dueAt: new Date('2027-01-09T02:00:00Z') });
      if (!('followUpId' in soon)) throw new Error('no follow-up');
      expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } })).nextFollowUpAt).toEqual(new Date('2027-01-05T02:00:00Z'));
      await completeFollowUp(ctx(), soon.followUpId);
      expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } })).nextFollowUpAt).toEqual(new Date('2027-01-09T02:00:00Z'));
    });

    it('writes a consent row for every phone created with consent, and withdraws once', async () => {
      const p = await make('081234567890', { phones: [{ number: '081234567890', consent: { source: 'FORM', version: 'v1' } }, { number: '081234567891' }] });
      const rows = await db.superuser.prospectHistory.findMany({ where: { prospectId: p, kind: 'CONSENT' } });
      expect(rows.map((r) => [r.fromValue, r.toValue])).toEqual([['NONE', 'GIVEN']]);
      const phone = await db.superuser.prospectPhone.findFirstOrThrow({ where: { prospectId: p, consent: true } });
      expect(await withdrawConsent(ctx(), phone.id)).toEqual({ ok: true });
      expect(await withdrawConsent(ctx(), phone.id)).toEqual({ ok: false, error: 'NO_ACTIVE_CONSENT' });
      expect(await db.superuser.prospectHistory.count({ where: { prospectId: p, kind: 'CONSENT' } })).toBe(2);
      expect(await withdrawConsent(ctx(), 'nope')).toEqual({ ok: false, error: 'INVALID' });
    });

    it('refuses to purge a WON or onboarded prospect on request', async () => {
      const p = await make('081234567890');
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = 'WON' WHERE id = '${p}'`);
      expect(await requestPurge(ctx(), p)).toEqual({ ok: false, error: 'PROSPECT_SIGNED' });
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = 'ONBOARDING' WHERE id = '${p}'`);
      expect(await requestPurge(ctx(), p)).toEqual({ ok: false, error: 'PROSPECT_SIGNED' });
      expect(await count(db.superuser, 'prospects')).toBe(1);
    });

    it('deletes the prospect and all its children at once', async () => {
      const p = await make('081234567890');
      const keep = await make('082222222222');
      await addNote(ctx(), p, 'catatan');
      await recordProspectus(ctx(), p, { handedOn: '2026-12-01', versionLabel: 'v1', sha256: SHA, receiptRef: 'WA-1' });
      await setChecklistItem(ctx(), p, 'FIELD_SURVEY', 'SUBMITTED');
      await addFollowUp(ctx(), p, { dueAt: NOW });
      await assignPic(ctx(), p, BUDI);
      expect(await requestPurge(ctx(), p)).toEqual({ ok: true });
      for (const table of ['prospects', 'prospect_phones', 'prospect_history']) expect(await count(db.superuser, table), table).toBe(1);
      for (const table of ['prospect_notes', 'prospectus_handovers', 'prospect_checklist', 'prospect_follow_ups']) expect(await count(db.superuser, table), table).toBe(0);
      expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id: keep } })).toBeTruthy();
    });
  });

  describe('the retention sweep (D8)', () => {
    const age = (id: string, set: string) => db.superuser.$executeRawUnsafe(`UPDATE prospects SET ${set} WHERE id = '${id}'`);
    // An inbound WhatsApp from this number `months` ago (wa_contacts keeps the digits without the plus): the contact row and one message.
    const heard = async (local: string, months: number, direction: 'IN' | 'OUT' = 'IN', entity = A) => {
      const phone = `62${local.slice(1)}`;
      const at = month(months);
      const contact = await db.superuser.waContact.upsert({
        where: { legalEntityId_phone: { legalEntityId: entity, phone } },
        create: { legalEntityId: entity, phone, ...(direction === 'IN' ? { lastInboundAt: at } : {}) },
        update: direction === 'IN' ? { lastInboundAt: at } : {},
      });
      const conv = (await db.superuser.waConversation.findFirst({ where: { contactId: contact.id } })) ?? (await db.superuser.waConversation.create({ data: { legalEntityId: entity, contactId: contact.id, windowUntil: at } }));
      await db.superuser.waMessage.create({
        data: { legalEntityId: entity, conversationId: conv.id, direction, sender: direction === 'IN' ? 'CUSTOMER' : 'CS', kind: 'TEXT', status: direction === 'IN' ? 'RECEIVED' : 'SENT', monthKey: '2026-12', createdAt: at },
      });
    };
    const seed = async (entity: string, phone: string, consented: boolean) => {
      const id = await make(phone, { legalEntityId: entity, phones: [{ number: phone, consent: consented ? { source: 'FORM', version: 'v1' } : undefined }] }, ctx({ legalEntityIds: [entity] }));
      return id;
    };

    it('deletes what expired in every entity, children too, and nothing else', async () => {
      const lostOld = await seed(A, '081000000001', true);
      const lostNew = await seed(A, '081000000002', true);
      const noConsentOld = await seed(B, '081000000003', false);
      const consentedOld = await seed(B, '081000000004', true);
      const consentedHeard = await seed(B, '081000000007', true);
      const wonOld = await seed(B, '081000000005', false);
      const noConsentNew = await seed(A, '081000000006', false);
      await age(lostOld, `stage = 'LOST', lost_at = '${month(13).toISOString()}', created_at = '${month(14).toISOString()}'`);
      await age(lostNew, `stage = 'LOST', lost_at = '${month(11).toISOString()}', created_at = '${month(14).toISOString()}'`);
      await age(noConsentOld, `created_at = '${month(13).toISOString()}'`);
      await age(consentedOld, `created_at = '${month(13).toISOString()}'`);
      await age(consentedHeard, `created_at = '${month(13).toISOString()}'`);
      await heard('081000000007', 3, 'IN', B);
      await age(wonOld, `stage = 'WON', created_at = '${month(13).toISOString()}'`);
      await age(noConsentNew, `created_at = '${month(11).toISOString()}'`);
      await db.superuser.prospectNote.create({ data: { prospectId: lostOld, legalEntityId: A, body: 'x', byAccountId: ANNA } });

      expect(await purgeExpired(db.app)).toBe(3); // consentedOld goes too: consent alone no longer keeps a silent prospect
      const left = (await db.superuser.prospect.findMany({ select: { id: true } })).map((r) => r.id).sort();
      expect(left).toEqual([lostNew, consentedHeard, wonOld, noConsentNew].sort());
      expect(await count(db.superuser, 'prospect_notes')).toBe(0);
      expect(await count(db.superuser, 'prospect_phones')).toBe(4);
      expect(await purgeExpired(db.app)).toBe(0);
    });

    it('does not count a withdrawn consent as consent, and leaves the caller setting as it found it', async () => {
      const id = await seed(A, '081000000001', true);
      await db.superuser.$executeRawUnsafe(`UPDATE prospect_phones SET withdrawn_at = now()`);
      await age(id, `created_at = '${month(13).toISOString()}'`);
      const setting = await withLegalEntities(db.app, [B], async (tx) => {
        await purgeExpired(tx as unknown as PrismaClient);
        return tx.$queryRaw<{ s: string }[]>`SELECT current_setting('app.legal_entity_ids', true) AS s`;
      });
      expect(setting[0]!.s).toBe(B);
      expect(await count(db.superuser, 'prospects')).toBe(0);
    });

    it('uses updated_at for a LOST prospect with no lost_at, and keeps a consented lead that is heard from', async () => {
      const lost = await seed(A, '081000000001', true);
      const consented = await seed(A, '081000000002', true);
      await age(lost, `stage = 'LOST'`);
      // lost_at is filled by the database when a prospect becomes LOST: clear it without touching stage.
      await age(lost, `lost_at = NULL, updated_at = '${month(13).toISOString()}'`);
      await age(consented, `created_at = '${month(60).toISOString()}'`);
      await heard('081000000002', 1);
      expect(await purgeExpired(db.app)).toBe(1);
      expect((await db.superuser.prospect.findMany()).map((r) => r.id)).toEqual([consented]);
    });

    it('run by the app role scoped to one entity, still sweeps every entity, and only what expired', async () => {
      const aOld = await seed(A, '081000000001', false);
      const bOld = await seed(B, '081000000002', false);
      const bNew = await seed(B, '081000000003', false);
      await age(aOld, `created_at = '${month(13).toISOString()}'`);
      await age(bOld, `created_at = '${month(13).toISOString()}'`);
      const removed = await withLegalEntities(db.app, [A], (tx) => purgeExpired(tx as unknown as PrismaClient));
      expect(removed).toBe(2);
      expect((await db.superuser.prospect.findMany()).map((r) => r.id)).toEqual([bNew]);
    });

    describe('no news for 12 months (4 Dec 2026)', () => {
      const old = (id: string, months = 24) => age(id, `created_at = '${month(months).toISOString()}'`);
      beforeEach(() => db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts CASCADE'));
      const alive = async (id: string) => (await db.superuser.prospect.count({ where: { id } })) === 1;

      it('deletes a consented prospect whose last inbound WhatsApp is 13 months old, keeps one heard from 11 months ago', async () => {
        const stale = await seed(A, '081000000001', true);
        const fresh = await seed(A, '081000000002', true);
        await old(stale);
        await old(fresh);
        await heard('081000000001', 13);
        await heard('081000000002', 11);
        expect(await purgeExpired(db.app)).toBe(1);
        expect(await alive(stale)).toBe(false);
        expect(await alive(fresh)).toBe(true);
      });

      it('reads the inbound message rows too, when the contact has no last_inbound_at', async () => {
        const id = await seed(A, '081000000001', true);
        await old(id);
        await heard('081000000001', 2);
        await db.superuser.$executeRawUnsafe(`UPDATE wa_contacts SET last_inbound_at = NULL`);
        expect(await purgeExpired(db.app)).toBe(0);
        expect(await alive(id)).toBe(true);
      });

      it('does not let outbound messages, notes, follow-ups, updated_at or a staff-recorded consent keep a silent prospect', async () => {
        const id = await seed(A, '081000000001', true);
        await old(id);
        await heard('081000000001', 1, 'OUT');
        await addNote(ctx(), id, 'sudah dihubungi');
        await addFollowUp(ctx(), id, { dueAt: NOW });
        await setPhoneConsent(ctx({ now: new Date() }), (await db.superuser.prospectPhone.findFirstOrThrow({ where: { prospectId: id } })).id, { source: 'FORM', version: 'v2' });
        await db.superuser.$executeRawUnsafe(`UPDATE prospects SET updated_at = now() WHERE id = '${id}'`);
        expect(await purgeExpired(db.app)).toBe(1);
        expect(await alive(id)).toBe(false);
      });

      it('keeps a prospect with a Meta lead, a repeat form or a link booking in the last 12 months, not a staff-written history row', async () => {
        const meta = await seed(A, '081000000001', true);
        const form = await seed(A, '081000000002', true);
        const booked = await seed(A, '081000000003', true);
        const staffEdit = await seed(A, '081000000004', true);
        for (const id of [meta, form, booked, staffEdit]) await old(id);
        await db.superuser.metaLead.create({ data: { leadgenId: randomUUID(), legalEntityId: A, pageId: 'p', formId: 'f', state: 'DUPLICATE', prospectId: meta, createdAt: month(3) } });
        await db.superuser.prospectHistory.create({ data: { prospectId: form, legalEntityId: A, kind: 'DETAILS', note: 'formulir dikirim lagi', byAccountId: null, at: month(3) } });
        await db.superuser.prospectHistory.create({ data: { prospectId: staffEdit, legalEntityId: A, kind: 'DETAILS', note: 'formulir dikirim lagi', byAccountId: ANNA, at: month(3) } });
        const slot = await db.superuser.salesSlot.create({ data: { legalEntityId: A, accountId: ANNA, startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 88_000_000), createdBy: ANNA } });
        await db.superuser.salesBooking.create({ data: { legalEntityId: A, slotId: slot.id, prospectId: booked, channel: 'LINK', createdAt: month(3) } });
        expect(await purgeExpired(db.app)).toBe(1);
        expect(await alive(meta)).toBe(true);
        expect(await alive(form)).toBe(true);
        expect(await alive(booked)).toBe(true);
        expect(await alive(staffEdit)).toBe(false);
      });

      it('keeps a prospect with two phones when only the second number was heard from', async () => {
        const id = await make('081000000001', { phones: [{ number: '081000000001', consent: { source: 'FORM', version: 'v1' } }, { number: '081000000002' }] });
        await old(id);
        await heard('081000000002', 1);
        expect(await purgeExpired(db.app)).toBe(0);
        expect(await alive(id)).toBe(true);
      });

      it('keeps a prospect created 11 months ago, and never touches WON or ONBOARDING however old', async () => {
        const young = await seed(A, '081000000001', true);
        const won = await seed(A, '081000000002', true);
        const onboarding = await seed(A, '081000000003', true);
        await old(young, 11);
        await age(won, `stage = 'WON', created_at = '${month(40).toISOString()}'`);
        await age(onboarding, `stage = 'ONBOARDING', created_at = '${month(40).toISOString()}'`);
        expect(await purgeExpired(db.app)).toBe(0);
      });

      it("counts a WhatsApp contact only inside its own entity", async () => {
        const inA = await seed(A, '081000000001', true);
        const inB = await seed(B, '081000000002', true);
        await old(inA);
        await old(inB);
        await heard('081000000002', 1, 'IN', A); // B's prospect's number, heard on A's side: not B's news
        expect(await purgeExpired(db.app)).toBe(2);
        expect(await alive(inA)).toBe(false);
        expect(await alive(inB)).toBe(false);
      });

      it("one entity's fresh contact keeps its own prospect and deletes nothing of the other's besides what expired", async () => {
        const inB = await seed(B, '081000000003', true);
        const inA = await seed(A, '081000000004', true);
        await old(inB);
        await old(inA);
        await heard('081000000003', 1, 'IN', B);
        expect(await purgeExpired(db.app)).toBe(1);
        expect(await alive(inB)).toBe(true);
        expect(await alive(inA)).toBe(false);
      });
    });

    it('takes no date from its caller, and is not open to PUBLIC', async () => {
      await expect(db.app.$queryRawUnsafe(`SELECT crm_purge_expired('2100-01-01'::timestamptz)`)).rejects.toThrow(/does not exist|crm_purge_expired/);
      const [acl] = await db.superuser.$queryRaw<{ acl: string }[]>`SELECT coalesce(proacl::text, '') AS acl FROM pg_proc WHERE proname = 'crm_purge_expired'`;
      expect(acl!.acl).not.toMatch(/(^|[{,])=X/);
      expect(acl!.acl).toContain('ai_test_app=X');
    });

    it('gives the app role no way to read across entities with it', async () => {
      await seed(A, '081000000001', true);
      expect(await db.app.prospect.count()).toBe(0);
      expect(await purgeExpired(db.app)).toBe(0);
      expect(await db.app.prospect.count()).toBe(0);
    });
  });

  describe('the score (AI-13c)', () => {
    const scored = (id: string) => db.superuser.prospect.findUniqueOrThrow({ where: { id } });
    const lead = { capitalRange: 'R100_250M', locationOwnership: 'OWNED', startPlan: 'WITHIN_1M' } as const; // 10 + 20 + 20
    const both = () => ctx({ legalEntityIds: [A, B] });
    const edited = (modal: Record<string, number>) => ({ ...structuredClone(DEFAULT_POINTS), modal: { ...DEFAULT_POINTS.modal, ...modal } });

    it('scores a new calon mitra at once, with the factors it came from', async () => {
      const p = await scored(await make('081234567890', lead));
      expect(p).toMatchObject({ scoreValue: 50, scoreLabel: 'WARM', seriousness: 'NOT_ASSESSED', responsiveness: 'NOT_ASSESSED' });
      expect(p.scoredAt).toEqual(NOW);
      expect((p.scoreFactors as { key: string; points: number }[]).map((f) => [f.key, f.points])).toEqual([['modal', 10], ['lokasi', 20], ['keseriusan', 0], ['waktu', 20], ['respons', 0]]);
    });

    it('rescores when Sales assesses, and when the thresholds of the entity move around the score', async () => {
      const id = await make('081234567890', lead);
      expect(await setAssessment(ctx(), id, { seriousness: 'HIGH', responsiveness: 'SLOW' })).toEqual({ ok: true });
      expect(await scored(id)).toMatchObject({ scoreValue: 80, scoreLabel: 'HOT' });
      await setAssessment(ctx(), id, { seriousness: 'MEDIUM', responsiveness: 'NOT_ASSESSED' });
      expect(await scored(id)).toMatchObject({ scoreValue: 60, scoreLabel: 'WARM' });
      const edge = (hot: number, warm: number) => setThresholds(ctx(), { legalEntityId: A, hotMin: hot, warmMin: warm });
      await edge(60, 40);
      expect((await scored(id)).scoreLabel).toBe('HOT');
      await edge(61, 60);
      expect((await scored(id)).scoreLabel).toBe('WARM');
      await edge(90, 61);
      expect((await scored(id)).scoreLabel).toBe('COLD');
    });

    it('recomputes the whole entity when thresholds or points change, and no other entity, without history rows', async () => {
      const a1 = await make('081111111111', lead); // 50
      const a2 = await make('082222222222', { capitalRange: 'OVER_1B', locationOwnership: 'OWNED', startPlan: 'WITHIN_1M' }); // 60
      const b1 = await make('083333333333', { ...lead, legalEntityId: B }, both()); // 50
      const history = await count(db.superuser, 'prospect_history');
      expect(await setThresholds(both(), { legalEntityId: A, hotMin: 55, warmMin: 20 })).toEqual({ ok: true });
      expect([(await scored(a1)).scoreLabel, (await scored(a2)).scoreLabel, (await scored(b1)).scoreLabel]).toEqual(['WARM', 'HOT', 'WARM']);
      expect(await setPoints(both(), { legalEntityId: A, points: edited({ R100_250M: 20, OVER_1B: 0 }) })).toEqual({ ok: true });
      expect([(await scored(a1)).scoreValue, (await scored(a2)).scoreValue, (await scored(b1)).scoreValue]).toEqual([60, 40, 50]);
      expect((await scored(a1)).scoreLabel).toBe('HOT');
      expect(await db.superuser.leadScoreSettings.findUniqueOrThrow({ where: { legalEntityId: A } })).toMatchObject({ hotMin: 55, warmMin: 20 });
      expect(await count(db.superuser, 'prospect_history')).toBe(history);
      // Back to the defaults: the table is gone from the row and the first scores are back.
      expect(await setPoints(both(), { legalEntityId: A, points: null })).toEqual({ ok: true });
      expect((await db.superuser.leadScoreSettings.findUniqueOrThrow({ where: { legalEntityId: A } })).points).toBeNull();
      expect([(await scored(a1)).scoreValue, (await scored(a2)).scoreValue]).toEqual([50, 60]);
    });

    it('refuses a table that is not whole, and thresholds that are not ordered, changing nothing', async () => {
      const id = await make('081234567890', lead);
      expect(await setPoints(ctx(), { legalEntityId: A, points: edited({ OVER_1B: 21 }) })).toEqual({ ok: false, error: 'POINTS_INVALID' });
      const missing = structuredClone(DEFAULT_POINTS) as Record<string, unknown>;
      delete missing.respons;
      expect(await setPoints(ctx(), { legalEntityId: A, points: missing as never })).toEqual({ ok: false, error: 'POINTS_INVALID' });
      expect(await setThresholds(ctx(), { legalEntityId: A, hotMin: 40, warmMin: 40 })).toEqual({ ok: false, error: 'INVALID' });
      expect(await setPoints(ctx(), { legalEntityId: B, points: null })).toEqual({ ok: false, error: 'ENTITY_NOT_ALLOWED' });
      expect(await count(db.superuser, 'lead_score_settings')).toBe(0);
      expect((await scored(id)).scoreValue).toBe(50);
    });

    it('reads a table with a missing option as its default', async () => {
      const id = await make('081234567890', lead);
      await db.superuser.$executeRawUnsafe(
        `INSERT INTO lead_score_settings (legal_entity_id, hot_min, warm_min, updated_by, points) VALUES ('${A}', 70, 40, '${ANNA}', '{"modal":{"R100_250M":19}}')`,
      );
      await setAssessment(ctx(), id, { seriousness: 'NOT_ASSESSED', responsiveness: 'NOT_ASSESSED' });
      expect((await scored(id)).scoreValue).toBe(19 + 20 + 20);
    });

    it('rescores 1,000 prospects of one entity in batches, in one transaction', { timeout: 60_000 }, async () => {
      await db.superuser.$executeRawUnsafe(
        `INSERT INTO prospects (id, legal_entity_id, full_name, city, source, pic_account_id, created_by, capital_range, location_ownership, start_plan, updated_at)
         SELECT gen_random_uuid(), '${A}', 'Calon ' || g, 'Bogor', 'OTHER', '${ANNA}', '${ANNA}', 'OVER_1B', 'OWNED', 'WITHIN_1M', now() FROM generate_series(1, 1000) g`,
      );
      expect(await count(db.superuser, 'prospects')).toBe(1000);
      expect(await setPoints(ctx(), { legalEntityId: A, points: edited({ OVER_1B: 3 }) })).toEqual({ ok: true });
      const rows = await db.superuser.$queryRaw<{ n: number; v: number; l: string }[]>`SELECT count(*)::int AS n, min(score_value)::int AS v, min(score_label::text) AS l FROM prospects WHERE score_value IS NOT NULL`;
      expect(rows[0]).toEqual({ n: 1000, v: 43, l: 'WARM' });
      // A second save of the same table changes nothing.
      expect(await setPoints(ctx(), { legalEntityId: A, points: edited({ OVER_1B: 3 }) })).toEqual({ ok: true });
      expect((await db.superuser.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM prospects WHERE score_value = 43`)[0]!.n).toBe(1000);
    });

    it('lets a concurrent assessment wait for the rescoring instead of being overwritten', async () => {
      const id = await make('081234567890', lead);
      await Promise.all([setPoints(ctx(), { legalEntityId: A, points: edited({ R100_250M: 20 }) }), setAssessment(ctx(), id, { seriousness: 'HIGH', responsiveness: 'FAST' })]);
      // Whatever the order, the stored score is the one of the final inputs and the final table.
      const p = await scored(id);
      expect(p.seriousness).toBe('HIGH');
      expect(p.scoreValue).toBe(20 + 20 + 20 + 20 + 20);
    });

    it('overrides the label only with a note, writes one LABEL_OVERRIDE row, and leaves the score alone', async () => {
      const id = await make('081234567890', { capitalRange: 'UNDER_100M' });
      expect(await scored(id)).toMatchObject({ scoreValue: 5, scoreLabel: 'COLD' });
      expect(await overrideLabel(ctx(), id, 'HOT', '  ')).toEqual({ ok: false, error: 'LABEL_NOTE_REQUIRED' });
      expect(await overrideLabel(ctx(), id, 'HOT', 'sudah setor tanda jadi')).toEqual({ ok: true });
      expect(await scored(id)).toMatchObject({ scoreValue: 5, scoreLabel: 'COLD', scoreLabelOverride: 'HOT', overrideBy: ANNA, overrideAt: NOW });
      expect(await overrideLabel(ctx(), id, null, 'salah klik')).toEqual({ ok: true });
      expect(await scored(id)).toMatchObject({ scoreLabelOverride: null, overrideBy: null });
      const rows = await db.superuser.prospectHistory.findMany({ where: { prospectId: id, kind: 'LABEL_OVERRIDE' } });
      expect(rows.map((r) => [r.fromValue, r.toValue, r.note]).sort()).toEqual([['COLD', 'HOT', 'sudah setor tanda jadi'], ['HOT', 'COLD', 'salah klik']].sort());
      // An assessment rescored after an override does not drop it.
      await overrideLabel(ctx(), id, 'WARM', 'tetap hangat');
      await setAssessment(ctx(), id, { seriousness: 'LOW', responsiveness: 'NONE' });
      expect(await scored(id)).toMatchObject({ scoreLabelOverride: 'WARM' });
    });
  });


  describe('what the screens read and write (AI-13b review)', () => {
    const scored = (id: string) => db.superuser.prospect.findUniqueOrThrow({ where: { id } });
    const complete = { province: 'Jawa Barat', occupation: 'Pengusaha', packageInterest: 'Paket A', capitalRange: 'R100_250M', locationOwnership: 'OWNED', startPlan: 'WITHIN_1M' } as const;

    it('counts the four quality values from the data, a PIC included', async () => {
      const p1 = await make('081111111111', { ...complete, source: 'REFERRAL' });
      await make('082222222222', { source: 'OTHER' }); // no source that says anything, nothing else
      await make('083333333333', { source: 'LEAD_ADS' });
      const lost = await make('084444444444', { source: 'REFERRAL' });
      await changeStage(ctx(), lost, { to: 'LOST', lostReason: 'tidak jadi' });
      await addFollowUp(ctx(), p1, { dueAt: new Date('2027-01-05T02:00:00Z') });
      const s = await summary(db.app, [A], NOW);
      expect(s.total).toBe(4);
      // 3 of 4 have a source that is not OTHER; all 4 have a PIC; 1 of the 3 still open has a follow-up; 1 of 4 is complete.
      expect(s.quality).toEqual({ withSource: 75, withPic: 100, withFollowUp: 33, complete: 25 });
      expect(s.byPic).toEqual([{ pic: ANNA, count: 4 }]);
    });

    it('pages the list 50 at a time, clamps a page past the end, and keeps the filter in the count', async () => {
      await db.superuser.$executeRawUnsafe(
        `INSERT INTO prospects (id, legal_entity_id, full_name, city, source, pic_account_id, created_by, updated_at)
         SELECT gen_random_uuid(), '${A}', 'Calon ' || g, 'Bogor', 'OTHER', '${ANNA}', '${ANNA}', now() FROM generate_series(1, 120) g`,
      );
      const first = await listProspects(db.app, [A], {}, 1);
      expect([first.rows.length, first.total, first.page, first.pageCount, first.from, first.to]).toEqual([50, 120, 1, 3, 1, 50]);
      const last = await listProspects(db.app, [A], {}, 3);
      expect([last.rows.length, last.from, last.to]).toEqual([20, 101, 120]);
      const past = await listProspects(db.app, [A], {}, 99);
      expect([past.page, past.rows.length]).toEqual([3, 20]);
      const ids = new Set([...first.rows, ...(await listProspects(db.app, [A], {}, 2)).rows, ...last.rows].map((r) => r.id));
      expect(ids.size).toBe(120);
      const some = await listProspects(db.app, [A], { q: 'Calon 11' }, 1);
      expect(some.total).toBe(11); // 11 and 110 to 119
      expect(some.stageCounts).toEqual({ NEW: 120 });
      const none = await listProspects(db.app, [A], { q: 'zzz' }, 1);
      expect([none.total, none.page, none.from, none.to, none.rows.length]).toEqual([0, 1, 0, 0, 0]);
    });

    it('writes an ASSESSMENT row with from and to, and none when nothing changed', async () => {
      const id = await make('081234567890');
      await setAssessment(ctx(), id, { seriousness: 'HIGH', responsiveness: 'FAST' });
      await setAssessment(ctx(), id, { seriousness: 'HIGH', responsiveness: 'FAST' });
      await setAssessment(ctx(), id, { seriousness: 'LOW', responsiveness: 'FAST' });
      const rows = await db.superuser.prospectHistory.findMany({ where: { prospectId: id, kind: 'ASSESSMENT' } });
      expect(rows.map((r) => [r.fromValue, r.toValue]).sort()).toEqual([['HIGH/FAST', 'LOW/FAST'], ['NOT_ASSESSED/NOT_ASSESSED', 'HIGH/FAST']].sort());
      expect(rows.every((r) => r.byAccountId === ANNA)).toBe(true);
    });

    it('edits the data with the limits of creation, rescores at once, and records what changed without the free text', async () => {
      const id = await make('081234567890', { capitalRange: 'UNDER_100M', locationOwnership: 'NONE' });
      expect(await scored(id)).toMatchObject({ scoreValue: 9 }); // 5 + 4
      const same = { fullName: 'Calon Satu', city: 'Bogor', capitalRange: 'UNDER_100M', locationOwnership: 'NONE', startPlan: 'UNDECIDED', source: 'FORM_WARALABA' } as const;
      expect(await updateDetails(ctx(), id, same)).toEqual({ ok: true });
      expect(await db.superuser.prospectHistory.count({ where: { prospectId: id, kind: 'DETAILS' } })).toBe(0);
      expect(
        await updateDetails(ctx(), id, { ...same, fullName: 'Nama Rahasia Baru', city: 'Depok', occupation: 'Dokter', capitalRange: 'OVER_1B', locationOwnership: 'OWNED', source: 'REFERRAL' }),
      ).toEqual({ ok: true });
      expect(await scored(id)).toMatchObject({ fullName: 'Nama Rahasia Baru', city: 'Depok', occupation: 'Dokter', capitalRange: 'OVER_1B', source: 'REFERRAL', scoreValue: 40 });
      const [row] = await db.superuser.prospectHistory.findMany({ where: { prospectId: id, kind: 'DETAILS' } });
      expect(row!.note).toBe('Nama diubah; Kota diubah; Pekerjaan diubah; Kisaran modal: Di bawah Rp100 juta menjadi Di atas Rp1 miliar; Lokasi: Belum punya lokasi menjadi Milik sendiri; Sumber: Formulir Waralaba menjadi Referensi');
      for (const value of ['Nama Rahasia Baru', 'Depok', 'Dokter']) expect(row!.note).not.toContain(value);
      expect(row).toMatchObject({ fromValue: null, toValue: null, byAccountId: ANNA });
    });

    it('refuses edits over the limits, for a prospect of another entity, and with a malformed id', async () => {
      const id = await make('081234567890');
      const ok = { fullName: 'Calon Satu', city: 'Bogor', capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', source: 'OTHER' } as const;
      for (const bad of [{ fullName: 'x'.repeat(121) }, { fullName: 'a' }, { city: 'x'.repeat(81) }, { province: 'x'.repeat(81) }, { occupation: 'x'.repeat(81) }, { packageInterest: 'x'.repeat(61) }]) {
        expect(await updateDetails(ctx(), id, { ...ok, ...bad })).toEqual({ ok: false, error: 'INVALID' });
      }
      expect(await updateDetails(ctx({ legalEntityIds: [B] }), id, ok)).toEqual({ ok: false, error: 'NOT_FOUND' });
      expect(await updateDetails(ctx(), 'nope', ok)).toEqual({ ok: false, error: 'INVALID' });
    });
  });


  describe('the last review items', () => {
    const lead = { capitalRange: 'R100_250M', locationOwnership: 'OWNED', startPlan: 'WITHIN_1M' } as const; // 50
    const same = { fullName: 'Calon Satu', city: 'Bogor', capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', source: 'FORM_WARALABA' } as const;
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    it('scores a prospect created during a save of the settings from what that save wrote', async () => {
      await setThresholds(ctx(), { legalEntityId: A, hotMin: 90, warmMin: 60 }); // a settings row exists: 50 is Cold
      let release: () => void = () => undefined;
      const open = new Promise<void>((resolve) => (release = resolve));
      // A save in flight: it has written the new thresholds and has not committed yet.
      const saver = withLegalEntities(db.app, [A], async (tx) => {
        await tx.leadScoreSettings.update({ where: { legalEntityId: A }, data: { hotMin: 45, warmMin: 30 } });
        await open;
      });
      await pause(300);
      const creating = make('081234567890', lead);
      await pause(300);
      release();
      await saver;
      const id = await creating;
      expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id } })).scoreLabel).toBe('HOT'); // 50 against 45 and 30
    }, 30_000);

    it('lets a purge and a rescoring of one entity run together without a deadlock', async () => {
      await db.superuser.$executeRawUnsafe(
        `INSERT INTO prospects (id, legal_entity_id, full_name, city, source, pic_account_id, created_by, created_at, updated_at)
         SELECT gen_random_uuid(), '${A}', 'Calon ' || g, 'Bogor', 'OTHER', '${ANNA}', '${ANNA}', CASE WHEN g % 2 = 0 THEN now() - interval '13 months' ELSE now() END, now()
         FROM generate_series(1, 400) g`,
      );
      const [purged, saved] = await Promise.all([purgeExpired(db.app), setPoints(ctx(), { legalEntityId: A, points: null })]);
      expect(saved).toEqual({ ok: true });
      expect(purged).toBe(200);
      expect(await count(db.superuser, 'prospects')).toBe(200);
    }, 60_000);

    it('refuses to edit the data of a LOST or onboarded prospect, and of a WON one once a draft was sent and not refused', async () => {
      const edit = (id: string) => updateDetails(ctx(), id, { ...same, city: 'Depok' });
      const stageOf = async (phone: string, stage: string, draft: string | null = null) => {
        const id = await make(phone);
        await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = '${stage}', depot_draft_status = ${draft ? `'${draft}'` : 'NULL'} WHERE id = '${id}'`);
        return id;
      };
      expect(await edit(await stageOf('081111111111', 'LOST'))).toEqual({ ok: false, error: 'PROSPECT_CLOSED' });
      expect(await edit(await stageOf('082222222222', 'ONBOARDING'))).toEqual({ ok: false, error: 'PROSPECT_CLOSED' });
      expect(await edit(await stageOf('083333333333', 'WON', 'DRAFT'))).toEqual({ ok: false, error: 'PROSPECT_CLOSED' });
      expect(await edit(await stageOf('084444444444', 'WON', 'ACTIVATED'))).toEqual({ ok: false, error: 'PROSPECT_CLOSED' });
      expect(await edit(await stageOf('085555555555', 'WON'))).toEqual({ ok: true });
      expect(await edit(await stageOf('086666666666', 'WON', 'REJECTED'))).toEqual({ ok: true });
      expect(await edit(await stageOf('087777777777', 'PRESENTATION'))).toEqual({ ok: true });
    });

    it('moves updated_at on the rows a rescoring rewrites, and only those', async () => {
      const changed = await make('081111111111', lead);
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET updated_at = '2026-01-01T00:00:00Z'`);
      const other = await make('082222222222', { ...lead, legalEntityId: B }, ctx({ legalEntityIds: [A, B] }));
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET updated_at = '2026-01-01T00:00:00Z' WHERE id = '${other}'`);
      await setPoints(ctx({ legalEntityIds: [A, B] }), { legalEntityId: A, points: { ...structuredClone(DEFAULT_POINTS), modal: { ...DEFAULT_POINTS.modal, R100_250M: 20 } } });
      const row = await db.superuser.prospect.findUniqueOrThrow({ where: { id: changed } });
      expect(row.scoreValue).toBe(60);
      expect(Math.abs(row.updatedAt.getTime() - Date.now())).toBeLessThan(60_000);
      expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id: other } })).updatedAt).toEqual(new Date('2026-01-01T00:00:00Z'));
    });
  });


  describe('onboarding and the draft depot (AI-13d)', () => {
    const DEPOT = '8e8e8e8e-8e8e-4e8e-8e8e-8e8e8e8e8e8e';
    const AT = '2026-12-30T03:00:00.000Z';
    const onboard = (prospectId: string, over: Partial<Parameters<typeof markOnboarded>[1]> = {}) => markOnboarded(db.app, { prospectId, depotId: DEPOT, depotCode: 'HM-014', occurredAt: AT, ...over });
    const won = async (phone: string, c: Ctx = ctx(), over: Partial<NewProspect> = {}) => {
      const id = await make(phone, over, c);
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = 'WON', agreement_signed_on = '2026-12-20' WHERE id = '${id}'`);
      return id;
    };

    it('turns a WON calon mitra into ONBOARDING with the depot, one history row and the draft ACTIVATED, whichever entity it is in', async () => {
      const a = await won('081111111111');
      const b = await won('082222222222', ctx({ legalEntityIds: [B] }), { legalEntityId: B });
      expect(await onboard(a)).toBe('marked');
      expect(await onboard(b, { depotId: '9f9f9f9f-9f9f-4f9f-8f9f-9f9f9f9f9f9f', depotCode: 'HM-015' })).toBe('marked');
      expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id: a } })).toMatchObject({
        stage: 'ONBOARDING',
        onboardedDepotId: DEPOT,
        onboardedDepotCode: 'HM-014',
        onboardedAt: new Date(AT),
        depotDraftStatus: 'ACTIVATED',
      });
      const rows = await db.superuser.prospectHistory.findMany({ where: { prospectId: a, kind: 'ONBOARDED' } });
      expect(rows.map((r) => [r.fromValue, r.toValue, r.note, r.byAccountId, r.legalEntityId])).toEqual([['WON', 'ONBOARDING', 'HM-014', null, A]]);
      expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id: b } })).onboardedDepotCode).toBe('HM-015');
    });

    it('lets one depot mark one calon mitra: the second answers depot_taken and stays WON', async () => {
      const first = await won('081111111111');
      const second = await won('082222222222');
      expect(await onboard(first)).toBe('marked');
      expect(await onboard(second)).toBe('depot_taken');
      expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id: second } })).toMatchObject({ stage: 'WON', onboardedDepotId: null, depotDraftStatus: null });
      expect(await db.superuser.prospectHistory.count({ where: { prospectId: second, kind: 'ONBOARDED' } })).toBe(0);
      // Two calon mitra with no depot yet do not collide with each other: NULLs stay distinct.
      await expect(db.superuser.prospect.count({ where: { onboardedDepotId: null } })).resolves.toBe(1);
      // A draft that was never recorded here (a lost createDraft answer) does not strand the event.
      const third = await won('083333333333');
      expect(await onboard(third, { depotId: '9f9f9f9f-9f9f-4f9f-8f9f-9f9f9f9f9f9f', depotCode: 'HM-020' })).toBe('marked');
    });

    it('is idempotent: a second delivery changes nothing and writes no second row', async () => {
      const id = await won('081111111111');
      expect(await onboard(id)).toBe('marked');
      expect(await onboard(id, { depotCode: 'HM-099', depotId: '9f9f9f9f-9f9f-4f9f-8f9f-9f9f9f9f9f9f' })).toBe('already');
      expect(await db.superuser.prospectHistory.count({ where: { prospectId: id, kind: 'ONBOARDED' } })).toBe(1);
      expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id } })).onboardedDepotCode).toBe('HM-014');
    });

    it('touches nothing that is not WON, and says when the calon mitra is unknown', async () => {
      const open = await make('081111111111');
      expect(await onboard(open)).toBe('not_won');
      expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id: open } })).toMatchObject({ stage: 'NEW', onboardedDepotId: null });
      expect(await onboard('11111111-2222-4333-8444-555555555555')).toBe('unknown');
      await expect(onboard(open, { depotCode: '' })).rejects.toThrow(/1 to 40/);
    });

    it('leaves the caller\'s legal entity setting as it found it, and is not open to PUBLIC', async () => {
      const id = await won('081111111111');
      const setting = await withLegalEntities(db.app, [B], async (tx) => {
        await markOnboarded(tx as unknown as PrismaClient, { prospectId: id, depotId: DEPOT, depotCode: 'HM-014', occurredAt: AT });
        return tx.$queryRaw<{ s: string }[]>`SELECT current_setting('app.legal_entity_ids', true) AS s`;
      });
      expect(setting[0]!.s).toBe(B);
      const [acl] = await db.superuser.$queryRaw<{ acl: string }[]>`SELECT coalesce(proacl::text, '') AS acl FROM pg_proc WHERE proname = 'crm_mark_onboarded'`;
      expect(acl!.acl).not.toMatch(/(^|[{,])=X/);
      expect(acl!.acl).toContain('ai_test_app=X');
    });

    describe('the draft', () => {
      const API = 'https://api.example.test';
      const DRAFT = '7d7d7d7d-7d7d-4d7d-8d7d-7d7d7d7d7d7d';
      const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
      /** A WON calon mitra with everything in place for a draft. */
      const ready = async () => {
        const id = await make('081234567890', { province: 'Jawa Barat', phones: [{ number: '081234567890', consent: { source: 'SALES', version: '2026-11-23' } }] });
        await recordProspectus(ctx(), id, { handedOn: '2026-12-01', versionLabel: 'v1', sha256: SHA, receiptRef: 'WA-1' });
        for (const item of ['KTP_NPWP', 'LOCATION_PROOF', 'CAPITAL_DEPOSIT', 'FIELD_SURVEY'] as const) await setChecklistItem(ctx(), id, item, 'VERIFIED');
        await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = 'WON', agreement_signed_on = '2026-12-20' WHERE id = '${id}'`);
        return id;
      };
      const send = (id: string, fetchImpl: unknown) => createDraft(ctx(), 'tok', id, 'Depot Bogor', { apiUrl: API, fetchImpl: fetchImpl as typeof fetch });

      it('keeps the draft id and status, and writes a DRAFT history row, when hydromart takes it', async () => {
        const id = await ready();
        const f = reply(201, { draftId: DRAFT, status: 'DRAFT', createdAt: AT });
        expect(await send(id, f)).toEqual({ ok: true, draftId: DRAFT });
        expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({ depotDraftId: DRAFT, depotDraftStatus: 'DRAFT', draftSentAt: NOW });
        const rows = await db.superuser.prospectHistory.findMany({ where: { prospectId: id, kind: 'DRAFT' } });
        expect(rows.map((r) => [r.fromValue, r.toValue, r.byAccountId])).toEqual([[null, 'DRAFT', ANNA]]);
        const body = JSON.parse(((f.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string));
        expect(body).toMatchObject({ prospectId: id, proposedName: 'Depot Bogor', owner: { fullName: 'Calon Satu', phoneE164: '+6281234567890' }, agreementSignedOn: '2026-12-20' });
      });

      it('changes nothing when hydromart refuses or is busy, and says why', async () => {
        const id = await ready();
        expect(await send(id, reply(422, { code: 'COOLING_OFF_NOT_MET', earliestOn: '2027-01-14' }))).toEqual({ ok: false, error: 'COOLING_OFF_NOT_MET', earliestOn: '2027-01-14' });
        expect(await send(id, reply(409, { code: 'DRAFT_CONFLICT' }))).toEqual({ ok: false, error: 'DRAFT_CONFLICT' });
        expect(await send(id, reply(503, { code: 'DRAFT_BUSY' }))).toEqual({ ok: false, error: 'DRAFT_BUSY' });
        expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({ depotDraftId: null, depotDraftStatus: null, draftSentAt: null });
        expect(await db.superuser.prospectHistory.count({ where: { prospectId: id, kind: 'DRAFT' } })).toBe(0);
      });

      it('keeps the depot when HQ already activated it, leaving the stage to the event', async () => {
        const id = await ready();
        expect(await send(id, reply(409, { code: 'ALREADY_ONBOARDED', depotId: DEPOT, depotCode: 'HM-014' }))).toEqual({ ok: false, error: 'ALREADY_ONBOARDED' });
        expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({ stage: 'WON', depotDraftStatus: 'ACTIVATED', onboardedDepotId: DEPOT, onboardedDepotCode: 'HM-014' });
      });

      it('answers ALREADY_ONBOARDED, and alarms with ids only, when the depot already marks another calon mitra', async () => {
        const holder = await ready();
        await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = 'ONBOARDING', onboarded_depot_id = '${DEPOT}', onboarded_depot_code = 'HM-014' WHERE id = '${holder}'`);
        const other = await make('085555555555', { province: 'Jawa Barat', phones: [{ number: '085555555555', consent: { source: 'SALES', version: '2026-11-23' } }] });
        await recordProspectus(ctx(), other, { handedOn: '2026-12-01', versionLabel: 'v1', sha256: SHA, receiptRef: 'WA-2' });
        for (const item of ['KTP_NPWP', 'LOCATION_PROOF', 'CAPITAL_DEPOSIT', 'FIELD_SURVEY'] as const) await setChecklistItem(ctx(), other, item, 'VERIFIED');
        await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = 'WON', agreement_signed_on = '2026-12-20' WHERE id = '${other}'`);
        vi.mocked(sendAlarm).mockClear();
        expect(await send(other, reply(409, { code: 'ALREADY_ONBOARDED', depotId: DEPOT, depotCode: 'HM-014' }))).toEqual({ ok: false, error: 'ALREADY_ONBOARDED' });
        expect(sendAlarm).toHaveBeenCalledTimes(1);
        const text = String(vi.mocked(sendAlarm).mock.calls[0]?.[0]);
        expect(text).toContain(DEPOT);
        expect(text).toContain(other);
        expect(text).not.toContain('Calon Satu');
        expect(await db.superuser.prospect.findUniqueOrThrow({ where: { id: other } })).toMatchObject({ stage: 'WON', onboardedDepotId: null, depotDraftStatus: null });
      });

      it('writes nothing for a replay: the same draft id while it is DRAFT', async () => {
        const id = await ready();
        expect(await send(id, reply(201, { draftId: DRAFT, status: 'DRAFT', createdAt: AT }))).toEqual({ ok: true, draftId: DRAFT });
        const before = await db.superuser.prospect.findUniqueOrThrow({ where: { id } });
        expect(await createDraft(ctx({ now: new Date('2027-01-02T00:00:00Z') }), 'tok', id, 'Depot Bogor', { apiUrl: API, fetchImpl: reply(200, { draftId: DRAFT, status: 'DRAFT' }) as never })).toEqual({ ok: true, draftId: DRAFT });
        const after = await db.superuser.prospect.findUniqueOrThrow({ where: { id } });
        expect([after.draftSentAt, after.updatedAt]).toEqual([before.draftSentAt, before.updatedAt]);
        expect(await db.superuser.prospectHistory.count({ where: { prospectId: id, kind: 'DRAFT' } })).toBe(1);
      });

      it('records a new draft after HQ rejected the first (a different id)', async () => {
        const id = await ready();
        await send(id, reply(201, { draftId: DRAFT }));
        await db.superuser.$executeRawUnsafe(`UPDATE prospects SET depot_draft_status = 'REJECTED' WHERE id = '${id}'`);
        const again = '6d6d6d6d-6d6d-4d6d-8d6d-6d6d6d6d6d6d';
        expect(await send(id, reply(201, { draftId: again }))).toEqual({ ok: true, draftId: again });
        expect(await db.superuser.prospectHistory.count({ where: { prospectId: id, kind: 'DRAFT' } })).toBe(2);
      });

      it('calls hydromart for nothing while something is missing, and for a prospect of another entity', async () => {
        const f = reply(201, { draftId: DRAFT });
        // A calon mitra with a province and a consented number, still NEW: not ready, for the other reasons.
        const open = await make('089999999999', { province: 'Jawa Barat', phones: [{ number: '089999999999', consent: { source: 'SALES', version: '2026-11-23' } }] });
        expect(await send(open, f)).toEqual({ ok: false, error: 'DRAFT_NOT_READY' });
        // Without a province or without a consented number, the answer names that.
        expect(await send(await make('088888888888', { phones: [{ number: '088888888888', consent: { source: 'SALES', version: '2026-11-23' } }] }), f)).toEqual({ ok: false, error: 'PROVINCE_REQUIRED' });
        expect(await send(await make('087777777777', { province: 'Jawa Barat' }), f)).toEqual({ ok: false, error: 'NO_CONSENTED_PHONE' });
        const id = await ready();
        await db.superuser.$executeRawUnsafe(`UPDATE prospects SET province = NULL WHERE id = '${id}'`);
        expect(await send(id, f)).toEqual({ ok: false, error: 'PROVINCE_REQUIRED' });
        await db.superuser.$executeRawUnsafe(`UPDATE prospects SET province = 'Jawa Barat' WHERE id = '${id}'`);
        await db.superuser.$executeRawUnsafe(`UPDATE prospect_phones SET consent = false WHERE prospect_id = '${id}'`);
        expect(await send(id, f)).toEqual({ ok: false, error: 'NO_CONSENTED_PHONE' });
        expect(await createDraft(ctx({ legalEntityIds: [B] }), 'tok', id, 'Depot Bogor', { apiUrl: API, fetchImpl: f as never })).toEqual({ ok: false, error: 'NOT_FOUND' });
        expect(await createDraft(ctx(), 'tok', id, 'ab', { apiUrl: API, fetchImpl: f as never })).toEqual({ ok: false, error: 'INVALID' });
        expect(f).not.toHaveBeenCalled();
      });
    });
  });


  describe('the import of legacy applications (D10)', () => {
    const ID = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`;
    const app = (n: number, over: Partial<LegacyApp> = {}): LegacyApp => ({
      id: ID(n),
      stage: 'PENDING',
      applicantName: `Pelamar ${n}`,
      applicantPhoneE164: `+62812000000${n}0`,
      city: 'Bogor',
      province: 'Jawa Barat',
      proposedName: null,
      investmentAmountIdr: 300_000_000,
      firstSource: null,
      privacyConsentVersion: '2026-11-23',
      submittedAt: '2026-11-01T03:00:00.000Z',
      ...over,
    });
    const apps = [
      app(1),
      app(2, { stage: 'DOC_VERIFICATION', investmentAmountIdr: 2_000_000_000 }),
      app(3, { stage: 'SURVEY', investmentAmountIdr: null, privacyConsentVersion: null }),
      app(4, { applicantPhoneE164: null }),
    ];

    it('imports each application once, with the stage, the range (never the amount), the consent and the importer as PIC', async () => {
      const counts = await importLegacy(ctx(), A, apps);
      expect(counts).toEqual({ total: 4, imported: 3, alreadyImported: 0, noPhone: 1, duplicatePhone: 0, invalid: 0, failed: 0, remaining: 0, expiredNoConsent: 0 });
      const rows = await db.superuser.prospect.findMany({ where: { source: 'LEGACY_APPLICATION' }, include: { phones: true, history: true }, orderBy: { fullName: 'asc' } });
      expect(rows.map((r) => [r.fullName, r.stage, r.capitalRange, r.legacyApplicationId, r.picAccountId, r.createdBy])).toEqual([
        ['Pelamar 1', 'NEW', 'R250_500M', ID(1), ANNA, ANNA],
        ['Pelamar 2', 'QUALIFIED', 'OVER_1B', ID(2), ANNA, ANNA],
        ['Pelamar 3', 'QUALIFIED', 'UNKNOWN', ID(3), ANNA, ANNA],
      ]);
      const [one, two, three] = rows;
      expect(one!.phones.map((p) => [p.consent, p.consentSource, p.consentVersion])).toEqual([[true, 'FORM_WARALABA', '2026-11-23']]);
      expect(three!.phones.map((p) => [p.consent, p.consentSource])).toEqual([[false, null]]);
      expect(one!.formConsentVersion).toBe('2026-11-23');
      // QUALIFIED has its STAGE row with the note, NEW only its creation row.
      expect(two!.history.filter((h) => h.kind === 'STAGE').map((h) => [h.fromValue, h.toValue, h.note]).sort()).toEqual([[null, 'NEW', 'impor lamaran lama; sumber awal: tidak ada; usulan nama depot: tidak ada'], ['NEW', 'QUALIFIED', 'impor lamaran lama']].sort());
      expect(one!.history.filter((h) => h.kind === 'STAGE').map((h) => h.toValue)).toEqual(['NEW']);
      // The amount is nowhere in the row.
      expect(JSON.stringify(rows)).not.toContain('300000000');
      expect(JSON.stringify(rows)).not.toContain('2000000000');
    });

    it('is idempotent: a second run, and a run with one new application, import only what is new', async () => {
      await importLegacy(ctx(), A, apps);
      expect(await importLegacy(ctx(), A, apps)).toEqual({ total: 4, imported: 0, alreadyImported: 3, noPhone: 1, duplicatePhone: 0, invalid: 0, failed: 0, remaining: 0, expiredNoConsent: 0 });
      expect(await importLegacy(ctx(), A, [...apps, app(5)])).toEqual({ total: 5, imported: 1, alreadyImported: 3, noPhone: 1, duplicatePhone: 0, invalid: 0, failed: 0, remaining: 0, expiredNoConsent: 0 });
      expect(await count(db.superuser, 'prospects')).toBe(4);
      expect(await previewLegacy(ctx(), [...apps, app(6)])).toEqual({ total: 5, byStage: { PENDING: 3, DOC_VERIFICATION: 1, SURVEY: 1 }, alreadyImported: 3, noPhone: 1, duplicatePhone: 0, invalid: 0, expiredNoConsent: 0, importable: 1 });
    });

    it('counts a phone number the CRM already holds, and an application it cannot read, without stopping', async () => {
      await make('0812-0000-0010'); // the phone of application 1
      const counts = await importLegacy(ctx(), A, [app(1), app(2, { applicantName: 'x' }), app(3, { applicantPhoneE164: '+6521234567' })]);
      expect(counts).toEqual({ total: 3, imported: 0, alreadyImported: 0, noPhone: 1, duplicatePhone: 1, invalid: 1, failed: 0, remaining: 0, expiredNoConsent: 0 });
    });

    it('counts the preview and the run the same way, on real rows', async () => {
      await make('0812-0000-0010'); // the phone of application 1
      const mixed = [app(1), app(2), app(3, { applicantName: 'x' }), app(4, { applicantPhoneE164: null }), app(5, { applicantPhoneE164: app(2).applicantPhoneE164 }), app(6)];
      const preview = await previewLegacy(ctx(), mixed);
      const counts = await importLegacy(ctx(), A, mixed);
      expect(counts.imported).toBe(preview.importable);
      expect([counts.alreadyImported, counts.noPhone, counts.duplicatePhone, counts.invalid, counts.expiredNoConsent]).toEqual([preview.alreadyImported, preview.noPhone, preview.duplicatePhone, preview.invalid, preview.expiredNoConsent]);
      expect(counts.imported + counts.alreadyImported + counts.noPhone + counts.duplicatePhone + counts.invalid + counts.expiredNoConsent + counts.failed + counts.remaining).toBe(preview.total);
    });

    it('starts the record on the day of the application, and purges a lead with no consent once it is 12 months old', async () => {
      const old = new Date(Date.now() - 14 * 31 * 86_400_000).toISOString();
      const nearlyAYear = new Date(Date.now() - 11 * 31 * 86_400_000).toISOString();
      const counts = await importLegacy(ctx({ now: new Date() }), A, [
        app(1, { submittedAt: old, privacyConsentVersion: '2026-11-23', proposedName: 'Depot Sehat Bogor' }), // consented: kept whatever its age
        app(2, { submittedAt: nearlyAYear, privacyConsentVersion: null }), // no consent, under 12 months: imported
        app(3, { submittedAt: old, privacyConsentVersion: null }), // no consent, over 12 months: not imported
      ]);
      expect(counts).toMatchObject({ imported: 2, expiredNoConsent: 1, total: 3 });
      const first = await db.superuser.prospect.findFirstOrThrow({ where: { legacyApplicationId: ID(1) } });
      expect(first.createdAt).toEqual(new Date(old));
      expect(first.proposedDepotName).toBe('Depot Sehat Bogor');
      expect(await db.superuser.prospect.count({ where: { legacyApplicationId: ID(3) } })).toBe(0);
      // The no-consent one turns 12 months old: the next sweep takes it, and only it (the consented one is brought to 11 months so the no-news rule leaves it).
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = now() - interval '11 months' WHERE legacy_application_id = '${ID(1)}'`);
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = now() - interval '13 months' WHERE legacy_application_id = '${ID(2)}'`);
      expect(await purgeExpired(db.app)).toBe(1);
      expect((await db.superuser.prospect.findMany({ select: { legacyApplicationId: true } })).map((r) => r.legacyApplicationId)).toEqual([ID(1)]);
    });

    it('puts the original channel and the proposed name on the creation row, for a new lead as for a qualified one', async () => {
      await importLegacy(ctx(), A, [
        app(1, { firstSource: 'Instagram', proposedName: 'Depot Sehat Bogor' }), // PENDING: stays NEW
        app(2, { stage: 'SURVEY', firstSource: 'Instagram', proposedName: 'Depot Sehat Bogor' }),
        app(3, { stage: 'SURVEY' }),
      ]);
      const long = 'impor lamaran lama; sumber awal: Instagram; usulan nama depot: Depot Sehat Bogor';
      const rows = async (n: number) => (await db.superuser.prospectHistory.findMany({ where: { kind: 'STAGE', prospect: { legacyApplicationId: ID(n) } } })).map((r) => [r.fromValue, r.toValue, r.note]).sort();
      expect(await rows(1)).toEqual([[null, 'NEW', long]]);
      expect(await rows(2)).toEqual([[null, 'NEW', long], ['NEW', 'QUALIFIED', 'impor lamaran lama']].sort());
      expect(await rows(3)).toEqual([[null, 'NEW', 'impor lamaran lama; sumber awal: tidak ada; usulan nama depot: tidak ada'], ['NEW', 'QUALIFIED', 'impor lamaran lama']].sort());
    });

    it('keeps an application over 12 months old with no consent out of the import, and says so in the preview', async () => {
      const old = new Date(Date.now() - 14 * 31 * 86_400_000).toISOString();
      const apps = [app(1), app(2, { submittedAt: old, privacyConsentVersion: null }), app(3, { submittedAt: old })];
      const preview = await previewLegacy(ctx({ now: new Date() }), apps);
      expect(preview).toMatchObject({ total: 3, expiredNoConsent: 1, importable: 2 });
      const counts = await importLegacy(ctx({ now: new Date() }), A, apps);
      expect(counts.imported).toBe(preview.importable);
      expect(counts.expiredNoConsent).toBe(1);
      expect(await count(db.superuser, 'prospects')).toBe(2);
    });
    it('imports into the chosen entity only, as the caller\'s PIC', async () => {
      await importLegacy(ctx({ legalEntityIds: [A, B] }), B, [app(1)]);
      const row = await db.superuser.prospect.findFirstOrThrow({ where: { legacyApplicationId: ID(1) } });
      expect(row.legalEntityId).toBe(B);
      expect(await importLegacy(ctx(), B, [app(2)])).toMatchObject({ imported: 0 });
    });
  });

});
