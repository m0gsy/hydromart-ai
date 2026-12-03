import { describe, expect, it } from 'vitest';

import { matchKecamatan, normalizeName } from './kecamatan-match.mjs';

const box = (w, s, e, n) => [w, s, e, n];
const regions = [
  { c: '3201010', n: 'Cileungsi', b: box(106.9, -6.5, 107.0, -6.35) },
  { c: '3216010', n: 'Setu', b: box(107.0, -6.4, 107.1, -6.3) },
  { c: '3203020', n: 'Setu', b: box(107.4, -6.9, 107.5, -6.8) }, // same name, another kab
  { c: '3275010', n: 'Bekasi Barat', b: box(106.95, -6.3, 107.0, -6.2) },
  { c: '3271010', n: 'Tanpa Titik', b: box(106.7, -6.6, 106.8, -6.5) },
];

describe('normalizeName', () => {
  it('drops the prefix, case, accents and punctuation', () => {
    expect(normalizeName('Kecamatan Cileungsi')).toBe('cileungsi');
    expect(normalizeName('Kec. Bekasi-Barat')).toBe('bekasi barat');
    expect(normalizeName('  CILEUNGSI ')).toBe('cileungsi');
  });
});

describe('matchKecamatan', () => {
  const osm = [
    { name: 'Kecamatan Cileungsi', lat: -6.42, lng: 106.95 },
    { name: 'Setu', lat: -6.35, lng: 107.05 },
    { name: 'Bekasi Barat', lat: -6.25, lng: 106.97 },
    { name: 'Nama Tidak Ada', lat: -6.0, lng: 106.0 },
  ];

  it('matches by name, tells same-named kecamatan apart by their box, and lists the rest', () => {
    const { centroids, unmatched } = matchKecamatan(osm, regions);
    expect(centroids).toEqual({ '3201010': [-6.42, 106.95], '3216010': [-6.35, 107.05], '3275010': [-6.25, 106.97] });
    expect(unmatched.map((u) => u.code).sort()).toEqual(['3203020', '3271010']);
  });

  it('does not take a same-name place far from the region', () => {
    const far = [{ name: 'Cileungsi', lat: -7.5, lng: 110.0 }];
    expect(matchKecamatan(far, regions).centroids).toEqual({});
  });

  it('gives a region claimed twice to the nearer item', () => {
    const two = [{ name: 'Setu', lat: -6.3, lng: 107.1 }, { name: 'Setu', lat: -6.35, lng: 107.05 }];
    expect(matchKecamatan(two, regions).centroids['3216010']).toEqual([-6.35, 107.05]);
  });
});
