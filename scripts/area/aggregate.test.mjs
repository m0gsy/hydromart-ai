import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGGREGATE_COLUMNS, aggregate } from './aggregate.mjs';
import { parseCsv } from './csv.mjs';
import { parseDepots } from './depots.mjs';
import { runPipeline } from './pipeline.mjs';

const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const read = (f) => readFileSync(join(FIX, f), 'utf8');
const nd = (f) => read(f).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const regions = JSON.parse(read('regions.json'));
const depots = parseDepots(read('depots.csv'));
const { businesses } = runPipeline({
  overture: nd('overture.ndjson'), osm: nd('osm.ndjson'), fsq: nd('fsq.ndjson'), regions, depots,
  runDate: '2026-11-27', release: '2026-11-18.0',
});
const base = { depots, regions, runDate: '2026-11-27', generatedAt: '2026-11-27T10:00:00.000Z' };

describe('aggregate', () => {
  const { rows, csv, meta } = aggregate({
    ...base, businesses, release: '2026-11-18.0', bbox: { west: 106, south: -7, east: 107, north: -6 },
  });
  it('has the exact contract header, in order', () => {
    expect(parseCsv(csv).headers).toEqual(AGGREGATE_COLUMNS);
    expect(AGGREGATE_COLUMNS).toEqual([
      'level', 'code', 'name', 'servedByDepot', 'category', 'businesses', 'withPhone', 'pctWithPhone',
      'dataAgeDaysMedian', 'dataAgeDaysMax', 'bySource', 'release', 'generatedAt',
    ]);
  });
  it('has no PII column and no business name, phone or id in the text', () => {
    for (const bad of ['phone', 'address', 'lat', 'lng', 'sourceId', 'alsoIn', 'ownerDepotCode', 'license']) {
      expect(AGGREGATE_COLUMNS).not.toContain(bad);
    }
    expect(businesses.length).toBeGreaterThan(5);
    for (const b of businesses) {
      expect(csv).not.toContain(b.name);
      if (b.phone) expect(csv).not.toContain(b.phone);
      expect(csv).not.toContain(b.sourceId);
    }
  });
  it('sums over categories equal the category=all row, per level and code', () => {
    const all = rows.filter((r) => r.category === 'all');
    expect(all.length).toBeGreaterThan(0);
    for (const a of all) {
      const parts = rows.filter((r) => r.level === a.level && r.code === a.code && r.category !== 'all');
      expect(parts.reduce((s, r) => s + r.businesses, 0)).toBe(a.businesses);
      expect(parts.reduce((s, r) => s + r.withPhone, 0)).toBe(a.withPhone);
    }
    for (const level of ['kecamatan', 'cell1km']) {
      const total = rows.filter((r) => r.level === level && r.category === 'all').reduce((s, r) => s + r.businesses, 0);
      expect(total).toBe(businesses.length);
    }
  });
  it('pctWithPhone has 4 decimals; served-by is blank outside every area; cells have no name', () => {
    for (const r of rows) {
      expect(r.pctWithPhone).toBe((r.withPhone / r.businesses).toFixed(4));
      expect(r.release).toBe('2026-11-18.0');
      if (r.dataAgeDaysMedian !== '') expect(r.dataAgeDaysMax).toBeGreaterThanOrEqual(r.dataAgeDaysMedian);
      expect(JSON.parse(r.bySource)).toBeTypeOf('object');
    }
    const codes = new Set(depots.map((d) => d.code));
    expect(rows.every((r) => r.servedByDepot === '' || codes.has(r.servedByDepot))).toBe(true);
    expect(rows.some((r) => r.servedByDepot === '')).toBe(true);
    expect(rows.some((r) => r.servedByDepot !== '')).toBe(true);
    expect(rows.filter((r) => r.level === 'cell1km').every((r) => r.name === '')).toBe(true);
  });
  it('computes data age from sourceUpdated, blank when no row has a date', () => {
    const b = businesses[0];
    const one = aggregate({
      ...base,
      businesses: [{ ...b, sourceUpdated: '2026-11-17', phone: '' }, { ...b, sourceUpdated: '2026-11-07', phone: '+6281111111111' }],
    }).rows[0];
    expect([one.dataAgeDaysMedian, one.dataAgeDaysMax, one.pctWithPhone]).toEqual([15, 20, '0.5000']);
    const none = aggregate({ ...base, businesses: [{ ...b, sourceUpdated: '' }] });
    expect(none.rows[0].dataAgeDaysMedian).toBe('');
  });
  it('the meta carries attributions, release, bbox, counts and zero third-party cost', () => {
    expect(meta).toMatchObject({ release: '2026-11-18.0', thirdPartyCostIdr: 0, paidServicesUsed: [], bbox: { west: 106 } });
    expect(meta.attributions.join(' ')).toContain('Overture Maps Foundation');
    expect(meta.attributions.join(' ')).toContain('OpenStreetMap');
    expect(meta.attributions).toContain('Contains data from Badan Pusat Statistik (BPS), via OCHA ROAP / HDX, CC BY-IGO');
    expect(meta.rowCounts.businesses).toBe(businesses.length);
  });
});
