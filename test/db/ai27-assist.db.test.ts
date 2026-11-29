import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { applySuggestedField, createProspect, type Ctx } from '@/lib/crm/service';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-27 PR-C on real Postgres: accepting a suggestion writes the one field with a "diisi dari saran AI" history row and never touches the score, the
// label or the stage; a PROPOSAL draft goes with its quote (FK cascade); the channel check admits the two DM channels.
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
  async function prospect() {
    const r = await createProspect(ctx(), { legalEntityId: A, fullName: 'Calon Satu', city: 'Bogor', source: 'WA_NUMBER_3', phones: [{ number: '081100000099' }] });
    if (!('prospectId' in r)) throw new Error(JSON.stringify(r));
    return r.prospectId;
  }
  const row = (id: string) => db.superuser.prospect.findUniqueOrThrow({ where: { id } });

  it('writes the one field with its history row and leaves score, label and stage as they were', async () => {
    const id = await prospect();
    await db.superuser.prospect.update({ where: { id }, data: { scoreValue: 41, scoreLabel: 'WARM', seriousness: 'LOW' } });
    const before = await row(id);
    expect(await applySuggestedField(ctx(), id, { field: 'capitalRange', value: 'R250_500M' })).toEqual({ ok: true });
    const after = await row(id);
    expect(after.capitalRange).toBe('R250_500M');
    expect([after.scoreValue, after.scoreLabel, after.scoredAt, after.stage, after.seriousness]).toEqual([before.scoreValue, before.scoreLabel, before.scoredAt, before.stage, before.seriousness]);
    const history = await db.superuser.prospectHistory.findMany({ where: { prospectId: id, kind: 'DETAILS' } });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ byAccountId: ANNA });
    expect(history[0]!.note).toContain('(diisi dari saran AI)');
    // the same value again writes nothing more
    expect(await applySuggestedField(ctx(), id, { field: 'capitalRange', value: 'R250_500M' })).toEqual({ ok: true });
    expect(await db.superuser.prospectHistory.count({ where: { prospectId: id, kind: 'DETAILS' } })).toBe(1);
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
    const fk = await db.superuser.$queryRawUnsafe<{ rule: string }[]>(
      `SELECT confdeltype AS rule FROM pg_constraint WHERE conname = 'assist_drafts_quote_id_fkey'`,
    );
    expect(fk).toEqual([{ rule: 'c' }]);
  });
});
