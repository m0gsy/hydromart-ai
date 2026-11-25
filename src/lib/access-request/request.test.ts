import { describe, expect, it, vi } from 'vitest';
import type { Target } from './target';
import { ACCESS_EVENT, cleanReason, recordAccessRequest } from './request';

const WHO = { sub: '11111111-1111-4111-8111-111111111111', role: 'HEAD_OFFICE' };
const NOW = new Date('2026-11-25T03:00:00.000Z');
const MONEY: Target = { group: 'money', legalEntityIds: [] };

type Row = Record<string, unknown>;

/** A transaction that remembers what it was asked and what it wrote; `counts` answers the two counts in order. */
function fakeDb(counts: [number, number], failOnRequest = false) {
  const log = { executed: 0, created: [] as Row[], events: [] as Row[], wheres: [] as unknown[] };
  const queue = [...counts];
  const tx = {
    $executeRaw: vi.fn(async () => {
      log.executed += 1;
      return 1;
    }),
    accessRequest: {
      count: vi.fn(async ({ where }: { where: unknown }) => {
        log.wheres.push(where);
        return queue.shift() ?? 0;
      }),
      create: vi.fn(async ({ data }: { data: Row }) => {
        if (failOnRequest) throw new Error('db down');
        log.created.push(data);
      }),
    },
    hdEvent: { create: vi.fn(async ({ data }: { data: Row }) => void log.events.push(data)) },
  };
  const db = { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) };
  return { db: db as never, transaction: db.$transaction, log };
}

describe('recordAccessRequest', () => {
  it('writes the request and its event in one transaction, the event with ids only', async () => {
    const { db, transaction, log } = fakeDb([0, 0]);
    const out = await recordAccessRequest(db, WHO, MONEY, 'RAHASIA alasan saya', NOW);
    expect(out.status).toBe('sent');
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(log.executed).toBe(1); // the per-person lock
    const [request] = log.created;
    const [event] = log.events;
    expect(request).toMatchObject({ requesterId: WHO.sub, requesterRole: 'HEAD_OFFICE', dataGroup: 'money', legalEntityIds: [], reason: 'RAHASIA alasan saya' });
    expect(request!.eventId).toBe(`ai-access-request:${request!.id}`);
    expect(event).toMatchObject({ eventId: request!.eventId, event: ACCESS_EVENT, state: 'PENDING', data: { requesterAccountId: WHO.sub, group: 'money' } });
    expect(JSON.stringify(event)).not.toContain('RAHASIA');
  });

  it('names legal entities in the event, and no group', async () => {
    const { db, log } = fakeDb([0, 0]);
    const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    await recordAccessRequest(db, WHO, { group: null, legalEntityIds: ids }, null, NOW);
    expect(log.events[0]!.data).toEqual({ requesterAccountId: WHO.sub, legalEntityIds: ids });
    expect(log.created[0]).toMatchObject({ dataGroup: null, legalEntityIds: ids, reason: null });
  });

  it('answers "again" for the same thing within the day, and writes nothing', async () => {
    const { db, log } = fakeDb([1, 0]);
    expect(await recordAccessRequest(db, WHO, MONEY, null, NOW)).toEqual({ status: 'again' });
    expect(log.created).toEqual([]);
    expect(log.events).toEqual([]);
    expect(log.wheres[0]).toMatchObject({ requesterId: WHO.sub, dataGroup: 'money', legalEntityIds: { equals: [] }, createdAt: { gt: new Date('2026-11-24T03:00:00.000Z') } });
  });

  it('refuses a fourth request in an hour, and writes nothing', async () => {
    const { db, log } = fakeDb([0, 3]);
    expect(await recordAccessRequest(db, WHO, MONEY, null, NOW)).toEqual({ status: 'limit' });
    expect(log.created).toEqual([]);
    expect(log.events).toEqual([]);
    expect(log.wheres[1]).toMatchObject({ createdAt: { gt: new Date('2026-11-25T02:00:00.000Z') } });
  });

  it('takes the third request in an hour', async () => {
    const { db } = fakeDb([0, 2]);
    expect((await recordAccessRequest(db, WHO, MONEY, null, NOW)).status).toBe('sent');
  });

  it('refuses an account that is not an id, before touching the database', async () => {
    const { db, transaction } = fakeDb([0, 0]);
    expect(await recordAccessRequest(db, { sub: 'staff-0', role: 'X' }, MONEY, null, NOW)).toEqual({ status: 'refused' });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('writes no event when the request cannot be written', async () => {
    const { db, log } = fakeDb([0, 0], true);
    await expect(recordAccessRequest(db, WHO, MONEY, null, NOW)).rejects.toThrow('db down');
    expect(log.events).toEqual([]);
  });
});

describe('cleanReason', () => {
  it('keeps what a person wrote, cleaned and cut to 300 characters', () => {
    expect(cleanReason('  butuh   data​ omzet \u0007\nuntuk rapat ')).toBe('butuh data omzet \nuntuk rapat');
    expect(cleanReason('x'.repeat(400))).toHaveLength(300);
    expect(cleanReason('   ')).toBeNull();
    expect(cleanReason(null)).toBeNull();
    expect(cleanReason(42)).toBeNull();
  });
});
