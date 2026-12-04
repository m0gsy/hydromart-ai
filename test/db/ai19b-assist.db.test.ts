import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { takeSlot } from '@/app/asisten/draf-limits';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-19 PR-B on real Postgres: assist_drafts (FORCE RLS per legal entity; a draft cannot point at another entity's chat), the two agents
// built, and assist_purge_expired (discarded at once; FAQ/REPLY 24 h unused or 7 days after use; a SUMMARY with the conversation's messages).
// created_at takes the DATABASE clock, so every row a test needs in the past is moved there with an explicit UPDATE, with N.5 h margins.
const A: string = randomUUID();
const B: string = randomUUID();
const ME = randomUUID();
const HOUR = 3_600_000;
let db: FreshDatabase;
const scoped = <T>(work: Parameters<typeof withLegalEntities<T>>[2], entity = A) => withLegalEntities(db.app, [entity], work);

const chat = async (entity: string, phone: string, over: Record<string, unknown> = {}) => {
  const contact = await scoped((tx) => tx.waContact.create({ data: { legalEntityId: entity, phone }, select: { id: true } }), entity);
  return scoped((tx) => tx.waConversation.create({ data: { legalEntityId: entity, contactId: contact.id, state: 'WAITING_CS', handoffAt: new Date(), windowUntil: new Date(Date.now() + 24 * HOUR), ...over }, select: { id: true } }), entity);
};
const draft = (conversationId: string | null, kind: 'FAQ' | 'REPLY' | 'SUMMARY', over: Record<string, unknown> = {}, entity = A) =>
  scoped((tx) => tx.assistDraft.create({ data: { legalEntityId: entity, conversationId, kind, channel: 'WA2', body: 'Halo [NAMA].', citedClaimIds: [], model: 'm', requestedBy: ME, ...over }, select: { id: true } }), entity);
const ago = (id: string, hours: number, column: 'created_at' | 'used_at' = 'created_at') =>
  db.superuser.$executeRawUnsafe(`UPDATE assist_drafts SET ${column} = now() - interval '${hours} hours' WHERE id = '${id}'`);
const left = async () => (await db.superuser.assistDraft.findMany({ select: { id: true } })).map((d) => d.id).sort();
const purge = async () => (await db.app.$queryRaw<{ n: number }[]>`SELECT assist_purge_expired(${A}::uuid) AS n`)[0]!.n;

describeDb('AI-19 PR-B: the assist drafts on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
    await db.superuser.$executeRawUnsafe(`INSERT INTO crm_legal_entities (legal_entity_id) VALUES ('${A}'), ('${B}') ON CONFLICT DO NOTHING`);
  }, 180_000);
  afterAll(async () => db?.drop());

  it('has the two assist agents built, seeded with Rp300.000 each, and no cap row = no spend', async () => {
    const rows = await db.app.agent.findMany({ where: { id: { in: ['cs-faq', 'sales-asisten'] } }, orderBy: { id: 'asc' } });
    expect(rows.map((a) => [a.id, a.build])).toEqual([['cs-faq', 'BUILT'], ['sales-asisten', 'BUILT']]);
    const caps = await db.app.agentSpendCap.findMany({ where: { agentId: { in: ['cs-faq', 'sales-asisten'] } }, orderBy: { agentId: 'asc' } });
    expect(caps.map((c) => [c.agentId, c.monthlyCapMicroIdr])).toEqual([['cs-faq', 300_000_000_000n], ['sales-asisten', 300_000_000_000n]]);
    await db.superuser.$executeRawUnsafe(`DELETE FROM agent_spend_caps WHERE agent_id IN ('cs-faq', 'sales-asisten')`);
    expect(await db.app.agentSpendCap.count({ where: { agentId: { in: ['cs-faq', 'sales-asisten'] } } })).toBe(0);
  });

  it('keeps a draft inside its entity: another entity sees none, and a draft cannot point at its chat', async () => {
    const c = await chat(A, '6281200000001');
    const d = await draft(c.id, 'FAQ');
    expect(await scoped((tx) => tx.assistDraft.count({ where: { id: d.id } }), B)).toBe(0);
    expect(await db.app.assistDraft.count()).toBe(0); // FORCE RLS: outside withLegalEntities nothing is seen
    await expect(draft(c.id, 'FAQ', {}, B)).rejects.toThrow();
  });

  it('purges by the retention rules, and only what has expired', async () => {
    const c = await chat(A, '6281200000002');
    const fresh = await draft(c.id, 'FAQ');
    const stale = await draft(c.id, 'REPLY');
    const usedSoon = await draft(c.id, 'FAQ', { usedAt: new Date() });
    const usedOld = await draft(c.id, 'FAQ', { usedAt: new Date() });
    const discarded = await draft(c.id, 'FAQ', { discardedAt: new Date() });
    await ago(stale.id, 24.5);
    await ago(usedOld.id, 7 * 24 + 0.5, 'used_at');
    expect(await left()).toEqual(expect.arrayContaining([fresh.id, stale.id, usedSoon.id, usedOld.id, discarded.id]));
    expect(await purge()).toBeGreaterThanOrEqual(3);
    const after = await left();
    expect(after).toContain(fresh.id);
    expect(after).toContain(usedSoon.id);
    for (const gone of [stale.id, usedOld.id, discarded.id]) expect(after).not.toContain(gone);
  });

  it('keeps a summary until its conversation is closed over 90 days, and the cascade takes it with a deleted chat', async () => {
    const open = await chat(A, '6281200000003');
    const old = await chat(A, '6281200000004', { state: 'CLOSED', closedAt: new Date(Date.now() - (90 * 24 + 12) * HOUR) });
    const recent = await chat(A, '6281200000005', { state: 'CLOSED', closedAt: new Date(Date.now() - 10 * 24 * HOUR) });
    const sOpen = await draft(open.id, 'SUMMARY');
    const sOld = await draft(old.id, 'SUMMARY');
    const sRecent = await draft(recent.id, 'SUMMARY');
    await ago(sOpen.id, 30 * 24); // a summary does not expire by its own age
    await purge();
    const after = await left();
    expect(after).toContain(sOpen.id);
    expect(after).toContain(sRecent.id);
    expect(after).not.toContain(sOld.id);
    await db.superuser.$executeRawUnsafe(`DELETE FROM wa_conversations WHERE id = '${recent.id}'`);
    expect(await left()).not.toContain(sRecent.id);
  });

  it('refuses the purge function to a role without a grant on the table', async () => {
    const rows = await db.app.$queryRaw<{ ok: boolean }[]>`SELECT has_function_privilege('public', 'assist_purge_expired(uuid)', 'EXECUTE') AS ok`;
    expect(rows[0]!.ok).toBe(false);
  });

  it('counts every attempt, failed ones too: 1 per chat per 20 s, 30 per person per hour, and two at once take exactly one slot', async () => {
    const person = randomUUID();
    const c = await chat(A, '6281200000006');
    const take = (conversationId: string) => takeSlot(db.app, { entityId: A, personId: person, conversationId, kind: 'FAQ' });
    // Two concurrent calls on one chat: the lock serialises count-and-record, so exactly one gets the slot.
    const both = await Promise.all([take(c.id), take(c.id)]);
    expect(both.filter((r) => 'attemptId' in r)).toHaveLength(1);
    expect(both.filter((r) => 'limit' in r)).toEqual([{ limit: 'LIMIT_CHAT' }]);
    // The attempt ends as a failure and still counts.
    const taken = both.find((r) => 'attemptId' in r) as { attemptId: string };
    await scoped((tx) => tx.assistAttempt.update({ where: { id: taken.attemptId }, data: { outcome: 'NUMBER' } }));
    expect(await take(c.id)).toEqual({ limit: 'LIMIT_CHAT' });
    // Other chats are free of the 20 s rule; the 30th attempt of the hour is the last.
    for (let i = 0; i < 29; i++) expect(await take((await chat(A, `628120${100000 + i}`)).id)).toHaveProperty('attemptId');
    expect(await take((await chat(A, '6281200009999')).id)).toEqual({ limit: 'LIMIT_PERSON' });
    expect(await db.superuser.assistAttempt.count({ where: { requestedBy: person } })).toBe(30);
  });

  it('purges attempts after 24 hours, with the drafts', async () => {
    const person = randomUUID();
    const c = await chat(A, '6281200000007');
    const a = (await takeSlot(db.app, { entityId: A, personId: person, conversationId: c.id, kind: 'SUMMARY' })) as { attemptId: string };
    await db.superuser.$executeRawUnsafe(`UPDATE assist_attempts SET created_at = now() - interval '24.5 hours' WHERE id = '${a.attemptId}'`);
    await purge();
    expect(await db.superuser.assistAttempt.count({ where: { requestedBy: person } })).toBe(0);
  });
});
