import { describe, expect, it } from 'vitest';

import type { Outcome } from '@/lib/read/client';
import type { View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';

import { networkWide, parseCells, pick, srcOf } from './wilayah-read';

const ans = (over: Partial<Answer>): Answer => ({
  metricId: 'R-01', period: { unit: 'month', from: '2026-10-01', to: '2026-10-31' }, scope: { depotIds: [], legalEntityIds: [] },
  value: null, status: 'ok', unit: 'orang', asOf: '2026-11-10T00:00:00.000Z', ...over,
});
const R01 = ans({
  value: {
    level: 'kecamatan', total: 9,
    cells: [
      { id: '3171010', label: 'Kecamatan Contoh Satu', customers: 7, orders: 20, galon: 80 },
      { id: '3171020', label: 'Kecamatan Contoh Dua', customers: null, flag: 'kurang dari 3', orders: null, galon: null },
      { id: null, label: 'tidak diketahui', customers: 4, orders: 5, galon: 6 },
    ],
  },
});
const F = ['customers', 'orders', 'galon'];
const normal = (data: Answer | null, status: View['status'] = { state: 'normal' }): View<Answer> => ({ status, data, asOf: 0, remembered: false });

describe('parseCells', () => {
  it('reads published and held cells, skips the unknown region, keeps the envelope total', () => {
    const p = parseCells(R01, 'customers', F);
    expect(p?.total).toBe(9);
    expect(p?.cells.get('3171010')).toEqual({ held: false, n: { customers: 7, orders: 20, galon: 80 } });
    expect(p?.cells.get('3171020')?.held).toBe(true);
    expect(p?.cells.size).toBe(2);
  });
  it('B-01 keeps the opportunity bucket apart and ignores byCategory arrays', () => {
    const p = parseCells(ans({ metricId: 'B-01', value: { total: 12, cells: [{ id: '1:2', total: 5, byCategory: [{ k: 1 }] }, { id: null, total: 7, opportunity: true }] } }), 'total', ['total']);
    expect(p?.opportunity).toEqual({ held: false, total: 7 });
    expect(p?.cells.size).toBe(1);
  });
  it('is null for a wrong shape, a not-ok answer or a string where a number belongs', () => {
    expect(parseCells(null, 'customers', F)).toBeNull();
    expect(parseCells(ans({ value: [] }), 'customers', F)).toBeNull();
    expect(parseCells(ans({ value: { cells: 'x' } }), 'customers', F)).toBeNull();
    expect(parseCells(ans({ value: { total: 'a', cells: [] } }), 'customers', F)).toBeNull();
    expect(parseCells(ans({ value: { total: 1, cells: [{ id: 'x', customers: '7' }] } }), 'customers', F)).toBeNull();
    expect(parseCells(ans({ value: { total: 1, cells: [{ id: 5, customers: 7 }] } }), 'customers', F)).toBeNull();
    expect(parseCells(ans({ status: 'belum_ada' }), 'customers', F)).toBeNull();
  });
});

describe('srcOf and pick', () => {
  const src = srcOf(normal(R01), 'customers', F);
  it('absent id is 0 only for an ok answer; held stays held; no usable answer is none', () => {
    expect(pick(src, '3171010', 'customers')).toEqual({ kind: 'value', v: 7 });
    expect(pick(src, '3171020', 'customers')).toEqual({ kind: 'held' });
    expect(pick(src, '9999999', 'customers')).toEqual({ kind: 'value', v: 0 });
    const down = srcOf({ status: { state: 'empty', reason: 'Aplikasi Ops HYDROMART: tidak menjawab dalam 8 detik.' }, data: null, asOf: null, remembered: false }, 'customers', F);
    expect(pick(down, '3171010', 'customers')).toEqual({ kind: 'none' });
    expect(down.note).toContain('belum ada data');
  });
  it('says ditahan with the reason, and a wrong shape as unreadable', () => {
    expect(srcOf({ status: { state: 'hidden', reason: 'Angka ini ditahan.' }, data: null, asOf: 0, remembered: false }, 'customers', F).note).toBe('ditahan: Angka ini ditahan.');
    expect(srcOf(normal(ans({ value: 5 })), 'customers', F).note).toContain('tidak terbaca');
  });
});

describe('networkWide', () => {
  const o = (a: Partial<Answer>): Outcome<Answer> => ({ kind: 'ok', data: ans(a) });
  it('ok, belum_ada and a held answer for another reason are network; the scoped reason and any trouble are not', () => {
    expect(networkWide(o({ status: 'ok' }))).toBe(true);
    expect(networkWide(o({ status: 'belum_ada' }))).toBe(true);
    expect(networkWide(o({ status: 'ditahan', reason: 'Angka kurang dari 3 ditahan.' }))).toBe(true);
    expect(networkWide(o({ status: 'ditahan', reason: 'Permintaan yang belum terlayani tidak melekat pada satu depot (alamatnya di luar area semua depot)' }))).toBe(false);
    expect(networkWide(o({ status: 'ditahan' }))).toBe(false);
    expect(networkWide(o({ status: 'ditahan', reason: '' }))).toBe(false);
    expect(networkWide({ kind: 'trouble', why: 'timeout' })).toBe(false);
    expect(networkWide({ kind: 'denied' })).toBe(false);
    expect(networkWide({ kind: 'cached', data: ans({}), at: 0, why: 'server' })).toBe(false);
  });
});
