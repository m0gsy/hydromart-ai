import { describe, expect, it, vi } from 'vitest';

import { loadLocations, retryPublication, setLocationActive, setPaused } from './admin';
import type { GbpClient } from './client';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const boss = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };
const who = { sub: ID(2), role: 'DIREKTUR' };

describe('loading locations', () => {
  it('upserts each place without ever switching one on, for aiTeamManage only', async () => {
    const upsert = vi.fn(async () => ({}));
    const db = { gbpLocation: { upsert } } as never;
    const client = { listLocations: vi.fn(async () => ({ ok: true, data: [{ name: 'locations/1', title: 'A', verified: true }] })) } as unknown as GbpClient;
    expect(await loadLocations(db, marketing, client)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await loadLocations(db, boss, client)).toMatchObject({ ok: true, done: 'LOADED' });
    expect(upsert).toHaveBeenCalledWith({ where: { googleName: 'locations/1' }, create: { googleName: 'locations/1', title: 'A', verified: true }, update: { title: 'A', verified: true } });
    const down = { listLocations: async () => ({ ok: false, permanent: true, status: 403, code: 'PERMISSION_DENIED' }) } as unknown as GbpClient;
    expect(await loadLocations(db, boss, down)).toEqual({ ok: false, error: 'GOOGLE_FAILED' });
  });
});

describe('switching a location on', () => {
  it('only a verified one, only by aiTeamManage', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const db = { gbpLocation: { updateMany } } as never;
    expect(await setLocationActive(db, marketing, ID(1), true)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setLocationActive(db, boss, 'x', true)).toEqual({ ok: false, error: 'NO_ITEM' });
    await setLocationActive(db, boss, ID(1), true);
    expect(updateMany).toHaveBeenLastCalledWith({ where: { id: ID(1), verified: true }, data: { active: true } });
    updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await setLocationActive(db, boss, ID(1), true)).toEqual({ ok: false, error: 'NOT_VERIFIED' });
    await setLocationActive(db, boss, ID(1), false);
    expect(updateMany).toHaveBeenLastCalledWith({ where: { id: ID(1) }, data: { active: false } });
  });
});

describe('pausing and releasing', () => {
  it('lets any team member pause but only aiTeamManage release, and logs who', async () => {
    const updateMany = vi.fn<(a: { data: { paused: boolean } }) => Promise<{ count: number }>>(async () => ({ count: 1 }));
    const create = vi.fn(async () => ({}));
    const db = { gbpState: { updateMany }, agentWorkLog: { create } } as never;
    expect(await setPaused(db, who, finance, true)).toMatchObject({ ok: true, done: 'PAUSED' });
    expect(await setPaused(db, who, finance, false)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setPaused(db, who, { ...finance, read: false }, true)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setPaused(db, who, boss, false)).toMatchObject({ ok: true, done: 'RELEASED' });
    expect(updateMany.mock.calls.map((c) => c[0].data.paused)).toEqual([true, false]);
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ agentId: 'reputasi', kind: 'GBP_RELEASED', summary: `by=${who.sub}` }) });
  });
});

describe('Coba lagi', () => {
  it('requeues a definitely failed publication of that item with no tries used, for writers', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const count = vi.fn(async () => 0);
    const db = { gbpPublication: { updateMany, count } } as never;
    expect(await retryPublication(db, finance, ID(5), ID(1))).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await retryPublication(db, marketing, ID(5), 'x')).toEqual({ ok: false, error: 'NO_ITEM' });
    expect(await retryPublication(db, marketing, ID(5), ID(1))).toMatchObject({ ok: true, done: 'RETRIED' });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: ID(1), contentItemId: ID(5), status: 'FAILED', NOT: { errorCode: 'AMBIGUOUS' } }, data: { status: 'QUEUED', attempts: 0, errorCode: null, startedAt: null } });
    updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await retryPublication(db, marketing, ID(5), ID(1))).toEqual({ ok: false, error: 'WRONG_STATE' });
  });

  it('re-sends a possibly live (AMBIGUOUS) post only with the confirmation that Google was checked', async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const count = vi.fn(async () => 1);
    const db = { gbpPublication: { updateMany, count } } as never;
    expect(await retryPublication(db, marketing, ID(5), ID(1))).toEqual({ ok: false, error: 'NEED_CHECK' });
    updateMany.mockResolvedValueOnce({ count: 1 });
    expect(await retryPublication(db, marketing, ID(5), ID(1), true)).toMatchObject({ ok: true, done: 'RETRIED' });
    expect(updateMany).toHaveBeenLastCalledWith({ where: { id: ID(1), contentItemId: ID(5), status: 'FAILED' }, data: expect.any(Object) });
  });
});
