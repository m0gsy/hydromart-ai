import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Prisma } from '@/generated/prisma/client';
import { acceptSuggestion, countOpen, dismissSuggestion, makeSuggestions } from '@/lib/crm/suggestion-service';
import { takeFromQueue, type Ctx } from '@/lib/crm/service';
import { createIntake } from '@/lib/leads/intake';
import { FORM_QUEUE_ACCOUNT } from '@/lib/leads/queue';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const A = randomUUID();
const B = randomUUID();
const ANNA = '00000000-0000-4000-8000-0000000000a1';
const BUDI = '00000000-0000-4000-8000-0000000000b1';
const ACTIVE = [ANNA, BUDI];
// Monday 23 Nov 2026, 09:00 WIB; a lead made then has waited 5 working hours at 14:00.
const T0 = new Date('2026-11-23T02:00:00Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const LATER = at(300);

let db: FreshDatabase;
const ctx = (actor: string, over: Partial<Ctx> = {}): Ctx => ({ db: db.app, legalEntityIds: [A], actor, now: LATER, ...over });
const lead = (phone: string) => ({ fullName: 'Calon Satu', phone, city: 'Bekasi', province: 'Jawa Barat', capitalRange: 'UNKNOWN' as const, locationOwnership: 'UNKNOWN' as const, startPlan: 'UNDECIDED' as const, src: null });
const seed = (over: Partial<Prisma.ProspectUncheckedCreateInput> = {}) =>
  db.superuser.prospect.create({
    data: { legalEntityId: A, fullName: 'Calon Dua', city: 'Bogor', source: 'EVENT', picAccountId: ANNA, createdBy: ANNA, stage: 'CONTACTED', ...over },
  });
// A queue lead that came in at T0 (a row takes the database's own clock for created_at, so it is pinned).
const queueLead = async (phone: string) => {
  await createIntake(db.app, A, lead(phone), T0);
  await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = '${T0.toISOString()}' WHERE source = 'FORM_WARALABA'`);
};
const open = () => db.superuser.prospectSuggestion.findMany({ where: { status: 'BARU' }, orderBy: { kind: 'asc' } });

describeDb('the AI-AK8a suggestions on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities, hd_events CASCADE');
  });

  it('suggests the lightest PIC for a late queue lead, once, and spreads a second lead to the next lightest', async () => {
    await seed();
    await seed();
    await seed({ picAccountId: BUDI, stage: 'QUALIFIED' });
    await seed({ picAccountId: BUDI, stage: 'LOST' }); // closed: not load
    await queueLead('081200000011');
    await queueLead('081200000012');
    expect(await makeSuggestions(db.app, LATER)).toEqual({ created: 2, withdrawn: 0 });
    const rows = await open();
    // Budi carries 1 open lead against Anna's 2, so the first lead goes to him; then both carry 2 and the smaller id (Anna) is next.
    expect(rows.map((r) => `${r.picAccountId === BUDI ? 'Budi' : 'Anna'}: ${r.basis}`).sort()).toEqual([
      'Anna: Lewat SLA kontak pertama 5 jam; beban {PIC}: 2 lead',
      'Budi: Lewat SLA kontak pertama 5 jam; beban {PIC}: 1 lead',
    ]);
    // No name is stored: the card puts it in for the viewer.
    expect(rows.map((r) => r.text)).toEqual(['Tugaskan ke {PIC} (beban paling kecil)', 'Tugaskan ke {PIC} (beban paling kecil)']);
    // Idempotent.
    expect(await makeSuggestions(db.app, LATER)).toEqual({ created: 0, withdrawn: 0 });
    expect(await countOpen(db.app, [A])).toBe(2);
    expect(await countOpen(db.app, [B])).toBe(0);
  });

  it('holds one BARU per prospect and kind in the database, and the isolation per entity', async () => {
    await seed();
    await queueLead('081200000013');
    await makeSuggestions(db.app, LATER);
    const s = (await open())[0]!;
    const dup = () => db.superuser.prospectSuggestion.create({ data: { legalEntityId: A, prospectId: s.prospectId, kind: 'ASSIGN_PIC', text: 't', basis: 'b' } });
    await expect(dup()).rejects.toThrow();
    // A decided one does not block a new open one.
    await db.superuser.prospectSuggestion.update({ where: { id: s.id }, data: { status: 'DIABAIKAN', decidedAt: LATER, note: 'x' } });
    await expect(dup()).resolves.toBeTruthy();
    // Another entity sees nothing and decides nothing.
    const other = ctx(ANNA, { legalEntityIds: [B] });
    expect(await withLegalEntities(db.app, [B], (tx) => tx.prospectSuggestion.count())).toBe(0);
    expect(await acceptSuggestion(other, s.id, ACTIVE)).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(await dismissSuggestion(other, s.id, 'tidak perlu')).toEqual({ ok: false, error: 'NOT_FOUND' });
    // The shape is held by the database as well.
    await expect(db.superuser.prospectSuggestion.create({ data: { legalEntityId: A, prospectId: s.prospectId, kind: 'SEND_AGREEMENT', text: '', basis: 'b' } })).rejects.toThrow();
  });

  it('Terima assigns the PIC, makes a follow-up due today for them, and keeps the history', async () => {
    await seed({ picAccountId: BUDI, stage: 'QUALIFIED' });
    await queueLead('081200000014');
    await makeSuggestions(db.app, LATER);
    const s = (await open())[0]!;
    const done = await acceptSuggestion(ctx(ANNA), s.id, ACTIVE);
    expect(done).toMatchObject({ ok: true });
    const p = await db.superuser.prospect.findUniqueOrThrow({ where: { id: s.prospectId } });
    expect(p.picAccountId).toBe(s.picAccountId);
    const fu = await db.superuser.prospectFollowUp.findFirstOrThrow({ where: { prospectId: p.id } });
    expect(fu).toMatchObject({ assignedTo: s.picAccountId, createdBy: ANNA, note: 'Saran AI: Tugaskan PIC' });
    expect((await db.superuser.prospectHistory.findMany({ where: { prospectId: p.id, kind: 'SUGGESTION' } })).map((h) => h.note)).toEqual(['Tugaskan PIC']);
    expect(fu.dueAt.toISOString()).toBe('2026-11-23T10:00:00.000Z'); // 17.00 WIB
    expect(p.nextFollowUpAt?.toISOString()).toBe(fu.dueAt.toISOString());
    const after = await db.superuser.prospectSuggestion.findUniqueOrThrow({ where: { id: s.id } });
    expect(after).toMatchObject({ status: 'DITERIMA', decidedBy: ANNA, followUpId: fu.id });
    const kinds = (await db.superuser.prospectHistory.findMany({ where: { prospectId: p.id }, orderBy: { at: 'asc' } })).map((h) => `${h.kind}:${h.byAccountId === ANNA ? 'anna' : 'other'}`);
    expect(kinds).toEqual(expect.arrayContaining(['PIC:anna', 'SUGGESTION:anna']));
    // Not asked again: the lead has a PIC now, and a decided suggestion stands.
    expect(await makeSuggestions(db.app, LATER)).toEqual({ created: 0, withdrawn: 0 });
  });

  it('lets exactly one of two people decide, and rolls everything back when the lead was taken meanwhile', async () => {
    await seed({ picAccountId: BUDI, stage: 'QUALIFIED' });
    await queueLead('081200000015');
    await queueLead('081200000016');
    await makeSuggestions(db.app, LATER);
    const [one, two] = await open();
    const [x, y] = await Promise.all([acceptSuggestion(ctx(ANNA), one!.id, ACTIVE), acceptSuggestion(ctx(BUDI), one!.id, ACTIVE)]);
    expect([x.ok, y.ok].sort()).toEqual([false, true]);
    expect([x, y].find((r) => !r.ok)).toMatchObject({ error: 'SUGGESTION_DECIDED' });
    expect(await db.superuser.prospectFollowUp.count({ where: { prospectId: one!.prospectId } })).toBe(1);
    // The second lead is taken by hand first: Terima refuses, nothing is half done, and the next run withdraws the suggestion.
    expect(await takeFromQueue(ctx(BUDI), two!.prospectId)).toMatchObject({ ok: true });
    expect(await acceptSuggestion(ctx(ANNA), two!.id, ACTIVE)).toEqual({ ok: false, error: 'ALREADY_TAKEN' });
    // Nothing half done, and the card is withdrawn at once (not at the next run).
    expect(await db.superuser.prospectFollowUp.count({ where: { prospectId: two!.prospectId } })).toBe(0);
    expect(await db.superuser.prospectSuggestion.findUniqueOrThrow({ where: { id: two!.id } })).toMatchObject({ status: 'DIABAIKAN', decidedBy: null, note: 'Kondisi sudah tidak berlaku' });
    expect(await countOpen(db.app, [A])).toBe(0);
    expect(await makeSuggestions(db.app, LATER)).toEqual({ created: 0, withdrawn: 0 });
  });

  it('Terima refuses a suggested PIC the signed-in person does not list, and changes nothing', async () => {
    await queueLead('081200000019');
    await seed({ picAccountId: BUDI, stage: 'QUALIFIED' });
    await makeSuggestions(db.app, LATER);
    const s = (await open())[0]!;
    expect(await acceptSuggestion(ctx(ANNA), s.id, [])).toEqual({ ok: false, error: 'SUGGESTION_PIC_INACTIVE' });
    expect(await acceptSuggestion(ctx(ANNA), s.id, [ANNA === s.picAccountId ? BUDI : ANNA])).toEqual({ ok: false, error: 'SUGGESTION_PIC_INACTIVE' });
    expect((await db.superuser.prospectSuggestion.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('BARU');
    expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id: s.prospectId } })).picAccountId).toBe(FORM_QUEUE_ACCOUNT);
    expect(await db.superuser.prospectFollowUp.count()).toBe(0);
  });

  it('Abaikan needs a note, refuses personal data, is final, and the same suggestion does not come back', async () => {
    await seed({ picAccountId: BUDI, stage: 'QUALIFIED' });
    await queueLead('081200000017');
    await makeSuggestions(db.app, LATER);
    const s = (await open())[0]!;
    expect(await dismissSuggestion(ctx(ANNA), s.id, '   ')).toEqual({ ok: false, error: 'SUGGESTION_NOTE' });
    expect(await dismissSuggestion(ctx(ANNA), s.id, 'x'.repeat(281))).toEqual({ ok: false, error: 'SUGGESTION_NOTE' });
    expect(await dismissSuggestion(ctx(ANNA), s.id, 'sudah ditelepon, 0812 3456 7890')).toEqual({ ok: false, error: 'SUGGESTION_PERSONAL' });
    expect(await dismissSuggestion(ctx(ANNA), s.id, 'Sudah ditelepon pagi ini')).toEqual({ ok: true });
    expect(await dismissSuggestion(ctx(ANNA), s.id, 'sekali lagi')).toEqual({ ok: false, error: 'SUGGESTION_DECIDED' });
    expect(await db.superuser.prospectSuggestion.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: 'DIABAIKAN', decidedBy: ANNA, note: 'Sudah ditelepon pagi ini' });
    expect(await db.superuser.prospectHistory.count({ where: { prospectId: s.prospectId, kind: 'SUGGESTION' } })).toBe(1);
    expect(await makeSuggestions(db.app, LATER)).toEqual({ created: 0, withdrawn: 0 });
    expect(await open()).toHaveLength(0);
  });

  it('suggests the agreement draft only when the 14 days are over and the survey is verified, and Terima follows up with the PIC', async () => {
    // Handed over 9 Nov: the 14 days end 23 Nov.
    const ready = await seed({ fullName: 'Calon Siap', stage: 'NEGOTIATION', picAccountId: BUDI });
    const early = await seed({ fullName: 'Calon Awal', stage: 'NEGOTIATION', picAccountId: BUDI });
    const noSurvey = await seed({ fullName: 'Calon Tanpa Survei', stage: 'PRESENTATION', picAccountId: BUDI });
    for (const [p, handedOn] of [[ready, '2026-11-09'], [early, '2026-11-10'], [noSurvey, '2026-11-09']] as const) {
      await db.superuser.prospectusHandover.create({ data: { prospectId: p.id, legalEntityId: A, handedOn, versionLabel: 'v1', sha256: 'a'.repeat(64), receiptRef: 'r', status: 'ACTIVE', recordedBy: ANNA } });
    }
    for (const p of [ready, early]) {
      await db.superuser.prospectChecklist.create({ data: { prospectId: p.id, legalEntityId: A, item: 'FIELD_SURVEY', status: 'VERIFIED', updatedBy: ANNA, verifiedBy: ANNA, verifiedAt: new Date('2026-11-16T03:00:00Z') } });
    }
    await db.superuser.prospectChecklist.create({ data: { prospectId: noSurvey.id, legalEntityId: A, item: 'FIELD_SURVEY', status: 'SUBMITTED', updatedBy: ANNA } });
    expect(await makeSuggestions(db.app, LATER)).toEqual({ created: 1, withdrawn: 0 });
    const s = (await open())[0]!;
    expect(s).toMatchObject({ prospectId: ready.id, kind: 'SEND_AGREEMENT', text: 'Kirim draf perjanjian', basis: 'Masa 14 hari selesai 23 Nov; survei lokasi terverifikasi 16 Nov', picAccountId: null });
    // A day later the early one is ready too.
    expect(await makeSuggestions(db.app, at(300 + 24 * 60))).toEqual({ created: 1, withdrawn: 0 });
    expect(await acceptSuggestion(ctx(ANNA), s.id, ACTIVE)).toMatchObject({ ok: true });
    const fu = await db.superuser.prospectFollowUp.findFirstOrThrow({ where: { prospectId: ready.id } });
    expect(fu).toMatchObject({ assignedTo: BUDI, createdBy: ANNA });
    // The prospect moves on (Closing): the other open suggestion would be withdrawn once its condition ends.
    await db.superuser.prospect.update({ where: { id: early.id }, data: { stage: 'WON' } });
    expect(await makeSuggestions(db.app, at(300 + 24 * 60))).toEqual({ created: 0, withdrawn: 1 });
  });

  it('is not readable or writable outside the entity scope', async () => {
    await seed();
    await queueLead('081200000018');
    await makeSuggestions(db.app, LATER);
    expect(await db.app.prospectSuggestion.count()).toBe(0); // no scope set: nothing
    await expect(db.app.prospectSuggestion.create({ data: { legalEntityId: A, prospectId: (await open())[0]!.prospectId, kind: 'SEND_AGREEMENT', text: 't', basis: 'b' } })).rejects.toThrow();
  });
});
