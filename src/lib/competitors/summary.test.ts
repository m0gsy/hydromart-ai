import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/llm/call', () => ({ askLlm: vi.fn() }));
import { askLlm } from '@/lib/llm/call';

import { buildSummary, movesOf, narrate, priceGroups, purgeOld, runWeekly, type Summary } from './summary';

const WEEK = '2026-11-23'; // a Monday
const NOW = new Date('2026-11-22T23:30:00Z'); // 06:30 WIB, Monday 23 Nov
const ENTITY = '00000000-0000-4000-8000-000000000080';

describe('the price groups', () => {
  const rows = (product: string, prices: (number | null)[]) => prices.map((priceIdr) => ({ product, priceIdr }));
  it('gives min, median and max from 3 sightings, and withholds the figures of a smaller group', () => {
    const [refill, , ongkir] = priceGroups([...rows('ISI_ULANG_19L', [7000, 5000, 6000, null]), ...rows('ONGKIR_ANTAR', [2000, 3000])]);
    expect(refill).toEqual({ product: 'ISI_ULANG_19L', n: 3, min: 5000, median: 6000, max: 7000 });
    expect(ongkir).toEqual({ product: 'ONGKIR_ANTAR', n: 2, min: null, median: null, max: null });
  });
  it('takes the middle of two for an even group and always lists the three products', () => {
    const groups = priceGroups(rows('GALON_BARU', [40_000, 42_000, 44_000, 50_000]));
    expect(groups.map((g) => g.product)).toEqual(['ISI_ULANG_19L', 'GALON_BARU', 'ONGKIR_ANTAR']);
    expect(groups[1]).toMatchObject({ n: 4, median: 43_000 });
  });
});

describe('the kecamatan that moved', () => {
  it('lists the largest rises and falls with names, ties by code, and counts a missing side as zero', () => {
    const now = new Map([['A', 9], ['B', 5], ['C', 2], ['D', 4]]);
    const before = new Map([['A', 4], ['B', 5], ['C', 6], ['E', 3], ['D', 1]]);
    const { up, down } = movesOf(now, before, new Map([['A', 'Alfa'], ['C', 'Cakra']]));
    expect(up).toEqual([{ code: 'A', name: 'Alfa', from: 4, to: 9 }, { code: 'D', name: 'D', from: 1, to: 4 }]);
    expect(down).toEqual([{ code: 'C', name: 'Cakra', from: 6, to: 2 }, { code: 'E', name: 'E', from: 3, to: 0 }]);
  });
  it('keeps ten of each', () => {
    const now = new Map(Array.from({ length: 15 }, (_, i) => [`K${String(i).padStart(2, '0')}`, i + 1]));
    expect(movesOf(now, new Map(), new Map()).up).toHaveLength(10);
  });
});

type Row = Record<string, unknown>;
const dataset = (id: string, period: string, uploadedAt: string) => ({
  id, period, runDate: `${period}-01`, release: '', generatedAt: new Date(uploadedAt), rowCount: 1,
  counts: {}, bbox: null, attributions: [], thirdPartyCostIdr: 0, runReport: null, uploadedByRole: 'MARKETING', uploadedAt: new Date(uploadedAt),
});
const marketRow = (code: string, name: string, businesses: number, category: string) => ({
  level: 'KECAMATAN', code, category, name, servedByDepot: '', businesses, withPhone: 0, pctWithPhone: { toString: () => '0' }, dataAgeDaysMedian: null, dataAgeDaysMax: null, bySource: {},
});
function fakeDb(over: { sightings?: Row[]; weekly?: Row | null; assumptions?: Row[] } = {}) {
  const created: Row[] = [];
  const logs: Row[] = [];
  const db = {
    marketCurrent: { findUnique: vi.fn(async () => ({ id: 1, datasetId: 'new', dataset: dataset('new', '2026-11', '2026-11-05T00:00:00Z') })) },
    marketDataset: { findMany: vi.fn(async () => [dataset('new', '2026-11', '2026-11-05T00:00:00Z'), dataset('old', '2026-10', '2026-10-05T00:00:00Z')]) },
    marketRow: {
      findMany: vi.fn(async ({ where }: { where: { datasetId: string; category: string } }) =>
        where.datasetId === 'new'
          ? [marketRow('3171', 'Menteng', 9, 'depot_air'), marketRow('3172', 'Gambir', 2, 'depot_air')]
          : [marketRow('3171', 'Menteng', 4, 'depot_air'), marketRow('3172', 'Gambir', 5, 'depot_air')],
      ),
    },
    assumptionVersion: { findFirst: vi.fn(async () => null) },
    assumptionValue: { findMany: vi.fn(async () => []) },
    competitor: { count: vi.fn(async () => 2), deleteMany: vi.fn<(a: Record<string, unknown>) => Promise<{ count: number }>>(async () => ({ count: 1 })) },
    competitorSighting: { count: vi.fn(async () => 5), findMany: vi.fn(async () => over.sightings ?? []), deleteMany: vi.fn<(a: Record<string, unknown>) => Promise<{ count: number }>>(async () => ({ count: 3 })) },
    competitorWeekly: {
      findUnique: vi.fn(async () => over.weekly ?? null),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => (created.push(...data), { count: 1 })),
    },
    agentWorkLog: { create: vi.fn(async ({ data }: { data: Row }) => logs.push(data)) },
  };
  return { db: db as never, raw: db, created, logs };
}
const sightings = (prices: number[]) => prices.map((priceIdr) => ({ product: 'ISI_ULANG_19L', priceIdr }));

beforeEach(() => vi.mocked(askLlm).mockReset());

describe('the summary of a week', () => {
  it('compares the two newest datasets, counts last week, and sets the refill price against the assumptions', async () => {
    const { db } = fakeDb({ sightings: sightings([6500, 7500, 7000]) });
    const s = await buildSummary(db, WEEK);
    expect(s).toMatchObject({ period: '2026-11', previousPeriod: '2026-10', newCompetitors: 2, sightings: 5, narrative: null });
    expect(s.up).toEqual([{ code: '3171', name: 'Menteng', from: 4, to: 9 }]);
    expect(s.down).toEqual([{ code: '3172', name: 'Gambir', from: 5, to: 2 }]);
    expect(s.prices[0]).toMatchObject({ n: 3, median: 7000 });
    expect(s.hydromartRefillIdr).toBeNull(); // no stored assumption version: the code default 7000 is never compared
    expect(s.refillGapIdr).toBeNull();
  });

  it('sets the refill price against a stored assumption, and reads each dataset once', async () => {
    const { db, raw } = fakeDb({ sightings: sightings([6500, 7500, 7000]) });
    raw.assumptionVersion.findFirst.mockResolvedValue({ id: 'v1', number: 3, effectiveFrom: '2026-11' } as never);
    raw.assumptionValue.findMany.mockResolvedValue([{ key: 'priceIdr', scope: 'seg:DEPOT', num: { toString: () => '8000' }, text: null, source: 'TYPED' }] as never);
    const s = await buildSummary(db, WEEK);
    expect(s).toMatchObject({ hydromartRefillIdr: 8000, refillGapIdr: -1000 });
    expect(raw.marketRow.findMany).toHaveBeenCalledTimes(2);
    expect(raw.marketRow.findMany.mock.calls.every((c) => !('code' in (c[0] as { where: object }).where))).toBe(true);
  });

  it('omits the gap when fewer than 3 prices were seen, and the moves when there is no earlier dataset', async () => {
    const { db, raw } = fakeDb({ sightings: sightings([6500, 7500]) });
    raw.marketDataset.findMany.mockResolvedValue([dataset('new', '2026-11', '2026-11-05T00:00:00Z')] as never);
    const s = await buildSummary(db, WEEK);
    expect(s.refillGapIdr).toBeNull();
    expect(s.previousPeriod).toBeNull();
    expect(s.up).toEqual([]);
  });

  it('names no competitor anywhere in what it stores', async () => {
    const { db } = fakeDb();
    expect(JSON.stringify(await buildSummary(db, WEEK))).not.toMatch(/Depot Air Segar/);
  });
});

describe('the retention', () => {
  it('deletes sightings older than 24 months and inactive competitors never sighted', async () => {
    const { db, raw } = fakeDb();
    expect(await purgeOld(db, '2026-11-23')).toEqual({ sightings: 3, competitors: 1 });
    expect(raw.competitorSighting.deleteMany).toHaveBeenCalledWith({ where: { seenOn: { lt: '2024-11-23' } } });
    expect(raw.competitor.deleteMany.mock.calls[0]![0]).toMatchObject({ where: { active: false, sightings: { none: {} } } });
  });
});

describe('the weekly run', () => {
  it('stores one row, logs the work once, and a rerun changes nothing', async () => {
    const first = fakeDb();
    expect(await runWeekly(first.db, WEEK, { now: NOW, llm: null })).toEqual({ weekStart: WEEK, new: 2, sightings: 5, kecUp: 1, llm: 0, purged: 4 });
    expect(first.created).toHaveLength(1);
    expect(first.logs).toEqual([expect.objectContaining({ agentId: 'riset-pasar', kind: 'COMPETITOR_WEEKLY', outcome: 'DONE', summary: `week=${WEEK} new=2 sightings=5 kec_up=1 llm=0` })]);
    const again = fakeDb({ weekly: { weekStart: WEEK, summary: first.created[0]!.summary } });
    expect(await runWeekly(again.db, WEEK, { now: NOW, llm: null })).toMatchObject({ new: 2, sightings: 5, kecUp: 1 });
    expect(again.created).toEqual([]);
    expect(again.logs).toEqual([]);
  });

  it('adds the narrative from the model when it is clean, with the request private and every figure a slot', async () => {
    vi.mocked(askLlm).mockResolvedValue({ ok: true, text: 'Pekan ini usaha depot air bertambah di Menteng.', costMicroIdr: 5n } as never);
    const { db, created, logs } = fakeDb();
    expect(await runWeekly(db, WEEK, { now: NOW, llm: { entityId: ENTITY } })).toMatchObject({ llm: 1 });
    expect((created[0]!.summary as Summary).narrative).toBe('Pekan ini usaha depot air bertambah di Menteng.');
    const request = vi.mocked(askLlm).mock.calls[0]![1];
    expect(request).toMatchObject({ purpose: 'agent:riset-pasar', personalData: false, trail: { legalEntityIds: [ENTITY] } });
    expect(Object.keys(request.numbers ?? {})).toEqual(['naik', 'turun', 'baru', 'amatan']);
    expect(JSON.stringify(request.messages)).not.toMatch(/Depot Air Segar/);
    expect(logs[0]).toMatchObject({ costMicroIdr: 5n, summary: expect.stringContaining('llm=1') });
  });

  it.each([
    ['a refusal', { ok: false, reason: 'CAPPED' }],
    ['a stray digit', { ok: false, reason: 'STRAY_NUMBER' }],
    ['forbidden wording', { ok: true, text: 'Dijamin untung besar.' }],
  ])('keeps the template alone after %s', async (_n, answer) => {
    vi.mocked(askLlm).mockResolvedValue(answer as never);
    const { db, created } = fakeDb();
    expect(await runWeekly(db, WEEK, { now: NOW, llm: { entityId: ENTITY } })).toMatchObject({ llm: 0 });
    expect((created[0]!.summary as Summary).narrative).toBeNull();
  });

  it('narrate refuses a long answer', async () => {
    vi.mocked(askLlm).mockResolvedValue({ ok: true, text: 'a'.repeat(601) } as never);
    const s = await buildSummary(fakeDb().db, WEEK);
    expect((await narrate(fakeDb().db, s, ENTITY)).text).toBeNull();
  });
});
