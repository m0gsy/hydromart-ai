import { describe, expect, it } from 'vitest';

import { CENTROIDS, haversineKm, kabKotaOf, NEAR_KM, nearestDepotKm, rankKecamatan, sourceLine, TOP, type KecRow } from './peluang';

const row = (code: string, galonPerDay: number | null, km: number | null, leads = 0): KecRow => ({ code, name: `K${code}`, galonPerDay, km, leads });

describe('distance', () => {
  it('is the great-circle km (Monas to Bogor station about 47 km)', () => {
    expect(haversineKm({ lat: -6.1754, lng: 106.8272 }, { lat: -6.5944, lng: 106.7892 })).toBeCloseTo(46.7, 0);
    expect(haversineKm({ lat: -6.2, lng: 106.8 }, { lat: -6.2, lng: 106.8 })).toBe(0);
  });

  it('takes the nearest depot of the centre, and says nothing without a centre or a depot', () => {
    const table: Record<string, [number, number]> = { '3201010': [-6.4, 106.95] };
    const depots = [{ lat: -6.4, lng: 107.0 }, { lat: -6.5, lng: 107.5 }];
    expect(nearestDepotKm('3201010', depots, table)).toBeCloseTo(5.5, 0);
    expect(nearestDepotKm('3299999', depots, table)).toBeNull();
    expect(nearestDepotKm('3201010', [], table)).toBeNull();
  });

  it('has the built table in code -> [lat, lng] form inside the three provinces', () => {
    for (const [code, [lat, lng]] of Object.entries(CENTROIDS)) {
      expect(['31', '32', '36']).toContain(code.slice(0, 2));
      expect(code).toMatch(/^\d{7}$/);
      expect(lat).toBeGreaterThan(-8.5);
      expect(lat).toBeLessThan(-5);
      expect(lng).toBeGreaterThan(105);
      expect(lng).toBeLessThan(109);
    }
  });
});

describe('the ranking', () => {
  it('leaves out a kecamatan with a depot under 3 km, sorts by potential, and keeps six', () => {
    const rows = [row('1', 100, 2.9), row('2', 900, NEAR_KM), ...[3, 4, 5, 6, 7, 8, 9].map((n) => row(String(n), n * 10, 8))];
    const { ranked } = rankKecamatan(rows);
    expect(ranked).toHaveLength(TOP);
    expect(ranked.map((r) => r.code)).toEqual(['2', '9', '8', '7', '6', '5']);
  });

  it('does not count "Jarak belum ada" as near, and breaks a tie by code', () => {
    const { ranked } = rankKecamatan([row('2', 50, null), row('1', 50, null)]);
    expect(ranked.map((r) => r.code)).toEqual(['1', '2']);
  });

  it('never ranks a kecamatan without household data; one with a lead is listed apart', () => {
    const { ranked, waiting } = rankKecamatan([row('1', null, 10, 1), row('2', null, 10, 0), row('3', 5, 10)]);
    expect(ranked.map((r) => r.code)).toEqual(['3']);
    expect(waiting.map((r) => r.code)).toEqual(['1']);
  });
});

describe('the words', () => {
  it('writes kab/kota from the BPS code and the source line', () => {
    expect(kabKotaOf('3201010')).toBe('Kab. Bogor');
    expect(kabKotaOf('3275010')).toBe('Kota Bekasi');
    expect(kabKotaOf('9999999')).toBeNull();
    expect(sourceLine('2026', '17 Nov')).toBe('Perkiraan model wilayah, data rumah tangga BPS 2026, versi 17 Nov; perkiraan, bukan penjualan');
  });
});
