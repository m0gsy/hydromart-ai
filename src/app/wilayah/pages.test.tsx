// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildAssumptions, defaultEntries } from '@/lib/area/assumptions';
import { envelope, fakeApi, NOW, SCOPE } from '@/lib/read/test-api';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
// A new account per test: the reader's 5-minute reuse of settled answers is keyed by account.
const who = vi.hoisted(() => ({ n: 0 }));
vi.mock('@/lib/auth/session', () => ({ requireSession: async () => ({ sub: `u${who.n}`, role: 'FINANCE', depotId: null, exp: 0, token: 'jwt' }) }));
vi.mock('@/lib/db', () => ({ prisma: { tag: 'db' } }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const read = vi.hoisted(() => ({
  getCurrentDataset: vi.fn(),
  getAssumptions: vi.fn(),
  getMarketRows: vi.fn(),
  pageMarketRows: vi.fn(),
  getCompetitors: vi.fn(),
}));
vi.mock('@/lib/area/read', () => read);

import WilayahPage from './page';
import { AREAS_PATH, PROSPECTS_PATH } from '@/lib/area/wilayah';

const ATTRIBUTION = 'Contains data from Badan Pusat Statistik (BPS), via OCHA ROAP / HDX, CC BY-IGO';
const DATASET = { id: '00000000-0000-4000-8000-0000000000d1', period: '2026-11', release: '2026-11-18.0', attributions: [ATTRIBUTION] };
const mk = (code: string, category: string, over: Record<string, unknown> = {}) => ({
  level: 'kecamatan', code, category, name: `Kecamatan Contoh ${code}`, servedByDepot: 'D01', businesses: 10, withPhone: 5, pctWithPhone: 0.5, dataAgeDaysMedian: 30, dataAgeDaysMax: 90, bySource: {}, ...over,
});
const DEPOTS = [{ depotId: '11111111-1111-4111-8111-111111111111', code: 'D01', label: 'Depot Satu' }];
const month = { period: { unit: 'month', from: '2026-10-01', to: '2026-10-31' } };
const R01 = envelope({ metricId: 'R-01', ...month, value: { total: 7, cells: [{ id: '3171010', customers: 7, orders: 20, galon: 80 }, { id: '3171020', customers: null, flag: 'kurang dari 3', orders: null, galon: null }] } });
const R02 = envelope({ metricId: 'R-02', ...month, value: { total: 3, cells: [{ id: '3171010', people: 3 }] } });
const B = (id: string) => envelope({ metricId: id, period: { unit: 'month', from: '2026-11-01', to: '2026-11-30' }, value: { total: 4, cells: [{ id: '3171010', total: 4 }] } });

function serve(over: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({
    [SCOPE]: () => ({ body: envelope({ metricId: 'meta.scope', unit: 'depot', value: 1, depots: DEPOTS }) }),
    [AREAS_PATH]: (q) => ({ body: q.get('metric') === 'R-01' ? R01 : R02 }),
    [PROSPECTS_PATH]: (q) => ({ body: B(q.get('metric') as string) }),
    ...over,
  });
  vi.stubGlobal('fetch', api.impl);
  return api;
}
const ok = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };
async function show(q: Record<string, string> = {}) {
  document.body.innerHTML = renderToStaticMarkup(<>{await WilayahPage({ searchParams: Promise.resolve(q) })}</>);
  return document.body.textContent ?? '';
}

beforeAll(() => {
  process.env.AI_WEB_URL = 'https://ai.example.test';
  process.env.HYDROMART_WEB_URL = 'https://web.example.test';
  process.env.HYDROMART_API_URL = 'https://api.example.test';
});
beforeEach(() => {
  vi.clearAllMocks();
  who.n += 1;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  access.mockResolvedValue(ok);
  read.getCurrentDataset.mockResolvedValue(DATASET);
  read.getAssumptions.mockResolvedValue(buildAssumptions(null, null, defaultEntries()));
  read.pageMarketRows.mockResolvedValue({ rows: [mk('3171010', 'all', { businesses: 40, withPhone: 20 }), mk('3171020', 'all')], total: 2 });
  const cats = [mk('3171010', 'kos', { withPhone: 200, businesses: 300 }), mk('3171010', 'depot_air', { businesses: 8 })];
  read.getMarketRows.mockImplementation(async (_d: unknown, f: { category?: string }) => (f.category === 'all' ? [] : cats.filter((r) => !f.category || r.category === f.category)));
  read.getCompetitors.mockResolvedValue(new Map());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Wilayah', () => {
  it('shows the gate for no access and for access that cannot be read, and reads nothing', async () => {
    const api = serve();
    access.mockResolvedValue({ kind: 'none' });
    expect(await show()).toContain('Anda belum punya akses');
    access.mockResolvedValue({ kind: 'unavailable' });
    expect(await show()).toContain('tidak bisa dibaca sekarang');
    expect(api.calls).toHaveLength(0);
  });

  it('says there is no market data and links to Data pasar', async () => {
    serve();
    read.getCurrentDataset.mockResolvedValue(null);
    expect(await show()).toContain('Belum ada data pasar.');
    expect(document.querySelector('a[href="/data-pasar"]')).not.toBeNull();
  });

  it('happy path: ESTIMASI, version line, initial-assumption chip, held and missing cells, attribution under the tables', async () => {
    serve({ [PROSPECTS_PATH]: () => ({ status: 404 }) });
    const t = await show();
    expect(t).toContain('ESTIMASI');
    expect(t).toContain('Belum ada versi asumsi tersimpan: nilai awal dari kode');
    expect(t).toContain('ASUMSI AWAL, ganti dengan hasil survei Tahap 1');
    expect(t).toContain('Data pasar November 2026, rilis 2026-11-18.0');
    expect(t).toContain(ATTRIBUTION);
    expect(t).toContain('Kecamatan Contoh 3171010 (3171010)');
    expect(t).toContain('ditahan (kurang dari 3)');
    expect(t).toContain('belum ada data');
    expect(t).toContain('data BPS belum diisi');
    expect(t).toContain('Potensi per depot');
    // AI-30: the screen is the Riset Pasar opportunity map, named and linked, nothing new computed.
    expect(t).toContain('Kolom Celah B2C dan Omzet celah menunjukkan wilayah dengan permintaan tinggi tetapi belum terlayani; ini peta peluang Riset Pasar.');
    expect(document.querySelector('a[href="/pesaing"]')).not.toBeNull();
    expect(t).toContain('Jumlah dihitung dari angka yang belum dibulatkan');
    expect(t).toContain('tanpa nama dan tanpa alamat');
    expect(document.querySelector('a[href^="/wilayah/unduh?"]')?.getAttribute('href')).toContain('bulan=2026-10');
    expect(document.querySelector('form[method="get"]')).not.toBeNull();
  });

  it('a depot-level caller has no luar area option and R-02 is not shown', async () => {
    serve({ [AREAS_PATH]: (q) => ({ body: q.get('metric') === 'R-01' ? R01 : envelope({ metricId: 'R-02', status: 'ditahan', reason: 'Permintaan yang belum terlayani tidak melekat pada satu depot', value: null }) }) });
    const t = await show();
    expect(document.querySelector('option[value="luar"]')).toBeNull();
    expect(t).toContain('hanya untuk peran yang membaca semua depot');
    expect(read.pageMarketRows).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ servedByDepotIn: ['D01'] }), 1, 50);
  });

  it('a network caller sees the luar area option', async () => {
    serve();
    await show();
    expect(document.querySelector('option[value="luar"]')).not.toBeNull();
  });

  it('every hydromart call failing still renders the market table, with "belum ada data" in the hydromart cells', async () => {
    serve({ [SCOPE]: () => ({ status: 500 }), [AREAS_PATH]: () => ({ status: 500 }), [PROSPECTS_PATH]: () => ({ status: 500 }) });
    const t = await show();
    expect(t).toContain('Kecamatan Contoh 3171010');
    expect(t).toContain('belum ada data');
  });

  it('bad params fall back, and a month outside the 12 listed is ignored', async () => {
    const api = serve();
    await show({ tingkat: 'rt', bulan: '2019-01', depot: '../etc', hal: 'x' });
    expect(api.calls.find((c) => c.query.get('metric') === 'R-01')?.query.get('level')).toBe('kecamatan');
    expect(api.calls.find((c) => c.query.get('metric') === 'R-01')?.query.get('month')).toBe('2026-10');
  });

  it('level sel asks hydromart for grid and shows B2C as kecamatan-only', async () => {
    const api = serve();
    const t = await show({ tingkat: 'sel' });
    expect(api.calls.find((c) => c.query.get('metric') === 'R-02')?.query.get('level')).toBe('grid');
    expect(t).toContain('hanya tingkat kecamatan');
  });
});
