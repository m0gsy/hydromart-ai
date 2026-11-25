import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { recordAccessRequest } from '@/lib/access-request/request';
import { describeDb, freshDatabase, type FreshDatabase } from './fresh-db';

const WHO = { sub: '11111111-1111-4111-8111-111111111111', role: 'HEAD_OFFICE' };
const ENTITY = '22222222-2222-4222-8222-222222222222';
let db: FreshDatabase;

describeDb('"Minta akses" on Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.owner.$executeRawUnsafe('TRUNCATE access_requests, hd_events');
  });

  it('writes the request and its event together, as the app role, the event with ids only', async () => {
    const out = await recordAccessRequest(db.app, WHO, { group: 'money', legalEntityIds: [] });
    expect(out.status).toBe('sent');
    const [req] = await db.app.$queryRaw<{ event_id: string; data_group: string }[]>`SELECT event_id, data_group FROM access_requests`;
    const [event] = await db.app.$queryRaw<{ event: string; state: string; data: unknown }[]>`SELECT event, state::text, data FROM hd_events WHERE event_id = ${req!.event_id}`;
    expect(req).toMatchObject({ data_group: 'money' });
    expect(event).toMatchObject({ event: 'ai.access_requested', state: 'PENDING', data: { requesterAccountId: WHO.sub, group: 'money' } });
    expect(Object.keys(event!.data as object).sort()).toEqual(['group', 'requesterAccountId']);
  });

  it('holds the same thing once a day and three requests an hour, even when asked at once', async () => {
    const same = await Promise.all(Array.from({ length: 4 }, () => recordAccessRequest(db.app, WHO, { group: 'hr', legalEntityIds: [] })));
    expect(same.filter((o) => o.status === 'sent')).toHaveLength(1);
    expect(same.filter((o) => o.status === 'again')).toHaveLength(3);

    await recordAccessRequest(db.app, WHO, { group: 'money', legalEntityIds: [] });
    await recordAccessRequest(db.app, WHO, { group: null, legalEntityIds: [ENTITY] });
    expect((await recordAccessRequest(db.app, WHO, { group: 'stock', legalEntityIds: [] })).status).toBe('limit');
    expect((await recordAccessRequest(db.app, { ...WHO, sub: '33333333-3333-4333-8333-333333333333' }, { group: 'stock', legalEntityIds: [] })).status).toBe('sent');
    const [{ n } = { n: -1 }] = await db.owner.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM hd_events WHERE event = 'ai.access_requested'`;
    expect(n).toBe(4);
  });

  it('is a record: the app role may add and read, never change or delete, and a request asks for a group or entities, not both', async () => {
    await recordAccessRequest(db.app, WHO, { group: 'money', legalEntityIds: [] });
    await expect(db.app.$executeRawUnsafe(`UPDATE access_requests SET requester_role = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(db.app.$executeRawUnsafe('DELETE FROM access_requests')).rejects.toThrow(/permission denied/);
    await expect(db.app.$executeRawUnsafe('TRUNCATE access_requests')).rejects.toThrow(/permission denied/);
    const id = '44444444-4444-4444-8444-444444444444';
    await expect(
      db.owner.$executeRawUnsafe(
        `INSERT INTO access_requests (id, requester_id, requester_role, data_group, legal_entity_ids, event_id)
         VALUES ('${id}', '${WHO.sub}', 'X', 'money', ARRAY['${ENTITY}']::uuid[], 'ai-access-request:${id}')`,
      ),
    ).rejects.toThrow(/access_requests_shape/);
    await expect(
      db.owner.$executeRawUnsafe(
        `INSERT INTO access_requests (id, requester_id, requester_role, data_group, legal_entity_ids, event_id)
         VALUES ('${id}', '${WHO.sub}', 'X', 'omzet', '{}', 'ai-access-request:${id}')`,
      ),
    ).rejects.toThrow(/access_requests_shape/);
  });
});
