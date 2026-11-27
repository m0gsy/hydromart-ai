// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { defaultEntries } from '@/lib/area/assumptions';

const ME = '11111111-1111-4111-8111-111111111111';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'FINANCE', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: { tag: 'db' } }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const read = vi.hoisted(() => ({
  getCurrentDataset: vi.fn(),
  listDatasets: vi.fn(),
  pageMarketRows: vi.fn(),
  datasetCoverage: vi.fn(),
  loadStored: vi.fn(),
  versionHistory: vi.fn(),
}));
vi.mock('@/lib/area/read', () => read);

import AsumsiPage from './asumsi/page';
import DataPasarPage from './page';
import UnggahPage from './unggah/page';

const ATTRIBUTION = 'Contains data from Badan Pusat Statistik (BPS), via OCHA ROAP / HDX, CC BY-IGO';
const DATASET = {
  id: '00000000-0000-4000-8000-0000000000d1',
  period: '2026-11',
  runDate: '2026-11-27',
  release: '2026-11-18.0',
  generatedAt: new Date('2026-11-27T10:00:00Z'),
  rowCount: 67,
  counts: { businesses: 17, kecamatan: 2, kelurahan: 3, cell1km: 14, csvRows: 67 },
  bbox: null,
  attributions: [ATTRIBUTION, 'Contains information from OpenStreetMap, (c) OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright'],
  thirdPartyCostIdr: 0,
  runReport: { dropped: { noName: 1, noRegion: 2, closed: 0 } },
  uploadedByRole: 'DIREKTUR',
  uploadedAt: new Date('2026-11-27T11:00:00Z'),
};
const ROW = {
  level: 'kecamatan',
  code: '3171010',
  category: 'all',
  name: 'Kecamatan Contoh Satu',
  servedByDepot: 'JKT-01',
  businesses: 13,
  withPhone: 9,
  pctWithPhone: 0.6923,
  dataAgeDaysMedian: 57,
  dataAgeDaysMax: 149,
  bySource: { osm: 13 },
};

const ok = (role: string, manage = false) => ({ kind: 'ok', read: true, manage, stop: false, role });
const text = () => document.body.textContent ?? '';
async function show(page: (p: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) => Promise<React.ReactNode>, q: Record<string, string> = {}) {
  document.body.innerHTML = renderToStaticMarkup(<>{await page({ searchParams: Promise.resolve(q) })}</>);
  return text();
}

beforeEach(() => {
  vi.clearAllMocks();
  access.mockResolvedValue(ok('FINANCE'));
  read.getCurrentDataset.mockResolvedValue(DATASET);
  read.listDatasets.mockResolvedValue([
    { ...DATASET, current: true },
    { ...DATASET, id: '00000000-0000-4000-8000-0000000000d2', period: '2026-10', current: false },
  ]);
  read.pageMarketRows.mockResolvedValue({ rows: [ROW], total: 1 });
  read.datasetCoverage.mockResolvedValue({ businesses: 17, withPhone: 11, oldestDays: 149 });
  read.loadStored.mockResolvedValue({ version: null, effectiveFrom: null, entries: [] });
  read.versionHistory.mockResolvedValue([]);
});

describe('Data pasar', () => {
  it('shows a view-only role the data, the attributions under the table, and no upload or correction controls', async () => {
    const t = await show(DataPasarPage);
    expect(t).toContain('Kecamatan Contoh Satu (3171010)');
    expect(t).toContain('JKT-01');
    expect(t).toContain('November 2026');
    expect(t).toContain('oleh peran DIREKTUR');
    expect(t).toContain('Biaya pihak ketiga');
    expect(t).toContain('Rp0');
    expect(t).toContain(ATTRIBUTION);
    expect(t).toContain('OpenStreetMap contributors');
    expect(t).toContain('Tidak ikut dihitung: noName 1, noRegion 2.');
    expect(t).not.toContain('Jadikan terkini');
    expect(t).not.toContain('Unggah data bulan ini');
    expect(t).toContain('Terkini');
    expect(document.querySelector('form[method="get"]')).not.toBeNull();
  });

  it('shows a manager the upload link and a button to make an older upload current', async () => {
    access.mockResolvedValue(ok('DIREKTUR', true));
    const t = await show(DataPasarPage);
    expect(t).toContain('Jadikan terkini');
    expect(t).toContain('Unggah data bulan ini');
    expect(document.querySelector('input[name="dataset"]')?.getAttribute('value')).toBe('00000000-0000-4000-8000-0000000000d2');
  });

  it('says there is no access, and that access cannot be read, instead of any data', async () => {
    access.mockResolvedValue({ kind: 'none' });
    expect(await show(DataPasarPage)).toContain('Anda belum punya akses ke data pasar.');
    expect(document.querySelector('a[href="/minta-akses"]')).not.toBeNull();
    access.mockResolvedValue({ kind: 'unavailable' });
    const t = await show(DataPasarPage);
    expect(t).toContain('Akses data pasar tidak bisa dibaca sekarang.');
    expect(t).not.toContain('Kecamatan Contoh Satu');
    expect(read.getCurrentDataset).not.toHaveBeenCalled();
  });

  it('has an empty state, with the way to fill it for a manager only', async () => {
    read.getCurrentDataset.mockResolvedValue(null);
    read.listDatasets.mockResolvedValue([]);
    expect(await show(DataPasarPage)).toContain('Belum ada data pasar.');
    expect(text()).not.toContain('npm run area');
    access.mockResolvedValue(ok('DIREKTUR', true));
    expect(await show(DataPasarPage)).toContain('npm run area -- aggregate');
  });

  it('shows only a fixed refusal text and the checked facts of the last upload, never a free value', async () => {
    const t = await show(DataPasarPage, { e: 'PII_VALUE', n: '12', k: 'name', f: 'csv' });
    expect(t).toContain('Berkas ditolak: market-aggregates.csv baris 12 kolom name tampak berisi nomor telepon');
    expect((await show(DataPasarPage, { e: '<script>', k: 'name' })).includes('<script>')).toBe(false);
    expect(await show(DataPasarPage, { e: 'PII_VALUE', n: '12', k: '0811 1111 111' })).not.toContain('0811');
  });

  it('asks the database for the filter chosen, and clamps a page that does not exist', async () => {
    await show(DataPasarPage, { tingkat: 'sel', kategori: 'kos', depot: 'luar', hal: '0' });
    expect(read.pageMarketRows).toHaveBeenCalledWith({ tag: 'db' }, { datasetId: DATASET.id, level: 'cell1km', category: 'kos', servedByDepot: '' }, 1, 50);
    await show(DataPasarPage, { tingkat: 'x', kategori: '<b>', depot: "'; drop" });
    expect(read.pageMarketRows).toHaveBeenLastCalledWith({ tag: 'db' }, { datasetId: DATASET.id, level: 'kecamatan', category: 'all', servedByDepot: undefined }, 1, 50);
  });
});

describe('Unggah data pasar', () => {
  it('shows a view-only role the lock note and no file input', async () => {
    const t = await show(UnggahPage);
    expect(t).toContain('Hanya Direksi dan SUPER_ADMIN yang boleh mengunggah.');
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it('shows a manager the three files and the rules', async () => {
    access.mockResolvedValue(ok('SUPER_ADMIN', true));
    const t = await show(UnggahPage);
    expect(t).toContain('Unggah dan jadikan terkini');
    expect(t).toContain('15 MB');
    expect(document.querySelector('input[name="csv"]')?.closest('form')?.querySelectorAll('input[type="file"]')).toHaveLength(3);
    expect([...document.querySelectorAll('input[type="file"]')].map((i) => i.getAttribute('name'))).toEqual(['csv', 'meta', 'laporan']);
    expect(document.querySelector('input[name="laporan"]')?.hasAttribute('required')).toBe(false);
  });
});

describe('Asumsi harga dan biaya', () => {
  it('flags every default as ASUMSI AWAL while nothing is saved, and lets a view-only role look only', async () => {
    const t = await show(AsumsiPage);
    expect(t).toContain('ASUMSI AWAL, ganti dengan hasil survei Tahap 1');
    expect(t).toContain('Belum ada versi tersimpan');
    expect(t).toContain('data BPS belum diisi');
    expect(t).not.toContain('Simpan versi baru');
    expect(document.querySelector('input[name^="v:"]')).toBeNull();
  });

  it('gives a manager the form: month, reason, survey box, a value per input and the save button', async () => {
    access.mockResolvedValue(ok('DIREKTUR', true));
    const t = await show(AsumsiPage);
    expect(t).toContain('Simpan versi baru');
    expect(t).toContain('Nilai yang saya ubah berasal dari survei Tahap 1');
    expect(document.querySelector('input[name="bulan"]')?.getAttribute('type')).toBe('month');
    expect(document.querySelector('textarea[name="alasan"]')?.getAttribute('maxlength')).toBe('300');
    expect(document.querySelector('input[name="v:priceIdr|seg:GROSIR"]')?.getAttribute('value')).toBe('6000');
    expect(document.querySelector('input[name="v:conversion|cat:kos"]')?.getAttribute('value')).toBe('10');
    expect(document.querySelector('select[name="t:segment|cat:agen_galon"]')).not.toBeNull();
    expect(document.querySelectorAll('input[name^="v:"]').length).toBeGreaterThan(50);
    // Direksi edits the assumptions but does not import BPS households (owner, 27 Nov: SUPER_ADMIN only).
    expect(t).not.toContain('Impor rumah tangga BPS');
  });

  it('gives only SUPER_ADMIN the BPS households import', async () => {
    access.mockResolvedValue(ok('SUPER_ADMIN', true));
    expect(await show(AsumsiPage)).toContain('Impor rumah tangga BPS');
  });

  it('shows the source of a saved value and the version history', async () => {
    const entries = defaultEntries().map((e) => (e.key === 'hppIdr' ? { ...e, num: 2600, source: 'SURVEY' as const } : e.key === 'variableCostIdr' ? { ...e, source: 'TYPED' as const } : e));
    read.loadStored.mockResolvedValue({ version: 3, effectiveFrom: '2026-11', entries });
    read.versionHistory.mockResolvedValue([
      { number: 3, effectiveFrom: '2026-11', createdByRole: 'DIREKTUR', createdAt: new Date('2026-11-27T03:00:00Z'), note: 'Survei Tahap 1', fromSurvey: true, changed: 2 },
    ]);
    const t = await show(AsumsiPage);
    expect(t).toContain('Versi 3 berlaku sejak November 2026');
    expect(t).toContain('hasil survei');
    expect(t).toContain('diketik');
    expect(t).toContain('Survei Tahap 1 (hasil survei Tahap 1)');
    expect(t).toContain('2600');
  });

  it('says how many kecamatan have BPS households once some are imported', async () => {
    read.loadStored.mockResolvedValue({
      version: 1,
      effectiveFrom: '2026-11',
      entries: [{ key: 'households', scope: 'kec:3171010', num: 85000, text: null, source: 'TYPED' }],
    });
    expect(await show(AsumsiPage)).toContain('1 kecamatan terisi');
  });
});
