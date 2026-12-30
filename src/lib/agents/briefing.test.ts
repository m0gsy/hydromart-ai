import { describe, expect, it, vi } from 'vitest';

import { type BriefingBody, composeBriefing, crmFor, decisionsFor, readBriefing, STALE_AFTER_MS } from './briefing';

const E1 = '00000000-0000-4000-8000-000000000001';
const E2 = '00000000-0000-4000-8000-000000000002';
const BODY: BriefingBody = {
  v: 1,
  day: '2026-11-18',
  composedAt: '2026-11-17T23:30:00.000Z',
  decide: [
    { kind: 'PLAFON_AGEN', id: 'p', title: 'Naikkan plafon', createdAt: '2026-11-17T20:00:00.000Z', dueAt: '2026-11-18T20:00:00.000Z' },
    { kind: 'FLAG', id: 'f', title: 'Tanda', createdAt: '2026-11-17T20:00:00.000Z', dueAt: '2026-11-18T20:00:00.000Z' },
    { kind: 'REKENING', id: 'r1', title: 'Rekening A', createdAt: '2026-11-17T20:00:00.000Z', dueAt: '2026-11-18T20:00:00.000Z', entityId: E1 },
    { kind: 'REKENING', id: 'r2', title: 'Rekening B', createdAt: '2026-11-17T20:00:00.000Z', dueAt: '2026-11-18T20:00:00.000Z', entityId: E2 },
  ],
  agents: [],
  off: [],
  cost: null,
  crm: {
    [E1]: { scored: { n: 4, lastWeek: 2 }, onTime: { onTime: 3, of: 4, complete: true, lastWeek: { onTime: 1, of: 2 } }, perLead: null },
    [E2]: { scored: { n: 1, lastWeek: 1 }, onTime: { onTime: 0, of: 1, complete: false, lastWeek: { onTime: 0, of: 0 } }, perLead: null },
  },
  gbp: false,
};

const store = (rows: { date: string; body: unknown; composedAt: Date }[]) =>
  ({ teamBriefing: { findUnique: async ({ where }: { where: { date: string } }) => rows.find((r) => r.date === where.date) ?? null, findFirst: async () => [...rows].sort((a, b) => (a.date < b.date ? 1 : -1))[0] ?? null } }) as never;

describe('readBriefing', () => {
  const at = (iso: string) => new Date(iso);
  it('is fresh while it is today\'s and under 24 hours old', async () => {
    const now = at('2026-11-18T03:00:00Z');
    const s = await readBriefing(store([{ date: '2026-11-18', body: BODY, composedAt: at('2026-11-17T23:30:00Z') }]), now);
    expect(s).toMatchObject({ state: 'fresh', composedAt: at('2026-11-17T23:30:00Z') });
  });
  it('is stale when it is today\'s but over 24 hours old (a rerun at midnight), or when only an older day is stored', async () => {
    const now = at('2026-11-18T05:00:00Z');
    expect((await readBriefing(store([{ date: '2026-11-18', body: BODY, composedAt: new Date(now.getTime() - STALE_AFTER_MS - 60_000) }]), now)).state).toBe('stale');
    expect((await readBriefing(store([{ date: '2026-11-18', body: BODY, composedAt: new Date(now.getTime() - STALE_AFTER_MS) }]), now)).state).toBe('fresh');
    const next = at('2026-11-19T03:00:00Z');
    const s = await readBriefing(store([{ date: '2026-11-18', body: BODY, composedAt: at('2026-11-17T23:30:00Z') }]), next);
    expect(s.state).toBe('stale');
  });
  it('changes day at 17.00 UTC (midnight WIB): a row of the 18th is fresh until 16.59 UTC and a day old after', async () => {
    const rows = [{ date: '2026-11-18', body: BODY, composedAt: at('2026-11-17T23:30:00Z') }];
    expect((await readBriefing(store(rows), at('2026-11-18T16:59:00Z'))).state).toBe('fresh');
    expect((await readBriefing(store(rows), at('2026-11-18T17:00:00Z'))).state).toBe('stale');
  });
  it('is fresh at exactly 24 hours and stale a millisecond later (a row of today that was composed the day before)', async () => {
    const now = at('2026-11-18T05:00:00Z');
    const rows = (ms: number) => [{ date: '2026-11-18', body: BODY, composedAt: new Date(now.getTime() - ms) }];
    expect((await readBriefing(store(rows(STALE_AFTER_MS)), now)).state).toBe('fresh');
    expect((await readBriefing(store(rows(STALE_AFTER_MS + 1)), now)).state).toBe('stale');
  });
  it('is "none" with nothing stored or a body this code does not know', async () => {
    expect(await readBriefing(store([]), at('2026-11-18T03:00:00Z'))).toEqual({ state: 'none' });
    expect(await readBriefing(store([{ date: '2026-11-18', body: { v: 2 }, composedAt: at('2026-11-18T00:00:00Z') }]), at('2026-11-18T03:00:00Z'))).toEqual({ state: 'none' });
  });
});

describe('what one reader sees of the body', () => {
  it('keeps the kinds the reader may decide, and a rekening only inside their entities', () => {
    expect(decisionsFor(BODY, ['PLAFON_AGEN', 'REKENING'], [E1])?.map((d) => d.id)).toEqual(['p', 'r1']);
    expect(decisionsFor(BODY, ['PLAFON_AGEN', 'REKENING'], [])?.map((d) => d.id)).toEqual(['p']);
    expect(decisionsFor(BODY, [], [E1, E2])).toEqual([]);
    expect(decisionsFor({ ...BODY, decide: null }, ['FLAG'], [])).toBeNull();
  });
  it('adds up the reader\'s own entities, and a hole in any of them is no figure', () => {
    expect(crmFor(BODY, [E1, E2])).toMatchObject({ scored: { n: 5, lastWeek: 3 }, onTime: { onTime: 3, of: 5, complete: false, lastWeek: { onTime: 1, of: 2 }, day: '2026-11-17' } });
    expect(crmFor(BODY, [E1])).toMatchObject({ scored: { n: 4 }, onTime: { complete: true } });
    expect(crmFor(BODY, [])).toEqual({ scored: null, onTime: null });
    expect(crmFor(BODY, [E1, '00000000-0000-4000-8000-000000000009'])).toEqual({ scored: null, onTime: null });
    expect(crmFor({ ...BODY, crm: { [E1]: { scored: null, onTime: null, perLead: null } } }, [E1])).toEqual({ scored: null, onTime: null });
  });
});

// Every other read of this fake fails, so its part of the briefing is left out; only the content figures are read.
const failing = async () => Promise.reject(new Error('not in this fake'));
const onlyContent = (models: Record<string, unknown>) => new Proxy(models, { get: (t, k: string) => t[k] ?? (k.startsWith('$') ? failing : new Proxy({}, { get: () => failing })) });
describe('the content figures', () => {
  it('counts a post only when a person decided it: an approval by the checks is nobody\'s decision', async () => {
    const posts = vi.fn(async () => []);
    await composeBriefing(onlyContent({ contentItem: { findMany: posts }, adVariant: { findMany: async () => [] } }) as never, new Date('2026-12-02T00:00:00Z'));
    expect(posts).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ decidedBy: { not: null } }) }));
  });
});
