import { describe, expect, it, vi } from 'vitest';
import { parseDelivery } from '@/lib/events/contract';
import { AGENT_NOTICE_EVENT, queueAgentNotice } from './notice';

const fakeDb = (count = 1) => {
  const createMany = vi.fn(async () => ({ count }));
  return { db: { hdEvent: { createMany } } as never, createMany };
};

describe('queueAgentNotice', () => {
  it('writes one pending event with ids and a kind only, named by its key', async () => {
    const { db, createMany } = fakeDb();
    const now = new Date('2026-11-27T00:00:00Z');
    expect(await queueAgentNotice(db, { kind: 'FLAG', agentId: 'keuangan', agentName: 'Keuangan', bossRole: 'FINANCE', key: 'flag:keuangan:2026-11-27' }, now)).toBe(true);
    const { data, skipDuplicates } = (createMany.mock.calls[0] as unknown as [{ data: Record<string, unknown>[]; skipDuplicates: boolean }])[0];
    expect(skipDuplicates).toBe(true);
    expect(data[0]).toMatchObject({
      eventId: 'ai-agent-notice:flag:keuangan:2026-11-27',
      event: AGENT_NOTICE_EVENT,
      occurredAt: now,
      state: 'PENDING',
      data: { agentId: 'keuangan', agentName: 'Keuangan', kind: 'FLAG', bossRole: 'FINANCE' },
    });
  });

  it('is false when the key was queued before, and refuses a key that is not one', async () => {
    expect(await queueAgentNotice(fakeDb(0).db, { kind: 'CAP_REACHED', agentId: 'keuangan', agentName: 'Keuangan', key: 'cap:keuangan:2026-11' })).toBe(false);
    await expect(queueAgentNotice(fakeDb().db, { kind: 'STOPPED', agentId: 'keuangan', agentName: 'Keuangan', key: 'a b' })).rejects.toThrow('notice key');
  });
});

describe('the ai.agent_notice event in the contract', () => {
  const ID = '7d0c8a52-5f5e-4c51-9a4e-2b9e0f6f3a11';
  const read = (data: Record<string, unknown>, eventId = 'ai-agent-notice:cap:keuangan:2026-11') =>
    parseDelivery(JSON.stringify({ id: ID, event: AGENT_NOTICE_EVENT, occurredAt: '2026-11-27T00:00:00.000Z', eventId, data }), 'internal');

  it('passes on exactly the ids and the kind', () => {
    expect(read({ agentId: 'keuangan', agentName: 'Keuangan', kind: 'CAP_REACHED', bossRole: 'FINANCE', reason: 'never forwarded' })).toMatchObject({
      kind: 'known',
      payload: { agentId: 'keuangan', agentName: 'Keuangan', kind: 'CAP_REACHED', bossRole: 'FINANCE' },
    });
  });

  it('knows the notice that posts are ready', () => {
    expect(read({ agentId: 'konten', agentName: 'Konten', kind: 'CONTENT_READY' }, 'ai-agent-notice:content-ready:2026-11-27').kind).toBe('known');
  });

  it('knows the notice that ad variants wait for approval', () => {
    expect(read({ agentId: 'iklan', agentName: 'Iklan', kind: 'AD_READY' }, 'ai-agent-notice:ad-ready:2026-11-27').kind).toBe('known');
  });

  it.each([
    [{ agentId: 'Keuangan', agentName: 'Keuangan', kind: 'FLAG' }],
    [{ agentId: 'keuangan', agentName: 'Keuangan: rahasia', kind: 'FLAG' }],
    [{ agentId: 'keuangan', agentName: 'Keuangan', kind: 'LAINNYA' }],
    [{ agentId: 'keuangan', agentName: 'Keuangan', kind: 'FLAG', bossRole: 'a b' }],
  ])('refuses %j', (data) => {
    expect(read(data).kind).not.toBe('known');
  });

  it('is never taken from the signed ingress', () => {
    const body = JSON.stringify({ id: ID, event: AGENT_NOTICE_EVENT, occurredAt: '2026-11-27T00:00:00.000Z', eventId: 'ai-agent-notice:x', data: { agentId: 'keuangan', agentName: 'Keuangan', kind: 'FLAG' } });
    expect(parseDelivery(body).kind).toBe('ignored');
  });
});
