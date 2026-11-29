import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { applySuggestedField, createProspect, type Ctx, setAssessment } from '@/lib/crm/service';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-27 PR-C on real Postgres: accepting a suggestion goes through the existing prospect update as the person (so the score is the one the scoring code
// computes for the accepted value) with a "diisi dari saran AI" history row, and the stage stays; a PROPOSAL draft goes with its quote (FK cascade); the channel check admits the two DM channels.
const A = randomUUID();
const ANNA = randomUUID();
let db: FreshDatabase;

describeDb('AI-27: the assist suggestions and the proposal summary on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
    await db.superuser.$executeRawUnsafe(`INSERT INTO crm_legal_entities (legal_entity_id) VALUES ('${A}') ON CONFLICT DO NOTHING`);
  }, 180_000);
  afterAll(async () => db?.drop());

  const ctx = (): Ctx => ({ db: db.app, legalEntityIds: [A], actor: ANNA });
  let seq = 0;
  async function prospect() {
    const r = await createProspect(ctx(), { legalEntityId: A, fullName: 'Calon Satu', city: 'Bogor', source: 'WA_NUMBER_3', phones: [{ number: `0811000${10000 + ++seq}` }] });
    if (!('prospectId' in r)) throw new Error(JSON.stringify(r));
    return r.prospectId;
  }
  const row = (id: string) => db.superuser.prospect.findUniqueOrThrow({ where: { id } });

  it('goes through the existing update: the field, the score the scoring code computes, the stage unchanged, a history row saying where it came from', async () => {
    const id = await prospect();
    await db.superuser.prospect.update({ where: { id }, data: { scoreValue: 41, scoreLabel: 'WARM' } });
    const before = await row(id);
    expect(await applySuggestedField(ctx(), id, { field: 'capitalRange', value: 'R250_500M' })).toEqual({ ok: true });
    const after = await row(id);
    expect(after.capitalRange).toBe('R250_500M');
    expect(after.stage).toBe(before.stage);
    // rescored: the score is the deterministic one, not the stale 41 (a second rescore by the same code changes nothing)
    expect(after.scoredAt).not.toBeNull();
    expect(await setAssessment(ctx(), id, { seriousness: after.seriousness, responsiveness: after.responsiveness })).toEqual({ ok: true });
    const again = await row(id);
    expect([again.scoreValue, again.scoreLabel]).toEqual([after.scoreValue, after.scoreLabel]);
    const history = await db.superuser.prospectHistory.findMany({ where: { prospectId: id, kind: 'DETAILS' } });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ byAccountId: ANNA });
    expect(history[0]!.note).toMatch(/Kisaran modal: .* menjadi .* [(]diisi dari saran AI[)]$/);
    // the same value again writes nothing more
    expect(await applySuggestedField(ctx(), id, { field: 'capitalRange', value: 'R250_500M' })).toEqual({ ok: true });
    expect(await db.superuser.prospectHistory.count({ where: { prospectId: id, kind: 'DETAILS' } })).toBe(1);
  });

  it('seriousness goes through setAssessment, rescored, with the same note', async () => {
    const id = await prospect();
    expect(await applySuggestedField(ctx(), id, { field: 'seriousness', value: 'HIGH' })).toEqual({ ok: true });
    const after = await row(id);
    expect([after.seriousness, after.stage, after.scoredAt === null]).toEqual(['HIGH', 'NEW', false]);
    const history = await db.superuser.prospectHistory.findMany({ where: { prospectId: id, kind: 'ASSESSMENT' } });
    expect(history).toHaveLength(1);
    expect(history[0]!.note).toBe('(diisi dari saran AI)');
  });

  it('refuses a finished prospect and one outside the caller entities', async () => {
    const id = await prospect();
    await db.superuser.prospect.update({ where: { id }, data: { stage: 'LOST' } });
    expect(await applySuggestedField(ctx(), id, { field: 'startPlan', value: 'M1_3' })).toEqual({ ok: false, error: 'PROSPECT_CLOSED' });
    expect(await applySuggestedField({ ...ctx(), legalEntityIds: [randomUUID()] }, id, { field: 'startPlan', value: 'M1_3' })).toEqual({ ok: false, error: 'NOT_FOUND' });
  });

  it('admits IG and FB as channels for the day a DM ingress exists, and nothing else, and ties a PROPOSAL draft to its quote with a cascade', async () => {
    const draft = (channel: string) =>
      withLegalEntities(db.app, [A], (tx) => tx.assistDraft.create({ data: { legalEntityId: A, kind: 'REPLY', channel, body: 'Halo.', citedClaimIds: [], model: 'm', requestedBy: ANNA }, select: { id: true } }));
    await expect(draft('IG')).resolves.toBeTruthy();
    await expect(draft('FB')).resolves.toBeTruthy();
    await expect(draft('TG')).rejects.toThrow();
    const fk = await db.superuser.$queryRawUnsafe<{ rule: string; def: string }[]>(
      `SELECT confdeltype::text AS rule, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'assist_drafts_quote_id_fkey'`,
    );
    expect(fk).toHaveLength(1);
    expect(fk[0]!.rule).toBe('c');
    expect(fk[0]!.def).toContain('(quote_id, legal_entity_id)');
  });

  it('deletes a PROPOSAL draft with its quote, and a draft cannot point at another entity quote', async () => {
    const B = randomUUID();
    await db.superuser.$executeRawUnsafe(`INSERT INTO crm_legal_entities (legal_entity_id) VALUES ('${B}') ON CONFLICT DO NOTHING`);
    const id = await prospect();
    const template = await db.superuser.quoteTemplate.create({ data: { kind: 'PROPOSAL', number: 9027, title: 'T', blocks: [], createdBy: ANNA, lastEditedBy: ANNA } });
    const quote = await db.superuser.quote.create({
      data: { prospectId: id, legalEntityId: A, kind: 'PROPOSAL', status: 'DRAFT', templateId: template.id, templateNumber: 9027, prospectusVersionLabel: 'v1', handoverId: randomUUID(), snapshot: [], claimIds: [], snapshotSha256: 'a'.repeat(64), earliestSignOn: '2026-11-01', validUntil: '2026-12-01', createdBy: ANNA },
    });
    const make = (entity: string, quoteId: string) =>
      withLegalEntities(db.app, [entity], (tx) => tx.assistDraft.create({ data: { legalEntityId: entity, kind: 'PROPOSAL', channel: 'WA3', body: 'Ringkasan.', citedClaimIds: [], model: 'm', requestedBy: ANNA, quoteId }, select: { id: true } }));
    await expect(make(B, quote.id)).rejects.toThrow();
    const draft = await make(A, quote.id);
    expect(await db.superuser.assistDraft.count({ where: { id: draft.id } })).toBe(1);
    await db.superuser.quote.delete({ where: { id: quote.id } });
    expect(await db.superuser.assistDraft.count({ where: { id: draft.id } })).toBe(0);
  });
});
