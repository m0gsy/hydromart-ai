import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';

import { approveTarget, rejectTarget } from './control';
import { loadDecisions } from './angka-load';
import { logWork, sourcesOk } from './spend';
import { proposeWeeklyTargets } from './team';

const ID = '00000000-0000-4000-8000-000000000001';
const who = { sub: '00000000-0000-4000-8000-0000000000aa', role: 'DIREKTUR' };
const manage = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const reader = { read: true, manage: false, stop: false, role: 'MARKETING' };
const fake = (count = 1) => {
  const updateMany = vi.fn(async () => ({ count }));
  return { db: { weeklyTarget: { updateMany } } as unknown as PrismaClient, updateMany };
};

describe('rejecting a proposed target', () => {
  it('writes who, when and the note, on a target nobody decided or one in force automatically, which loses approvedAt', async () => {
    const { db, updateMany } = fake();
    const now = new Date('2026-11-18T03:00:00Z');
    expect(await rejectTarget(db, who, manage, ID, '  angka terlalu tinggi untuk minggu libur  ', now)).toEqual({ ok: true, done: 'TARGET_REJECTED' });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: ID, rejectedAt: null, OR: [{ approvedAt: null }, { approvedBy: null }] }, data: { approvedAt: null, rejectedBy: who.sub, rejectedAt: now, rejectedNote: 'angka terlalu tinggi untuk minggu libur' } });
  });
  it('answers ALREADY_DONE for a rejected target or one a person approved', async () => {
    expect(await rejectTarget(fake(0).db, who, manage, ID, 'alasan')).toEqual({ ok: false, error: 'ALREADY_DONE' });
  });
  it('needs the manage right, a real id, and a note of 1 to 300 characters', async () => {
    const { db, updateMany } = fake();
    expect(await rejectTarget(db, who, reader, ID, 'alasan')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await rejectTarget(db, who, manage, 'x', 'alasan')).toEqual({ ok: false, error: 'NO_DRAFT' });
    expect(await rejectTarget(db, who, manage, ID, '   ')).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await rejectTarget(db, who, manage, ID, 'a'.repeat(301))).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(updateMany).not.toHaveBeenCalled();
  });
  it('refuses a note with a banned word, a link, an e-mail or a phone number', async () => {
    const { db, updateMany } = fake();
    for (const note of ['pasti untung kalau begini', 'lihat https://x.test', 'hubungi a@b.test', 'telepon 0812 3456 7890']) {
      expect(await rejectTarget(db, who, manage, ID, note), note).toEqual({ ok: false, error: 'BAD_TEXT' });
    }
    expect(updateMany).not.toHaveBeenCalled();
  });
  it('approving never touches a rejected target', async () => {
    const { db, updateMany } = fake();
    await approveTarget(db, who, manage, ID);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: ID, approvedAt: null, rejectedAt: null } }));
  });
});

describe('a weekly target in force by itself', () => {
  it('is created in force, with nobody as its approver', async () => {
    const createMany = vi.fn<(a: { data: Record<string, unknown>[] }) => Promise<{ count: number }>>(async () => ({ count: 1 }));
    const db = { agent: { findMany: async () => [{ id: 'konten' }] }, weeklyTarget: { createMany }, agentWorkLog: { count: async () => 0, create: async () => ({}) } } as never;
    const now = new Date('2026-11-15T23:45:00Z');
    expect(await proposeWeeklyTargets(db, '2026-11-16', now)).toEqual({ proposed: 1 });
    const row = createMany.mock.calls[0]![0].data[0]!;
    expect(row.approvedAt).toBe(now);
    expect(row.approvedBy).toBeUndefined();
  });
  it('is not counted as a decision a person made: an approval needs an approver', async () => {
    const findMany = vi.fn<(a: { where: unknown }) => Promise<never[]>>(async () => []);
    const none = { findMany: async () => [] };
    await loadDecisions({ contentItem: none, adVariant: none, weeklyTarget: { findMany } } as never, new Date('2026-11-18T03:00:00Z'));
    const at = { gte: expect.any(Date), lt: expect.any(Date) };
    expect(findMany.mock.calls[0]![0].where).toEqual({ OR: [{ approvedAt: at, approvedBy: { not: null } }, { rejectedAt: at }] });
  });
});

describe('the sources of a work log line', () => {
  const ok = [{ label: 'Prospektus versi 3', ref: 'prospectus:3' }];
  it('are at most 10 short labels and refs, nothing else', () => {
    expect(sourcesOk(ok)).toBe(true);
    expect(sourcesOk(Array.from({ length: 11 }, () => ok[0] as (typeof ok)[number]))).toBe(false);
    expect(sourcesOk([{ label: '', ref: 'a' }])).toBe(false);
    expect(sourcesOk([{ label: 'a'.repeat(81), ref: 'a' }])).toBe(false);
    expect(sourcesOk([{ label: 'Nama <b>', ref: 'a' }])).toBe(false);
    expect(sourcesOk([{ label: 'a', ref: 'two words' }])).toBe(false);
    expect(sourcesOk([{ label: 'a', ref: 'a', extra: 'x' } as never])).toBe(false);
  });
  it('are written with the reference and the sensitive mark, and refused when malformed', async () => {
    const create = vi.fn(async () => ({}));
    const db = { agentWorkLog: { create } } as never;
    await logWork(db, { agentId: 'konten', kind: 'CONTENT_DRAFT', summary: 'n=1', outcome: 'DONE', sources: ok, ref: { type: 'CONTENT', id: ID }, sensitive: true });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ sources: ok, refType: 'CONTENT', refId: ID, sensitive: true }) });
    await expect(logWork(db, { agentId: 'konten', kind: 'CONTENT_DRAFT', summary: 'n=1', outcome: 'DONE', sources: [{ label: 'x y <', ref: 'a' }] })).rejects.toThrow();
    await expect(logWork(db, { agentId: 'konten', kind: 'CONTENT_DRAFT', summary: 'n=1', outcome: 'DONE', ref: { type: 'content', id: ID } })).rejects.toThrow();
    expect(create).toHaveBeenCalledTimes(1);
  });
});
