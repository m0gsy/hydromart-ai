import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildAssumptions, defaultEntries } from './assumptions';
import { createReader, LastGood } from '@/lib/read/client';
import { Run } from '@/lib/read/load';
import { envelope, fakeApi, NOW, SCOPE } from '@/lib/read/test-api';

const read = vi.hoisted(() => ({
  getCurrentDataset: vi.fn(),
  getAssumptions: vi.fn(),
  getMarketRows: vi.fn(),
  pageMarketRows: vi.fn(),
  getCompetitors: vi.fn(),
}));
vi.mock('./read', () => read);

import { buildRows, bulanList, loadAll, loadHeadline, loadPage, loadShared, parseParams, AREAS_PATH, PROSPECTS_PATH } from './wilayah';

const DB = {} as never;
const DATASET = { id: '00000000-0000-4000-8000-0000000000d1', period: '2026-11', release: '2026-11-18.0', attributions: ['Contains data from BPS'] };
const KEC = '3171010';
const mk = (code: string, category: string, over: Record<string, unknown> = {}) => ({
  level: 'kecamatan', code, category, name: `Kecamatan ${code}`, servedByDepot: 'D01', businesses: 10, withPhone: 5, pctWithPhone: 0.5, dataAgeDaysMedian: 30, dataAgeDaysMax: 90, bySource: {}, ...over,
});
const MARKET = [mk(KEC, 'all', { businesses: 40, withPhone: 20 }), mk(KEC, 'kos', { withPhone: 200, businesses: 300 }), mk(KEC, 'pesantren', { withPhone: 40, businesses: 50 }), mk(KEC, 'depot_air', { businesses: 8 })];
const AREA_DAYS = { period: { unit: 'month', from: '2026-10-01', to: '2026-10-31' } };
const r01 = envelope({ metricId: 'R-01', ...AREA_DAYS, unit: 'orang', value: { total: 9, cells: [{ id: KEC, customers: 7, orders: 20, galon: 80 }, { id: '3171020', customers: null, flag: 'kurang dari 3', orders: null, galon: null }] } });
const r02 = envelope({ metricId: 'R-02', ...AREA_DAYS, unit: 'orang', value: { total: 3, cells: [{ id: KEC, people: 3 }] } });
const b = (id: string, v: unknown) => envelope({ metricId: id, period: { unit: 'month', from: '2026-11-01', to: '2026-11-30' }, unit: 'usaha', value: v });
const DEPOTS = [{ depotId: '11111111-1111-4111-8111-111111111111', code: 'D01', label: 'Depot Satu' }, { depotId: '22222222-2222-4222-8222-222222222222', code: 'D02', label: 'Depot Dua' }];

function serve(over: Record<string, () => { status?: number; body?: unknown }> = {}) {
  const api = fakeApi({
    [SCOPE]: () => ({ body: envelope({ metricId: 'meta.scope', unit: 'depot', value: 2, depots: DEPOTS }) }),
    [AREAS_PATH]: (q) => ({ body: q.get('metric') === 'R-01' ? r01 : r02 }),
    [PROSPECTS_PATH]: (q) => ({ body: b(q.get('metric') as string, { total: 4, cells: [{ id: KEC, total: 4 }, { id: null, total: 6, opportunity: true }] }) }),
    ...over,
  });
  const reader = createReader({ apiUrl: 'https://api.example.test', token: 'jwt', account: `a${Math.random()}`, fetchImpl: api.impl, cache: new LastGood(), fresh: new LastGood() });
  return { run: new Run(reader, NOW, 'FINANCE', '/wilayah'), calls: api.calls };
}
const params = { depot: undefined, tingkat: 'kecamatan' as const, bulan: '2026-10', hal: 1 };

beforeAll(() => {
  process.env.HYDROMART_API_URL = 'https://api.example.test';
});
beforeEach(() => {
  vi.clearAllMocks();
  read.getCurrentDataset.mockResolvedValue(DATASET);
  read.getAssumptions.mockResolvedValue(buildAssumptions(2, '2026-10', defaultEntries()));
  read.getMarketRows.mockResolvedValue(MARKET);
  read.pageMarketRows.mockResolvedValue({ rows: [MARKET[0]], total: 120 });
  read.getCompetitors.mockResolvedValue(new Map([[KEC, 8]]));
});
afterEach(() => vi.unstubAllGlobals());

describe('parseParams', () => {
  it('lists 12 closed months from the 8th rule and falls back on anything else', () => {
    const months = bulanList(NOW);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe('2026-10');
    expect(months[11]).toBe('2025-11');
    const p = parseParams({ tingkat: 'rt', bulan: '2020-01', depot: '../x', hal: '-4' }, NOW);
    expect(p).toEqual({ depot: undefined, tingkat: 'kecamatan', bulan: '2026-10', hal: 1 });
    for (const hal of ['99999999999', '1e400', 'Infinity', '1.5', '0', '100001']) expect(parseParams({ hal }, NOW).hal).toBe(1);
    expect(parseParams({ hal: '100000' }, NOW).hal).toBe(100000);
    expect(parseParams({ tingkat: 'sel', bulan: '2026-08', depot: 'luar', hal: '3' }, NOW)).toEqual({ depot: '', tingkat: 'sel', bulan: '2026-08', hal: 3 });
    expect(parseParams({ depot: 'D01' }, NOW).depot).toBe('D01');
    expect(parseParams({ depot: 'BKS-Puri Gading' }, NOW).depot).toBe('BKS-Puri Gading');
  });
});

describe('loadShared', () => {
  it('asks scope plus the five answers of the level (6 calls) and treats an ok R-02 as network-wide', async () => {
    const { run, calls } = serve();
    const sh = await loadShared(run, DB, params, 'kecamatan');
    expect(calls).toHaveLength(6);
    expect(sh?.networkWide).toBe(true);
    expect(sh?.depots.map((d) => d.code)).toEqual(['D01', 'D02']);
    expect(sh?.filter).toEqual({});
    expect(calls.find((c) => c.query.get('metric') === 'B-01')?.query.get('month')).toBe('2026-11');
    expect(calls.find((c) => c.query.get('metric') === 'B-02')?.query.get('month')).toBe('2026-10');
  });
  it('a held R-02 for the scoped reason makes the caller scoped: servedByDepotIn the scope, no luar', async () => {
    const scoped = envelope({ metricId: 'R-02', status: 'ditahan', reason: 'Permintaan yang belum terlayani tidak melekat pada satu depot', value: null });
    const { run } = serve({ [AREAS_PATH]: () => ({ body: scoped }) });
    const sh = await loadShared(run, DB, { ...params, depot: '' }, 'kecamatan');
    expect(sh?.networkWide).toBe(false);
    expect(sh?.depot).toBeUndefined();
    expect(sh?.filter).toEqual({ servedByDepotIn: ['D01', 'D02'] });
  });
  it('a depot outside the picker is ignored; one in it filters', async () => {
    expect((await loadShared(serve().run, DB, { ...params, depot: 'D99' }, 'kecamatan'))?.filter).toEqual({});
    expect((await loadShared(serve().run, DB, { ...params, depot: 'D02' }, 'kecamatan'))?.filter).toEqual({ servedByDepot: 'D02' });
    expect((await loadShared(serve().run, DB, { ...params, depot: '' }, 'kecamatan'))?.filter).toEqual({ servedByDepot: '' });
  });
  it('is null with no dataset', async () => {
    read.getCurrentDataset.mockResolvedValue(null);
    expect(await loadShared(serve().run, DB, params, 'kecamatan')).toBeNull();
  });
  it('every hydromart call failing still loads the market side with no usable source', async () => {
    const { run } = serve({ [SCOPE]: () => ({ status: 500 }), [AREAS_PATH]: () => ({ status: 500 }), [PROSPECTS_PATH]: () => ({ status: 404 }) });
    const sh = await loadShared(run, DB, params, 'kecamatan');
    expect(sh?.networkWide).toBe(false);
    expect(sh?.asked.r01.data).toBeNull();
    expect(sh?.asked.b01.note).toContain('belum ada data');
  });
});

describe('rows', () => {
  it('joins market code to hydromart id: published, held, absent as 0 (ok) and the B2C block', async () => {
    const sh = await loadShared(serve().run, DB, params, 'kecamatan');
    if (!sh) throw new Error('no shared');
    const rows = await buildRows(DB, sh, 'kecamatan', [MARKET[0] as never, { ...(MARKET[0] as object), code: '3171020' } as never, { ...(MARKET[0] as object), code: '3171099' } as never], sh.asked);
    expect(rows[0]).toMatchObject({ code: KEC, r01: { kind: 'value', v: 7 }, orders: { kind: 'value', v: 20 }, r02: { kind: 'value', v: 3 }, b01: { kind: 'value', v: 4 } });
    expect(rows[0]?.counts).toMatchObject({ kos: 300, pesantren: 50, depot_air: 8 });
    expect(rows[0]?.volume).toBeCloseTo(415.68 + 249.408, 6);
    expect(rows[0]?.b2c?.reason).toBe('bps');
    expect(rows[1]?.r01).toEqual({ kind: 'held' });
    expect(rows[1]?.b2c?.aktual).toBeNull();
    expect(rows[2]?.r01).toEqual({ kind: 'value', v: 0 });
  });
  it('B-columns read none when prospects answer 404', async () => {
    const sh = await loadShared(serve({ [PROSPECTS_PATH]: () => ({ status: 404 }) }).run, DB, params, 'kecamatan');
    if (!sh) throw new Error('no shared');
    const [row] = await buildRows(DB, sh, 'kecamatan', [MARKET[0] as never], sh.asked);
    expect([row?.b01, row?.b02, row?.b03]).toEqual([{ kind: 'none' }, { kind: 'none' }, { kind: 'none' }]);
    expect(row?.r01.kind).toBe('value');
  });
  it('loadPage clamps the page to the last and reads 50 per page', async () => {
    const sh = await loadShared(serve().run, DB, params, 'kecamatan');
    if (!sh) throw new Error('no shared');
    const page = await loadPage(DB, sh, 'kecamatan', 9);
    expect(page).toMatchObject({ total: 120, pages: 3, hal: 3 });
    expect(read.pageMarketRows).toHaveBeenLastCalledWith(DB, expect.objectContaining({ category: 'all' }), 3, 50);
  });
  it('loadAll flags truncation at the row cap', async () => {
    const sh = await loadShared(serve().run, DB, params, 'kecamatan');
    if (!sh) throw new Error('no shared');
    read.getMarketRows.mockImplementation(async (_db: unknown, f: { category?: string; limit: number }) => (f.category === 'all' ? Array.from({ length: 4 }, (_, i) => mk(`31710${i}0`, 'all')) : []));
    const out = await loadAll(DB, sh, 'kecamatan', sh.asked, 3);
    expect(out.rows).toHaveLength(3);
    expect(out.truncated).toBe(true);
  });
});

describe('headline', () => {
  it('caps a depot at its capacity, leaves the unserved bucket uncapped, and carries the fixed cost apart', async () => {
    const sh = await loadShared(serve().run, DB, params, 'kecamatan');
    if (!sh) throw new Error('no shared');
    const all = [mk('a', 'kos', { withPhone: 6000 }), mk('b', 'kos', { withPhone: 2000, servedByDepot: '' }), mk('a', 'depot_air', { withPhone: 9 })];
    read.getMarketRows.mockImplementation(async (_d: unknown, f: { category?: string }) => all.filter((r) => r.category === f.category));
    const h = await loadHeadline(DB, sh);
    const d01 = h.depots.find((d) => d.code === 'D01');
    const luar = h.depots.find((d) => d.code === null);
    expect(d01?.p.volumeTanpaBatas).toBeCloseTo(6000 * 0.6 * 0.1 * 0.8 * 10 * 4.33, 6);
    expect(d01?.p.volume).toBeCloseTo(8000, 6);
    expect(d01?.p.factor).toBeLessThan(1);
    expect(d01?.p.fixedCost).toBe(12_000_000);
    expect(luar?.p.factor).toBe(1);
    expect(luar?.p.fixedCost).toBe(0);
    expect(h.truncated).toBe(false);
    // one read per B2B category, never the all or non-B2B rows
    const cats = read.getMarketRows.mock.calls.map((c) => (c[1] as { category?: string }).category);
    expect(cats).toHaveLength(13);
    expect(cats).not.toContain('all');
    expect(cats).not.toContain('depot_air');
  });
  it('says truncated when one category reaches the cap', async () => {
    const sh = await loadShared(serve().run, DB, params, 'kecamatan');
    if (!sh) throw new Error('no shared');
    read.getMarketRows.mockImplementation(async (_d: unknown, f: { category?: string }) => (f.category === 'kos' ? Array.from({ length: 20_000 }, (_, i) => mk(`c${i}`, 'kos')) : []));
    expect((await loadHeadline(DB, sh)).truncated).toBe(true);
  });
});

describe('the market filter when hydromart is unreadable', () => {
  const filterOf = async (over: Parameters<typeof serve>[0]) => {
    const { run } = serve(over);
    const sh = await loadShared(run, DB, params, 'kecamatan');
    if (!sh) throw new Error('no shared');
    await loadPage(DB, sh, 'kecamatan', 1);
    return { sh, f: read.pageMarketRows.mock.calls.at(-1)?.[1] as Record<string, unknown> };
  };
  it('scope 500 and R-02 down: no depot filter reaches the market read, and luar stays hidden', async () => {
    const { sh, f } = await filterOf({ [SCOPE]: () => ({ status: 500 }), [AREAS_PATH]: () => ({ status: 500 }) });
    expect(f).not.toHaveProperty('servedByDepotIn');
    expect(f).not.toHaveProperty('servedByDepot');
    expect(sh.networkWide).toBe(false);
  });
  it('scope 500 alone (R-02 ok) is network: no filter', async () => {
    const { f } = await filterOf({ [SCOPE]: () => ({ status: 500 }) });
    expect(f).not.toHaveProperty('servedByDepotIn');
  });
  it('R-02 down but scope answers depots: those depots are the filter', async () => {
    const { f } = await filterOf({ [AREAS_PATH]: () => ({ status: 500 }) });
    expect(f.servedByDepotIn).toEqual(['D01', 'D02']);
  });
  it('R-02 answers the scoped reason: the filter is the scope', async () => {
    const scoped = envelope({ metricId: 'R-02', status: 'ditahan', reason: 'Permintaan yang belum terlayani tidak melekat pada satu depot', value: null });
    const { f } = await filterOf({ [AREAS_PATH]: () => ({ body: scoped }) });
    expect(f.servedByDepotIn).toEqual(['D01', 'D02']);
  });
});
