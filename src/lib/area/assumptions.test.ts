import { describe, expect, it } from 'vitest';

import {
  ASSUMPTION_KEYS,
  buildAssumptions,
  competitorFactor,
  defaultEntries,
  fractionOf,
  isScopeOf,
  percentOf,
  rampHolds,
  readNumber,
  readValue,
  SEGMENTS,
  KEY_BY_NAME,
  type Entry,
} from './assumptions';
import { B2B_IDS } from './categories';

const stored = (key: string, scope: string, num: number | null, text: string | null = null, source: Entry['source'] = 'TYPED'): Entry => ({ key, scope, num, text, source });

describe('the code defaults', () => {
  it('has a default inside its bounds for every default scope, and every default scope passes the scope check', () => {
    for (const def of ASSUMPTION_KEYS) {
      for (const [scope, v] of Object.entries(def.defaults)) {
        expect(isScopeOf(def.key, scope), `${def.key} ${scope}`).toBe(true);
        if (typeof v === 'number') {
          expect(v, `${def.key} ${scope}`).toBeGreaterThanOrEqual(def.min);
          expect(v, `${def.key} ${scope}`).toBeLessThanOrEqual(def.max);
        } else {
          expect(def.options, def.key).toContain(v);
        }
      }
    }
  });

  it('covers all 13 b2b categories for the four per-category volume inputs and the three segments', () => {
    for (const key of ['qualifiedShare', 'conversion', 'churnShare', 'gallonsPerWeek', 'segment']) {
      const scopes = Object.keys(KEY_BY_NAME.get(key)?.defaults ?? {});
      for (const id of B2B_IDS) expect(scopes, `${key} ${id}`).toContain(`cat:${id}`);
    }
    expect(B2B_IDS).toHaveLength(13);
    expect(Object.keys(KEY_BY_NAME.get('priceIdr')?.defaults ?? {})).toEqual(SEGMENTS.map((s) => `seg:${s}`));
  });

  it('answers the owner defaults of 27 Nov', () => {
    const a = buildAssumptions(null, null, []);
    expect(a.num('priceIdr', 'seg:GROSIR')).toBe(6000);
    expect(a.num('priceIdr', 'seg:AGEN')).toBe(5000);
    expect(a.num('priceIdr', 'seg:DEPOT')).toBe(7000);
    expect(a.num('hppIdr')).toBe(2500);
    expect(a.num('variableCostIdr')).toBe(1000);
    expect(a.num('fixedCostIdr')).toBe(12_000_000);
    expect(a.num('capacityGallons')).toBe(8000);
    expect(a.num('conversion', 'cat:kos')).toBe(0.1);
    expect(a.num('churnShare', 'cat:kos')).toBe(0.2);
    expect(a.num('qualifiedShare', 'cat:kos')).toBe(0.6);
    expect(a.num('gallonsPerWeek', 'cat:pesantren')).toBe(30);
    expect(a.num('weeksPerMonth')).toBe(4.33);
    expect(a.num('householdGallonsPerWeek')).toBe(2.5);
    expect(a.num('b2cConversion')).toBe(0.05);
    expect(a.refillShare('3171010')).toBe(0.3);
    expect(a.isPlaceholder).toBe(true);
    expect(a.version).toBeNull();
    expect(a.get('hppIdr')?.source).toBe('ASSUMED');
  });

  it('has an ASSUMED entry for every default scope', () => {
    expect(defaultEntries().every((e) => e.source === 'ASSUMED')).toBe(true);
    expect(defaultEntries().length).toBeGreaterThan(60);
  });
});

describe('the lookup chain and the accessors', () => {
  it('takes the exact scope, then all, then the code default', () => {
    const a = buildAssumptions(2, '2026-12', [stored('gallonsPerWeek', 'cat:kos', 11), stored('gallonsPerWeek', 'all', 7)]);
    expect(a.num('gallonsPerWeek', 'cat:kos')).toBe(11);
    expect(a.num('gallonsPerWeek', 'cat:salon')).toBe(7);
    const b = buildAssumptions(1, '2026-12', []);
    expect(b.num('gallonsPerWeek', 'cat:salon')).toBe(3);
    expect(b.get('gallonsPerWeek', 'cat:nothing')).toBeNull();
    expect(() => b.num('gallonsPerWeek', 'cat:nothing')).toThrow();
  });

  it('prices by the segment of the category, reseller by default AGEN', () => {
    const a = buildAssumptions(1, '2026-12', [stored('priceIdr', 'seg:GROSIR', 6500, null, 'SURVEY')]);
    expect(a.segmentOf('kos')).toBe('GROSIR');
    expect(a.segmentOf('agen_galon')).toBe('AGEN');
    expect(a.segmentOf('depot_air')).toBe('GROSIR');
    expect(a.priceFor('kos')).toBe(6500);
    expect(a.priceFor('agen_galon')).toBe(5000);
    expect(a.get('priceIdr', 'seg:GROSIR')).toEqual({ value: 6500, source: 'SURVEY' });
    const moved = buildAssumptions(1, '2026-12', [stored('segment', 'cat:kos', null, 'DEPOT')]);
    expect(moved.priceFor('kos')).toBe(7000);
  });

  it('falls from a depot to all for fixed cost and capacity', () => {
    const a = buildAssumptions(1, '2026-12', [stored('capacityGallons', 'depot:JKT-01', 9500)]);
    expect(a.depotCapacity('JKT-01')).toBe(9500);
    expect(a.depotCapacity('JKT-02')).toBe(8000);
    expect(a.depotFixedCost('JKT-02')).toBe(12_000_000);
  });

  it('clamps rampAt to months 1 to 6, and reads steady state at 6', () => {
    const a = buildAssumptions(null, null, []);
    expect([1, 2, 3, 4, 5, 6].map((n) => a.rampAt(n))).toEqual([0.25, 0.5, 0.75, 1, 1, 1]);
    expect(a.rampAt(0)).toBe(0.25);
    expect(a.rampAt(24)).toBe(1);
  });

  it('shows households as unknown (null) until BPS is imported, never zero', () => {
    expect(buildAssumptions(null, null, []).households('3171010')).toBeNull();
    expect(buildAssumptions(1, '2026-12', [stored('households', 'kec:3171010', 85000)]).households('3171010')).toBe(85000);
    expect(buildAssumptions(null, null, []).refillShare('3501010')).toBeNull();
  });

  it('is a placeholder until nothing is ASSUMED any more', () => {
    const all = defaultEntries().map((e) => ({ ...e, source: 'TYPED' as const }));
    expect(buildAssumptions(1, '2026-12', all).isPlaceholder).toBe(false);
    expect(buildAssumptions(1, '2026-12', all.slice(1)).isPlaceholder).toBe(true);
  });
});

describe('typed values', () => {
  it('turns percent into the stored fraction and back', () => {
    expect(fractionOf(60)).toBe(0.6);
    expect(fractionOf(33.33)).toBe(0.3333);
    expect(percentOf(0.3333)).toBe(33.33);
    expect(percentOf(fractionOf(12.5))).toBe(12.5);
  });

  it('accepts a decimal comma or point, refuses anything else', () => {
    expect(readNumber('4,33')).toBe(4.33);
    expect(readNumber(' 4.33 ')).toBe(4.33);
    expect(readNumber('4,33,1')).toBeNull();
    expect(readNumber('-1')).toBeNull();
    expect(readNumber('1e3')).toBeNull();
    expect(readNumber('')).toBeNull();
  });

  it('keeps a value inside its bounds, in the unit the key is shown in', () => {
    const conv = KEY_BY_NAME.get('conversion');
    const price = KEY_BY_NAME.get('priceIdr');
    const seg = KEY_BY_NAME.get('segment');
    if (!conv || !price || !seg) throw new Error('missing key');
    expect(readValue(conv, '10')).toEqual({ num: 0.1, text: null });
    expect(readValue(conv, '101')).toBe('range');
    expect(readValue(price, '499')).toBe('range');
    expect(readValue(price, '6500')).toEqual({ num: 6500, text: null });
    expect(readValue(seg, 'AGEN')).toEqual({ num: null, text: 'AGEN' });
    expect(readValue(seg, 'MURAH')).toBe('range');
  });

  it('refuses scopes a key does not know', () => {
    expect(isScopeOf('priceIdr', 'seg:GROSIR')).toBe(true);
    expect(isScopeOf('priceIdr', 'all')).toBe(false);
    expect(isScopeOf('households', 'kec:3171010')).toBe(true);
    expect(isScopeOf('households', 'kec:12')).toBe(false);
    expect(isScopeOf('fixedCostIdr', 'depot:JKT-01')).toBe(true);
    expect(isScopeOf('fixedCostIdr', 'depot:BKS-Puri Gading')).toBe(true);
    expect(isScopeOf('fixedCostIdr', 'depot: BKS')).toBe(false);
    expect(isScopeOf('conversion', 'cat:agen_galon')).toBe(false);
    expect(isScopeOf('nothing', 'all')).toBe(false);
  });

  it('holds the ramp to non-decreasing', () => {
    expect(rampHolds(defaultEntries())).toBe(true);
    expect(rampHolds([stored('ramp', 'ramp:1', 0.5), stored('ramp', 'ramp:2', 0.4)])).toBe(false);
    expect(rampHolds([stored('ramp', 'ramp:1', 0.5), stored('ramp', 'ramp:3', 0.5)])).toBe(true);
  });
});

describe('the competitor cut', () => {
  it('cuts each competitor by its share, up to the cap', () => {
    expect(competitorFactor(0, 0.02, 0.6)).toBe(1);
    expect(competitorFactor(5, 0.02, 0.6)).toBeCloseTo(0.9, 10);
    expect(competitorFactor(30, 0.02, 0.6)).toBeCloseTo(0.4, 10);
    expect(competitorFactor(100, 0.02, 0.6)).toBeCloseTo(0.4, 10);
  });
});

describe('the simulation keys (AI-16)', () => {
  it('answers the HQ defaults, royalty 5% and no fixed fee', () => {
    const a = buildAssumptions(null, null, []);
    expect(a.num('simGallonsPerDay')).toBe(200);
    expect(a.num('simInvestOwnerIdr')).toBe(150_000_000);
    expect(a.num('simInvestGroupPerDepotIdr')).toBe(120_000_000);
    expect(a.num('simGroupDepots')).toBe(3);
    expect(a.num('simRoyaltyPct')).toBe(0.05);
    expect(a.num('simFeeMonthlyIdr')).toBe(0);
    expect(a.num('simVolMultPesimis')).toBe(0.7);
    expect(a.num('simVolMultOptimis')).toBe(1.2);
    expect(a.get('simRoyaltyPct')?.source).toBe('ASSUMED');
  });

  it('takes only scope all and holds bounds', () => {
    for (const key of ['simGallonsPerDay', 'simInvestOwnerIdr', 'simInvestGroupPerDepotIdr', 'simGroupDepots', 'simRoyaltyPct', 'simFeeMonthlyIdr', 'simVolMultPesimis', 'simVolMultOptimis']) {
      expect(isScopeOf(key, 'all'), key).toBe(true);
      expect(isScopeOf(key, 'depot:X1'), key).toBe(false);
    }
    const royalty = KEY_BY_NAME.get('simRoyaltyPct')!;
    expect(readValue(royalty, '8')).toEqual({ num: 0.08, text: null });
    expect(readValue(royalty, '101')).toBe('range');
    expect(readValue(KEY_BY_NAME.get('simGroupDepots')!, '1')).toBe('range');
  });
});
