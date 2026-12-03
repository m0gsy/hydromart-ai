import { describe, expect, it } from 'vitest';

import { buildCentroids, parsePoint } from './kecamatan-wikidata.mjs';

describe('parsePoint', () => {
  it('reads longitude first and returns [lat, lng]', () => {
    expect(parsePoint('Point(106.9226 -6.2806)')).toEqual([-6.2806, 106.9226]);
    expect(parsePoint('nonsense')).toBeNull();
  });
});

describe('buildCentroids', () => {
  const rows = [
    { code: '3275010', coord: 'Point(106.99 -6.25)' },
    { code: '3216010', coord: 'Point(107.2 -6.3)' },
    { code: '3216010', coord: 'Point(107.1 -6.35)' }, // second coordinate: the sorted first (lower lat) wins
    { code: '3201010', coord: 'Point(10.0 50.0)' }, // outside the box
    { code: '3299999', coord: 'Point(107 -6.5)' }, // not a kecamatan of the asset
  ];
  it('keeps a valid second point when the first is outside the box', () => {
    const r = buildCentroids([{ code: '3275010', coord: 'Point(10 50)' }, { code: '3275010', coord: 'Point(106.9 -6.2)' }], ['3275010']);
    expect(r.centroids).toEqual({ '3275010': [-6.2, 106.9] });
    expect(r.outside).toEqual([]);
  });
  it('keeps known codes, picks deterministically, drops outside points and lists the rest', () => {
    const r = buildCentroids(rows, ['3275010', '3216010', '3201010', '3271010']);
    expect(r.centroids).toEqual({ '3216010': [-6.35, 107.1], '3275010': [-6.25, 106.99] });
    expect(r.outside).toEqual(['3201010']);
    expect(r.unmatched).toEqual(['3271010']);
    expect(buildCentroids([...rows].reverse(), ['3275010', '3216010', '3201010', '3271010'])).toEqual(r);
  });
});
