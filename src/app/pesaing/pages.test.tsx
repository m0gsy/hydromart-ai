// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const CID = '33333333-3333-4333-8333-333333333333';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const db = vi.hoisted(() => ({
  competitor: { findMany: vi.fn() },
  competitorSighting: { findMany: vi.fn() },
  competitorWeekly: { findFirst: vi.fn() },
}));
vi.mock('@/lib/db', () => ({ prisma: db }));
const read = vi.hoisted(() => ({ getCurrentDataset: vi.fn(), getMarketRows: vi.fn() }));
vi.mock('@/lib/area/read', () => read);

import PesaingPage from './page';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const MARKETING = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' };
const FINANCE = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };
const DIREKSI = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' };
const q = (query: Record<string, string> = {}) => Promise.resolve(query);
async function show(query: Record<string, string> = {}) {
  document.body.innerHTML = renderToStaticMarkup(<>{await PesaingPage({ searchParams: q(query) })}</>);
  return document.body.textContent ?? '';
}
const sighting = { id: '44444444-4444-4444-8444-444444444444', seenOn: '2026-11-20', product: 'ISI_ULANG_19L', priceIdr: 6000, competitor: { name: 'Depot Air Segar' } };
const competitor = { id: CID, active: true, name: 'Depot Air Segar', brand: '', kind: 'DEPOT_ISI_ULANG', kecamatanCode: '317101', source: 'PUBLIK_DIAMATI_STAF', sightings: [sighting] };
const summary = {
  weekStart: '2026-11-23', period: '2026-11', previousPeriod: '2026-10', up: [{ code: '317101', name: 'Menteng', from: 4, to: 9 }], down: [], newCompetitors: 1, sightings: 4,
  prices: [{ product: 'ISI_ULANG_19L', n: 3, min: 5000, median: 6000, max: 7000 }, { product: 'GALON_BARU', n: 1, min: null, median: null, max: null }, { product: 'ONGKIR_ANTAR', n: 0, min: null, median: null, max: null }],
  refillGapIdr: -1000, hydromartRefillIdr: 7000, narrative: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-28T03:00:00Z'));
  access.mockResolvedValue(MARKETING);
  read.getCurrentDataset.mockResolvedValue({ id: 'ds', attributions: ['Contains data from Badan Pusat Statistik (BPS), CC BY-IGO'] });
  read.getMarketRows.mockResolvedValue([{ code: '317101', name: 'Menteng' }]);
  db.competitor.findMany.mockResolvedValue([competitor]);
  db.competitorSighting.findMany.mockResolvedValue([sighting]);
  db.competitorWeekly.findFirst.mockResolvedValue({ weekStart: '2026-11-23', createdAt: new Date('2026-11-23T00:30:00Z'), summary });
});

describe('/pesaing', () => {
  it('shows the public-data copy, the weekly summary, the register and the forms to Marketing', async () => {
    const text = await show();
    expect(text).toContain('Hanya data publik: yang diamati staf dari tempat umum atau halaman publik');
    expect(text).toContain('Tidak ada nomor telepon, alamat jalan, atau data pribadi. Tidak mengambil data otomatis dari situs lain.');
    expect(text).toContain('Ringkasan minggu ini');
    expect(text).toContain('Menteng (4 ke 9)');
    expect(text).toContain('terendah Rp5.000, tengah Rp6.000, tertinggi Rp7.000');
    expect(text).toContain('Galon baru, 30 hari terakhir: kurang dari 3 pengamatan.');
    expect(text).toContain('lebih rendah Rp1.000 dari harga isi ulang Hydromart');
    expect(text).toContain('Depot Air Segar');
    expect(text).toContain('Menteng (317101)');
    expect(text).toContain('Tambah ke register');
    expect(text).toContain('Catat pengamatan');
    expect(text).toContain('Contains data from Badan Pusat Statistik');
    expect(document.querySelector('a[href="/wilayah"]')).not.toBeNull();
    expect(document.querySelector('a[href="/wilayah?depot=luar"]')).not.toBeNull();
    expect(text).not.toContain('Hapus');
    expect(await axe.run(document.body, AXE).then((r) => r.violations.map((v) => v.id))).toEqual([]);
  });

  it('is read only for FINANCE: no write forms', async () => {
    access.mockResolvedValue(FINANCE);
    const text = await show();
    expect(text).toContain('Depot Air Segar');
    expect(text).not.toContain('Tambah ke register');
    expect(text).not.toContain('Catat pengamatan harga');
    expect(text).toContain('hanya boleh melihat');
  });

  it('lets a manager delete a sighting', async () => {
    access.mockResolvedValue(DIREKSI);
    const text = await show();
    expect(text).toContain('Hapus');
    expect(text).toContain('Nonaktifkan');
    expect(text).toContain('Hapus beserta pengamatan');
  });

  it('gives Marketing no way to deactivate or erase a competitor', async () => {
    const text = await show();
    expect(text).not.toContain('Nonaktifkan');
    expect(text).not.toContain('Hapus beserta pengamatan');
  });

  it('shows the existing gate to a role without aiTeamRead, and reads nothing', async () => {
    access.mockResolvedValue({ kind: 'none' });
    expect(await show()).toContain('Anda belum punya akses ke Tim AI.');
    expect(db.competitor.findMany).not.toHaveBeenCalled();
  });

  it('says so when there is no summary or no competitor yet, and ignores a filter it does not know', async () => {
    db.competitorWeekly.findFirst.mockResolvedValue(null);
    db.competitor.findMany.mockResolvedValue([]);
    const text = await show({ jenis: 'HACK', kecamatan: '<x>' });
    expect(text).toContain('Belum ada ringkasan');
    expect(text).toContain('Belum ada pesaing di register');
    expect(db.competitor.findMany.mock.calls[0]![0].where).toEqual({});
  });

  it('asks for the market data first when none is uploaded, and shows the result code as fixed text only', async () => {
    read.getCurrentDataset.mockResolvedValue(null);
    read.getMarketRows.mockClear();
    expect(await show({ e: 'DUPLICATE' })).toContain('Sudah ada di register.');
    expect(read.getMarketRows).not.toHaveBeenCalled();
    expect(await show({ e: '<script>' })).not.toContain('<script>');
  });
});
