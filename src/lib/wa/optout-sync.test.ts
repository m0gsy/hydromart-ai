import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const tx = {
  waOptout: { createMany: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  waMessage: { findMany: vi.fn(), updateMany: vi.fn() },
  $executeRaw: vi.fn(),
};
const state = { findUnique: vi.fn(), upsert: vi.fn() };
const db = { waSyncState: state } as unknown as PrismaClient;
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (t: unknown) => unknown) => work(tx) }));
const { pullOptOuts, pushOptOuts, sendAlarm } = vi.hoisted(() => ({ pullOptOuts: vi.fn(), pushOptOuts: vi.fn(), sendAlarm: vi.fn() }));
vi.mock('./hd', () => ({ pullOptOuts, pushOptOuts }));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));

import { pullPeer, pushDue, recordResume, recordStop } from './optout-sync';

const ENTITY = '33333333-4444-4555-8666-777777777777';
const now = new Date('2026-11-29T05:00:00Z');
const ctx = { db, cfg: { legalEntityId: ENTITY }, now: () => now };
const item = (n: number, over: Record<string, unknown> = {}) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, seq: n, phone: '6281234567890', purpose: 'MARKETING' as const, granted: false, source: 'APP', recordedAt: '2026-11-29T04:00:00.000Z', ...over });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  tx.waOptout.createMany.mockResolvedValue({ count: 0 });
  tx.waOptout.findMany.mockResolvedValue([]);
  tx.waMessage.findMany.mockResolvedValue([]);
  state.findUnique.mockResolvedValue({ afterSeq: 5000n });
  sendAlarm.mockResolvedValue(true);
});

describe('recordStop and recordResume', () => {
  it('writes both purposes as a revoke, once per message, with the utility row born confirmed and the marketing row waiting for HD', async () => {
    await recordStop(tx as never, ENTITY, '6281234567890', 'wamid.S', now);
    expect(tx.waOptout.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ purpose: 'UTILITY', granted: false, source: 'KEYWORD', sourceRef: 'wamid.S:UTILITY', pushedAt: now }),
        expect.objectContaining({ purpose: 'MARKETING', granted: false, source: 'KEYWORD', sourceRef: 'wamid.S:MARKETING', pushedAt: null }),
      ],
      skipDuplicates: true,
    });
  });
  it('cancels every queued template to that phone and gives each reservation back', async () => {
    tx.waMessage.findMany.mockResolvedValue([
      { id: 'a', monthKey: '2026-11', category: 'UTILITY' },
      { id: 'b', monthKey: '2026-11', category: 'UTILITY' },
    ]);
    tx.waMessage.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await recordStop(tx as never, ENTITY, '6281234567890', 'wamid.S', now);
    expect(tx.waMessage.findMany.mock.calls[0]![0].where).toMatchObject({ kind: 'TEMPLATE', status: 'QUEUED', conversation: { contact: { phone: '6281234567890' } } });
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
  });
  it('resumes only the purposes given, and writes nothing for none', async () => {
    expect(await recordResume(tx as never, ENTITY, '62', 'wamid.M', now, [])).toBe(false);
    expect(tx.waOptout.createMany).not.toHaveBeenCalled();
    expect(await recordResume(tx as never, ENTITY, '62', 'wamid.M', now, ['MARKETING'])).toBe(true);
    expect(tx.waOptout.createMany.mock.calls[0]![0].data).toEqual([expect.objectContaining({ purpose: 'MARKETING', granted: true, pushedAt: null })]);
  });
});

describe('pushDue', () => {
  const row = (n: number, over: Record<string, unknown> = {}) => ({ id: `r${n}`, seq: BigInt(n), phone: '6281234567890', purpose: 'MARKETING', granted: false, recordedAt: new Date(now.getTime() - 5_000), ...over });
  it('pushes the marketing rows as wa2:<seq> and confirms them all (utility rows never leave)', async () => {
    tx.waOptout.findMany.mockResolvedValue([row(7), row(8, { purpose: 'UTILITY' })]);
    pushOptOuts.mockResolvedValue({ ok: true });
    expect(await pushDue(ctx)).toBe(2);
    expect(pushOptOuts).toHaveBeenCalledWith([{ eventId: 'wa2:7', phone: '6281234567890', purpose: 'MARKETING', granted: false, recordedAt: new Date(now.getTime() - 5_000).toISOString() }], expect.anything());
    expect(tx.waOptout.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['r7', 'r8'] }, pushedAt: null }, data: { pushedAt: now } });
  });
  it('does not call HD for utility rows alone', async () => {
    tx.waOptout.findMany.mockResolvedValue([row(8, { purpose: 'UTILITY' })]);
    expect(await pushDue(ctx)).toBe(1);
    expect(pushOptOuts).not.toHaveBeenCalled();
  });
  it('leaves rows unconfirmed when HD fails, and alarms once an hour when one has waited over a minute (no number in it)', async () => {
    tx.waOptout.findMany.mockResolvedValue([row(7, { recordedAt: new Date(now.getTime() - 90_000) })]);
    pushOptOuts.mockResolvedValue({ ok: false, error: 'HTTP_503' });
    expect(await pushDue(ctx)).toBe(0);
    expect(await pushDue(ctx)).toBe(0);
    expect(tx.waOptout.updateMany).not.toHaveBeenCalled();
    expect(sendAlarm).not.toHaveBeenCalledTimes(2);
    const texts = sendAlarm.mock.calls.map((c) => String(c[0])).join();
    expect(texts).not.toContain('6281234567890');
  });
  it('does nothing when nothing waits', async () => {
    expect(await pushDue(ctx)).toBe(0);
    expect(pushOptOuts).not.toHaveBeenCalled();
  });
});

describe('pullPeer', () => {
  it('reads from cursor - 1000, stores only the rows it does not have by id, then moves the cursor', async () => {
    pullOptOuts.mockResolvedValue({ ok: true, items: [item(4500), item(5100), item(5200, { source: 'AIWEB' })], nextAfter: 5200 });
    tx.waOptout.findMany.mockResolvedValue([{ sourceRef: item(4500).id }]);
    tx.waOptout.createMany.mockResolvedValue({ count: 1 });
    expect(await pullPeer(ctx)).toBe(1);
    expect(pullOptOuts).toHaveBeenCalledWith(4000, expect.anything());
    const stored = tx.waOptout.createMany.mock.calls[0]![0].data as { sourceRef: string; source: string; pushedAt: Date }[];
    expect(stored.map((s) => s.sourceRef)).toEqual([item(5100).id]);
    expect(stored[0]).toMatchObject({ source: 'HD_SYNC', pushedAt: now });
    expect(state.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: { afterSeq: 5200, lastOkAt: now, lastError: null } }));
  });
  it('follows full pages, up to 5 per tick, continuing from the last nextAfter', async () => {
    const page = (from: number) => ({ ok: true, items: Array.from({ length: 500 }, (_, i) => item(from + i)), nextAfter: from + 499 });
    pullOptOuts.mockImplementation(async (after: number) => page(after + 1));
    await pullPeer(ctx);
    expect(pullOptOuts.mock.calls.map((c) => c[0])).toEqual([4000, 4500, 5000, 5500, 6000]);
    expect(pullOptOuts).toHaveBeenCalledTimes(5);
  });
  it('never moves the cursor past the largest seq it received, and alarms when HD runs ahead', async () => {
    pullOptOuts.mockResolvedValue({ ok: true, items: [item(5100)], nextAfter: 9000 });
    tx.waOptout.createMany.mockResolvedValue({ count: 1 });
    await pullPeer({ ...ctx, alarm: sendAlarm });
    expect(state.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: expect.objectContaining({ afterSeq: 5100 }) }));
    expect(sendAlarm).toHaveBeenCalledOnce();
  });
  it('never moves the cursor backwards on an empty page', async () => {
    pullOptOuts.mockResolvedValue({ ok: true, items: [], nextAfter: 4000 });
    await pullPeer(ctx);
    expect(state.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: expect.objectContaining({ afterSeq: 5000 }) }));
  });
  it('stores the error and leaves the cursor and the last good time alone when HD cannot be read (templates then fail closed)', async () => {
    pullOptOuts.mockResolvedValue({ ok: false, error: 'HTTP_503' });
    expect(await pullPeer(ctx)).toBe(0);
    expect(state.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { lastErrorAt: now, lastError: 'HTTP_503' } }));
    expect(tx.waOptout.createMany).not.toHaveBeenCalled();
  });
  it('starts at 0 with no state row', async () => {
    state.findUnique.mockResolvedValue(null);
    pullOptOuts.mockResolvedValue({ ok: true, items: [], nextAfter: 0 });
    await pullPeer(ctx);
    expect(pullOptOuts).toHaveBeenCalledWith(0, expect.anything());
  });
});
