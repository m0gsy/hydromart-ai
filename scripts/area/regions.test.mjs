// The cases of hydromart-digital customer-service region-lookup.spec.ts (940818f0e), same shapes.
import { describe, expect, it } from 'vitest';
import { createRegionLookup } from './regions.mjs';

const sq = (w, s, e, n) => [w, s, e, s, e, n, w, n, w, s];

const asset = {
  adm3: [
    { c: '320101', n: 'Kec Satu', b: [0, 0, 10, 10], g: [[sq(0, 0, 10, 10), sq(4, 4, 6, 6)]] },
    { c: '320102', n: 'Kec Dua', b: [20, 0, 30, 10], g: [[sq(20, 0, 30, 10)]] },
    { c: '320103', n: 'Kec Tiga', b: [40, 0, 50, 10], g: [[sq(40, 0, 50, 10)]] },
  ],
  adm4: [
    { c: '3201010001', n: 'Kel A', p: '320101', b: [0, 0, 5, 10], g: [[sq(0, 0, 5, 10)]] },
    { c: '3201010002', n: 'Kel B', p: '320101', b: [5, 0, 8, 10], g: [[sq(5, 0, 8, 10)]] },
    { c: '3201020001', n: 'Kel C', p: '320102', b: [0, 0, 10, 10], g: [[sq(0, 0, 10, 10)]] },
  ],
};
const at = createRegionLookup(asset);

describe('region lookup', () => {
  it('names the kecamatan and the kelurahan a point is in', () => {
    expect(at(2, 2)).toEqual({
      kecamatanCode: '320101', kecamatanName: 'Kec Satu', kelurahanCode: '3201010001', kelurahanName: 'Kel A',
    });
    expect(at(2, 7).kelurahanCode).toBe('3201010002');
    expect(at(5, 25).kecamatanCode).toBe('320102');
    expect(at(5, 45)).toEqual({
      kecamatanCode: '320103', kecamatanName: 'Kec Tiga', kelurahanCode: '', kelurahanName: '',
    });
  });
  it('counts the boundary as inside', () => {
    expect(at(0, 2).kecamatanCode).toBe('320101');
    expect(at(2, 5).kelurahanCode).not.toBe('');
  });
  it('gives the kecamatan alone for a point in no kelurahan', () => {
    expect(at(2, 9)).toMatchObject({ kecamatanCode: '320101', kelurahanCode: '' });
  });
  it('is null outside, in a gap, and inside a hole no kelurahan covers', () => {
    expect(at(50, 50)).toBeNull();
    expect(at(5, 15)).toBeNull();
    const holey = createRegionLookup({
      adm3: [{ c: '1', n: 'K', b: [0, 0, 10, 10], g: [[sq(0, 0, 10, 10), sq(4, 4, 6, 6)]] }],
      adm4: [],
    });
    expect(holey(5, 5)).toBeNull();
    expect(holey(2, 2).kecamatanCode).toBe('1');
  });
});

describe('region lookup on simplified edges', () => {
  const edge = createRegionLookup({
    adm3: [
      { c: '1', n: 'K1', b: [0, 0, 5, 10], g: [[sq(0, 0, 5, 10)]] },
      { c: '2', n: 'K2', b: [4, 0, 9, 10], g: [[sq(4, 0, 9, 10)]] },
      { c: '3', n: 'K3', b: [20, 0, 25, 10], g: [[sq(20, 0, 25, 10)]] },
    ],
    adm4: [
      { c: '2a', n: 'L2', p: '2', b: [4, 0, 9, 10], g: [[sq(4, 0, 9, 10)]] },
      { c: '3a', n: 'L3', p: '3', b: [25, 0, 30, 10], g: [[sq(25, 0, 30, 10)]] },
      { c: '9a', n: 'L9', p: '9', b: [40, 0, 45, 10], g: [[sq(40, 0, 45, 10)]] },
    ],
  });
  it('in an overlap takes the kecamatan whose kelurahan holds the point', () => {
    expect(edge(5, 4.5)).toEqual({ kecamatanCode: '2', kecamatanName: 'K2', kelurahanCode: '2a', kelurahanName: 'L2' });
  });
  it('in an overlap with no kelurahan anywhere takes the first kecamatan', () => {
    expect(edge(5, 1)).toMatchObject({ kecamatanCode: '1', kelurahanCode: '' });
  });
  it('in a kecamatan gap falls back to the kelurahan and its parent', () => {
    expect(edge(5, 27)).toEqual({ kecamatanCode: '3', kecamatanName: 'K3', kelurahanCode: '3a', kelurahanName: 'L3' });
  });
  it('is null in a gap whose kelurahan has no parent in the asset', () => {
    expect(edge(5, 42)).toBeNull();
  });
});
