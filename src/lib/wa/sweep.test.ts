import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const { pushDue, pullPeer, processBacklog, sendDue, sendAlarm } = vi.hoisted(() => ({ pushDue: vi.fn(), pullPeer: vi.fn(), processBacklog: vi.fn(), sendDue: vi.fn(), sendAlarm: vi.fn() }));
vi.mock('./optout-sync', () => ({ pushDue, pullPeer }));
vi.mock('./inbound', () => ({ processBacklog }));
vi.mock('./send', () => ({ sendDue }));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));
vi.mock('@/lib/events/config', () => ({ n8nConfig: () => null }));

import { waSweeper } from './sweep';

const query = vi.fn();
const db = { $queryRaw: query } as unknown as PrismaClient;
const READY = {
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'A'.repeat(40),
  WA2_APP_SECRET: 's'.repeat(40),
  WA2_VERIFY_TOKEN: 'v'.repeat(40),
  WA2_PHONE_NUMBER_ID: '555666777',
  WA2_WABA_ID: '100200300',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777777',
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  sendAlarm.mockResolvedValue(true);
  query.mockResolvedValue([]);
  for (const [k, v] of Object.entries({ ...READY })) vi.stubEnv(k, v);
});

describe('waSweeper', () => {
  it('touches nothing, not even the database, while WA2_ENABLED is blank or the set is incomplete', async () => {
    vi.stubEnv('WA2_ENABLED', '');
    await waSweeper(db)();
    vi.stubEnv('WA2_ENABLED', 'true');
    vi.stubEnv('WA2_WABA_ID', '');
    await waSweeper(db)();
    for (const job of [pushDue, pullPeer, processBacklog, sendDue, query]) expect(job).not.toHaveBeenCalled();
  });
  it('runs its jobs every tick and the purge every 6 hours', async () => {
    let t = 1_000_000;
    const tick = waSweeper(db, () => t);
    await tick();
    t += 30_000;
    await tick();
    expect([pushDue, pullPeer, processBacklog, sendDue].map((j) => j.mock.calls.length)).toEqual([2, 2, 2, 2]);
    expect(query).toHaveBeenCalledTimes(1);
    t += 6 * 3_600_000;
    await tick();
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('keeps going when one job throws, and alarms with the error name only (once an hour per job)', async () => {
    const boom = Object.assign(new Error('could not reach 6281234567890'), { name: 'PrismaError' });
    pullPeer.mockRejectedValue(boom);
    const tick = waSweeper(db);
    await tick();
    await tick();
    expect(sendDue).toHaveBeenCalledTimes(2);
    expect(sendAlarm).toHaveBeenCalledOnce();
    expect(String(sendAlarm.mock.calls[0]![0])).toContain('PrismaError');
    expect(String(sendAlarm.mock.calls[0]![0])).not.toContain('6281234567890');
  });
});
