import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const { pushDue, pullPeer, processBacklog, sendDue, sendAlarm, finishDue, purgeAbandoned, runSequences, closeIdle, runReminders } = vi.hoisted(() => ({ runReminders: vi.fn(), closeIdle: vi.fn(), pushDue: vi.fn(), pullPeer: vi.fn(), processBacklog: vi.fn(), sendDue: vi.fn(), sendAlarm: vi.fn(), finishDue: vi.fn(), purgeAbandoned: vi.fn(), runSequences: vi.fn() }));
vi.mock('./sales/sequences', () => ({ runSequences }));
vi.mock('./sales/inbound', () => ({ finishDue, purgeAbandoned }));
vi.mock('./optout-sync', () => ({ pushDue, pullPeer }));
vi.mock('./cs', () => ({ closeIdle }));
vi.mock('./inbound', () => ({ processBacklog }));
vi.mock('./send', () => ({ sendDue }));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));
vi.mock('@/lib/events/config', () => ({ n8nConfig: () => null }));

vi.mock('./sales/booking', () => ({ bookingOn: () => false, purgeSlots: vi.fn(), runReminders }));

import { waSweeper } from './sweep';

const query = vi.fn();
const stopped = vi.fn();
const db = { $queryRaw: query, killSwitch: { count: stopped } } as unknown as PrismaClient;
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
  stopped.mockResolvedValue(0);
  for (const [k, v] of Object.entries({ ...READY })) vi.stubEnv(k, v);
});

describe('waSweeper', () => {
  it('touches nothing, not even the database, while WA2_ENABLED is blank or the set is incomplete', async () => {
    vi.stubEnv('WA2_ENABLED', '');
    await waSweeper(db)();
    vi.stubEnv('WA2_ENABLED', 'true');
    vi.stubEnv('WA2_WABA_ID', '');
    await waSweeper(db)();
    for (const job of [pushDue, pullPeer, processBacklog, sendDue, closeIdle, query]) expect(job).not.toHaveBeenCalled();
  });
  it('runs its jobs every tick and the purge every 6 hours', async () => {
    let t = 1_000_000;
    const tick = waSweeper(db, () => t);
    await tick();
    t += 30_000;
    await tick();
    expect([pushDue, pullPeer, processBacklog, sendDue].map((j) => j.mock.calls.length)).toEqual([2, 2, 2, 2]);
    // Each purge round is two queries: the wa retention and, AI-19b, the assist drafts' (a no-op while none exist).
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.map((c) => String((c[0] as string[]).join('?')))).toEqual([expect.stringContaining('wa_purge_expired'), expect.stringContaining('assist_purge_expired')]);
    t += 6 * 3_600_000;
    await tick();
    expect(query).toHaveBeenCalledTimes(4);
    // The idle close rides the purge round, before the purge (owner, 23 Dec 2026): once per 6 hours, number 2's entity.
    expect(closeIdle).toHaveBeenCalledTimes(2);
    // number 2's config (a CS config carries no `line`; only number 3's says SALES)
    expect(closeIdle.mock.calls[0]![0].cfg).toMatchObject({ ready: true, legalEntityId: READY.WA2_LEGAL_ENTITY_ID });
    expect(closeIdle.mock.calls[0]![0].cfg).not.toHaveProperty('line');
    expect(closeIdle.mock.invocationCallOrder[0]!).toBeLessThan(query.mock.invocationCallOrder[0]!);
  });
  it('logs how many chats the idle close closed (a number only), and nothing when it closed none', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    closeIdle.mockResolvedValue(3);
    await waSweeper(db)();
    expect(warn).toHaveBeenCalledWith('wa sweep: idle close closed 3 conversation(s) on number 2');
    warn.mockClear();
    closeIdle.mockResolvedValue(0);
    await waSweeper(db)();
    expect(warn).not.toHaveBeenCalled();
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

describe('waSweeper for the SALES line (number 3)', () => {
  const SALES = {
    WA3_ENABLED: 'true',
    WA3_ACCESS_TOKEN: 'A'.repeat(40),
    WA3_APP_SECRET: 's'.repeat(40),
    WA3_VERIFY_TOKEN: 'v'.repeat(40),
    WA3_PHONE_NUMBER_ID: '888999000',
    WA3_WABA_ID: '300400500',
    WA3_GRAPH_VERSION: 'v21.0',
    WA3_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777778',
  };
  it('touches nothing while WA3_ENABLED is blank, even with number 2 switched on', async () => {
    await waSweeper(db, undefined, 'SALES')();
    for (const job of [pushDue, pullPeer, processBacklog, sendDue, finishDue, purgeAbandoned, runSequences, closeIdle, query]) expect(job).not.toHaveBeenCalled();
  });
  it('runs the backlog, the hand-over and the send queue for its own entity, and no STOP sync with number 1', async () => {
    for (const [k, v] of Object.entries(SALES)) vi.stubEnv(k, v);
    await waSweeper(db, undefined, 'SALES')();
    expect(pushDue).not.toHaveBeenCalled();
    expect(pullPeer).not.toHaveBeenCalled();
    for (const job of [processBacklog, finishDue, runSequences, sendDue]) expect(job).toHaveBeenCalledOnce();
    expect(processBacklog.mock.calls[0]![0].cfg).toMatchObject({ line: 'SALES', legalEntityId: SALES.WA3_LEGAL_ENTITY_ID });
    expect(String(query.mock.calls[0]![1])).toBe(SALES.WA3_LEGAL_ENTITY_ID); // the purge function, called for number 3's entity
    expect(purgeAbandoned).toHaveBeenCalledOnce();
    // Owner, 24 Dec 2026: number 3's quiet chats close too, before its purge, for its own entity.
    expect(closeIdle).toHaveBeenCalledOnce();
    expect(closeIdle.mock.calls[0]![0].cfg).toMatchObject({ line: 'SALES', legalEntityId: SALES.WA3_LEGAL_ENTITY_ID });
    expect(closeIdle.mock.invocationCallOrder[0]!).toBeLessThan(query.mock.invocationCallOrder[0]!);
  });
  it('holds the follow-ups or the reminders while a person has that agent stopped, and nothing else', async () => {
    for (const [k, v] of Object.entries(SALES)) vi.stubEnv(k, v);
    const only = (id: string) => stopped.mockImplementation(async ({ where }: { where: { scope: string } }) => (where.scope === `agent:${id}` ? 1 : 0));
    only('tindak-lanjut');
    await waSweeper(db, undefined, 'SALES')();
    expect(runSequences).not.toHaveBeenCalled();
    expect(runReminders).toHaveBeenCalledOnce();
    only('penjadwal');
    await waSweeper(db, undefined, 'SALES')();
    expect(runSequences).toHaveBeenCalledOnce();
    expect(runReminders).toHaveBeenCalledOnce();
    for (const job of [processBacklog, finishDue, sendDue]) expect(job).toHaveBeenCalledTimes(2);
  });
  it('alarms as number 3, and a failing job of number 3 does not silence the same job of number 2', async () => {
    for (const [k, v] of Object.entries(SALES)) vi.stubEnv(k, v);
    sendDue.mockRejectedValue(Object.assign(new Error('x'), { name: 'PrismaError' }));
    await waSweeper(db, undefined, 'SALES')();
    await waSweeper(db)();
    expect(sendAlarm.mock.calls.map((c) => String(c[0]).slice(0, 25))).toEqual(['WhatsApp nomor 3: the sen', 'WhatsApp nomor 2: the sen']);
  });
});

