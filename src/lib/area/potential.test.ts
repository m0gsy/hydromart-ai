import { describe, expect, it } from 'vitest';

import { buildAssumptions, defaultEntries, type Entry } from './assumptions';
import { b2bLine, b2cLine, capFactor, depotPotential } from './potential';

const base = (extra: Entry[] = []) => buildAssumptions(1, '2026-11', [...extra, ...defaultEntries().filter((d) => !extra.some((e) => e.key === d.key && e.scope === d.scope))]);
const typed = (key: string, scope: string, num: number): Entry => ({ key, scope, num, text: null, source: 'TYPED' });
const A = base();

describe('b2bLine (vectors 1, 2, 6)', () => {
  it('kos 200: 120 prospects, 12 customers, 415.68 gallons', () => {
    const l = b2bLine(A, { category: 'kos', withPhone: 200 });
    expect(l.prospek).toBeCloseTo(120, 9);
    expect(l.pelanggan).toBeCloseTo(12, 9);
    expect(l.volume).toBeCloseTo(415.68, 9);
    expect(l.omzet).toBeCloseTo(2_494_080, 4);
    expect(l.margin).toBeCloseTo(1_039_200, 4);
  });
  it('pesantren in ramp month 2 is half; months clamp to 1..6', () => {
    const l = b2bLine(A, { category: 'pesantren', withPhone: 40 }, { rampMonth: 2 });
    expect(l.prospek).toBeCloseTo(24, 9);
    expect(l.pelanggan).toBeCloseTo(2.4, 9);
    expect(l.volume).toBeCloseTo(124.704 * 1, 3);
    expect(l.omzet).toBeCloseTo(748_224, 2);
    const at = (m: number) => b2bLine(A, { category: 'kos', withPhone: 200 }, { rampMonth: m }).volume;
    expect(at(9)).toBe(at(6));
    expect(at(0)).toBe(at(1));
    expect(at(1.5)).toBe(at(1));
  });
  it('a changed version changes the result; AGEN price is 5000; a missing cat row falls back', () => {
    const half = base([typed('qualifiedShare', 'cat:kos', 0.3)]);
    expect(b2bLine(half, { category: 'kos', withPhone: 200 }).prospek).toBeCloseTo(60, 9);
    const agen = base([{ key: 'segment', scope: 'cat:kos', num: null, text: 'AGEN', source: 'TYPED' }]);
    expect(agen.priceFor('kos')).toBe(5000);
    const noCat = buildAssumptions(null, null, [typed('conversion', 'all', 0.5)]);
    expect(b2bLine(noCat, { category: 'kos', withPhone: 100 }).pelanggan).toBeCloseTo(30, 9);
  });
  it('every default key resolves for every B2B category without throwing', () => {
    for (const c of ['kos', 'sekolah', 'pesantren', 'tempat_ibadah', 'klinik', 'bengkel', 'salon', 'kebugaran', 'rumah_makan', 'kantor_ruko', 'laundry', 'penginapan', 'pabrik_gudang']) {
      expect(() => b2bLine(buildAssumptions(null, null, []), { category: c, withPhone: 1 })).not.toThrow();
    }
  });
});

describe('depotPotential (vector 3)', () => {
  const rows = [{ category: 'kos', withPhone: 200 }, { category: 'pesantren', withPhone: 40 }];
  const cap500 = base([typed('capacityGallons', 'depot:D1', 500)]);
  it('scales every line by one factor so volume equals capacity', () => {
    const d = depotPotential(cap500, 'D1', rows);
    expect(d.volumeTanpaBatas).toBeCloseTo(665.088, 9);
    expect(d.factor).toBeCloseTo(500 / 665.088, 12);
    expect(d.lines[0]?.volume).toBeCloseTo(312.5, 9);
    expect(d.lines[1]?.volume).toBeCloseTo(187.5, 9);
    expect(d.volume).toBeCloseTo(500, 9);
    expect(d.omzet).toBeCloseTo(3_000_000, 4);
    expect(d.margin).toBeCloseTo(1_250_000, 4);
    expect(d.fixedCost).toBe(12_000_000);
    expect(d.marginAfterFixed).toBeCloseTo(-10_750_000, 4);
  });
  it('a big capacity leaves the volume uncapped; no rows is all zeros; one category in many rows is summed', () => {
    const big = depotPotential(base([typed('capacityGallons', 'depot:D1', 100_000)]), 'D1', rows);
    expect(big.factor).toBe(1);
    expect(big.volume).toBeCloseTo(665.088, 9);
    const none = depotPotential(A, 'D1', []);
    expect(none).toMatchObject({ factor: 1, volume: 0, omzet: 0, margin: 0 });
    const split = depotPotential(A, 'D1', [{ category: 'kos', withPhone: 150 }, { category: 'kos', withPhone: 50 }]);
    expect(split.lines).toHaveLength(1);
    expect(split.volume).toBeCloseTo(415.68, 9);
  });
  it('no depot: no cap, no fixed cost', () => {
    const d = depotPotential(A, null, rows.concat([{ category: 'kos', withPhone: 1e6 }]));
    expect(d.factor).toBe(1);
    expect(d.fixedCost).toBe(0);
  });
  it('property: volume <= capacity, lines add up, factor in (0,1], monotonic in withPhone', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let prev = 0;
    for (let i = 0; i < 200; i += 1) {
      const a = base([typed('capacityGallons', 'depot:D1', 100 + Math.floor(rnd() * 5000)), typed('qualifiedShare', 'all', rnd()), typed('conversion', 'all', rnd())]);
      const d = depotPotential(a, 'D1', [{ category: 'kos', withPhone: Math.floor(rnd() * 900) }, { category: 'klinik', withPhone: Math.floor(rnd() * 900) }]);
      expect(d.volume).toBeLessThanOrEqual(d.capacity + 1e-9);
      expect(d.lines.reduce((n, l) => n + l.volume, 0)).toBeCloseTo(d.volume, 9);
      expect(d.factor).toBeGreaterThan(0);
      expect(d.factor).toBeLessThanOrEqual(1);
    }
    for (const n of [0, 10, 100, 1000]) {
      const v = depotPotential(A, 'D1', [{ category: 'kos', withPhone: n }]).volume;
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(capFactor(0, 5)).toBe(1);
  });
});

describe('b2cLine (vectors 4, 5)', () => {
  const b = base([typed('households', 'kec:3171010', 50_000)]);
  it('households 50,000, 8 competitors, 200 actual', () => {
    const r = b2cLine(b, '3171010', 8, 200);
    expect(r.factor).toBeCloseTo(0.84, 9);
    expect(r.potensiRt).toBeCloseTo(630, 9);
    expect(r.potensiGalon).toBeCloseTo(6819.75, 6);
    expect(r.celahRt).toBeCloseTo(430, 9);
    expect(r.celahGalon).toBeCloseTo(4654.75, 6);
    expect(r.omzet).toBeCloseTo(32_583_250, 3);
    expect(r.margin).toBeCloseTo(16_291_625, 3);
  });
  it('edges: cut capped, gap never negative, actual null, households null, unknown province', () => {
    const many = b2cLine(b, '3171010', 40, 450);
    expect(many.factor).toBeCloseTo(0.4, 9);
    expect(many.potensiRt).toBeCloseTo(300, 9);
    expect(many.celahRt).toBe(0);
    const held = b2cLine(b, '3171010', 40, null);
    expect(held.potensiRt).toBeCloseTo(300, 9);
    expect([held.celahRt, held.omzet, held.margin]).toEqual([null, null, null]);
    expect(b2cLine(A, '3171010', 0, 1)).toMatchObject({ reason: 'bps', potensiRt: null });
    expect(b2cLine(base([typed('households', 'kec:9900001', 10)]), '9900001', 0, 1).reason).toBe('provinsi');
  });
});
