import { describe, expect, it } from 'vitest';

import { buildAssumptions, type Entry } from '@/lib/area/assumptions';

import { defaultInput, HEADER, HQ_SOURCE, invalidReason, labelsFor, parameterRows, parseRunInput, royaltyNote, SCENARIOS, simulate, type ParamRow, type RunInput, type SimResult } from './depot';

const e = (key: string, scope: string, num: number): Entry => ({ key, scope, num, text: null, source: 'TYPED' });
const rowsWith = (over: Record<string, number> = {}, handover: string | null = null): ParamRow[] =>
  parameterRows(buildAssumptions(1, '2026-11', [e('weeksPerMonth', 'all', 30 / 7), ...Object.entries(over).map(([k, v]) => e(k, 'all', v))]), handover);
const input = (over: Partial<RunInput> = {}): RunInput => ({ package: 'OWNER', gallonsPerDay: 200, shareGrosir: 0, shareAgen: 0, shareDepot: 100, investmentIdr: null, ...over });
const run = (rows: ParamRow[], i: RunInput): SimResult => {
  const r = simulate(rows, i);
  if (!r.ok) throw new Error(r.reason);
  return r.result;
};
const nets = (r: SimResult, s: 'pesimis' | 'dasar' | 'optimis', n = 4) => r.scenarios[s].monthly.slice(0, n).map((m) => m.net);

describe('the worked vectors of the spec', () => {
  it('V1 dasar, Owner, 200 gallons a day', () => {
    const r = run(rowsWith(), input());
    const d = r.scenarios.dasar;
    expect(d.monthly.slice(0, 4).map((m) => m.volGallons)).toEqual([1500, 3000, 4500, 6000]);
    expect(nets(r, 'dasar')).toEqual([-7_275_000, -2_550_000, 2_175_000, 6_900_000]);
    expect(d.bepMonth).toBe(3);
    expect(d.monthly[3]?.cumulative).toBe(-150_750_000);
    expect(d.monthly[24]?.cumulative).toBe(-5_850_000);
    expect(d.monthly[25]?.cumulative).toBe(1_050_000);
    expect(d.paybackMonth).toBe(26);
    expect(d.capped).toBe(false);
  });

  it('V2 pesimis and optimis, and the ordering null > 26 > 18', () => {
    const r = run(rowsWith(), input());
    expect(nets(r, 'pesimis')).toEqual([-8_692_500, -5_385_000, -2_077_500, 1_230_000]);
    expect(r.scenarios.pesimis.bepMonth).toBe(4);
    expect(r.scenarios.pesimis.monthly[3]?.cumulative).toBe(-164_925_000);
    expect(r.scenarios.pesimis.paybackMonth).toBeNull();
    expect(nets(r, 'optimis')).toEqual([-6_330_000, -660_000, 5_010_000, 10_680_000]);
    expect(r.scenarios.optimis.bepMonth).toBe(3);
    expect(r.scenarios.optimis.monthly[16]?.cumulative).toBe(-2_460_000);
    expect(r.scenarios.optimis.monthly[17]?.cumulative).toBe(8_220_000);
    expect(r.scenarios.optimis.paybackMonth).toBe(18);
  });

  it('V3 the capacity cap', () => {
    const r = run(rowsWith(), input({ gallonsPerDay: 400 }));
    const d = r.scenarios.dasar;
    expect(d.capped).toBe(true);
    expect(d.monthly.slice(0, 4).map((m) => m.volGallons)).toEqual([3000, 6000, 8000, 8000]);
    expect(nets(r, 'dasar')).toEqual([-2_550_000, 6_900_000, 13_200_000, 13_200_000]);
    expect(d.bepMonth).toBe(2);
    expect(d.monthly[2]?.cumulative).toBe(-132_450_000);
    expect(d.monthly[12]?.cumulative).toBe(-450_000);
    expect(d.paybackMonth).toBe(14);
  });

  it('V4 Grup: three identical depots at Rp120 juta each', () => {
    const r = run(rowsWith(), input({ package: 'GROUP' }));
    const d = r.scenarios.dasar;
    expect(r.depotCount).toBe(3);
    expect(r.investmentIdr).toBe(360_000_000);
    expect(nets(r, 'dasar')).toEqual([-21_825_000, -7_650_000, 6_525_000, 20_700_000]);
    expect(d.monthly[3]?.cumulative).toBe(-362_250_000);
    expect(d.monthly[20]?.cumulative).toBe(-10_350_000);
    expect(d.monthly[21]?.cumulative).toBe(10_350_000);
    expect(d.paybackMonth).toBe(22);
    expect(d.bepMonth).toBe(3);
  });

  it('V5 a flat fee instead of a percent', () => {
    const r = run(rowsWith({ simRoyaltyPct: 0, simFeeMonthlyIdr: 1_000_000 }), input());
    expect(r.scenarios.dasar.monthly[0]?.net).toBe(-7_750_000);
    expect(r.scenarios.dasar.monthly[3]?.net).toBe(8_000_000);
  });

  it('V7 the mix sets the average price; a mix that is not 100 is refused', () => {
    expect(run(rowsWith(), input({ shareGrosir: 50, shareDepot: 50 })).avgPriceIdr).toBe(6500);
    const bad = simulate(rowsWith(), input({ shareGrosir: 49, shareDepot: 50 }));
    expect(bad).toMatchObject({ ok: false, error: 'INVALID' });
  });
});

describe('the temporary HQ defaults (owner, 28 Nov)', () => {
  it('computes with royalty 5% and no fixed fee, never refuses', () => {
    const rows = rowsWith();
    expect(rows.find((r) => r.key === 'simRoyaltyPct')?.value).toBe(0.05);
    expect(rows.find((r) => r.key === 'simFeeMonthlyIdr')?.value).toBe(0);
    expect(simulate(rows, input()).ok).toBe(true);
  });

  it('labels the rate as a temporary HQ assumption with the live values', () => {
    const rows = rowsWith();
    const note = 'Asumsi HQ sementara, bukan bagian prospektus: royalti 5% dari omzet, tanpa biaya tetap bulanan. Diganti dengan angka prospektus terdaftar.';
    expect(royaltyNote(rows)).toBe(note);
    expect(rows.filter((r) => r.source === note).map((r) => r.key)).toEqual(['simRoyaltyPct', 'simFeeMonthlyIdr']);
    expect(royaltyNote(rowsWith({ simRoyaltyPct: 0.08, simFeeMonthlyIdr: 500_000 }))).toContain('royalti 8% dari omzet, biaya tetap Rp500.000 per bulan');
  });
});

describe('the invariants', () => {
  it('pesimis <= dasar <= optimis at every month, and the payback is non-decreasing from optimis to pesimis', () => {
    for (const gallonsPerDay of [50, 120, 200, 400, 1000]) {
      for (const pkg of ['OWNER', 'GROUP'] as const) {
        const r = run(rowsWith(), input({ gallonsPerDay, package: pkg, shareGrosir: 30, shareAgen: 20, shareDepot: 50 }));
        const [p, d, o] = SCENARIOS.map((s) => r.scenarios[s]) as [SimResult['scenarios']['dasar'], SimResult['scenarios']['dasar'], SimResult['scenarios']['dasar']];
        for (let t = 0; t < 36; t++) {
          expect(p.monthly[t]!.net).toBeLessThanOrEqual(d.monthly[t]!.net);
          expect(d.monthly[t]!.net).toBeLessThanOrEqual(o.monthly[t]!.net);
          expect(p.monthly[t]!.cumulative).toBeLessThanOrEqual(d.monthly[t]!.cumulative);
          expect(d.monthly[t]!.cumulative).toBeLessThanOrEqual(o.monthly[t]!.cumulative);
        }
        const inf = (n: number | null) => n ?? Infinity;
        expect(inf(o.paybackMonth)).toBeLessThanOrEqual(inf(d.paybackMonth));
        expect(inf(d.paybackMonth)).toBeLessThanOrEqual(inf(p.paybackMonth));
      }
    }
  });

  it('refuses bad inputs: out of range, NaN, negative, Infinity, a fraction in the mix', () => {
    const rows = rowsWith();
    for (const bad of [{ gallonsPerDay: 9 }, { gallonsPerDay: 2001 }, { gallonsPerDay: Number.NaN }, { gallonsPerDay: -5 }, { gallonsPerDay: Infinity }, { investmentIdr: 999_999 }, { investmentIdr: Infinity }, { investmentIdr: Number.NaN }, { shareGrosir: 0.5, shareDepot: 99.5 }, { shareGrosir: -10, shareDepot: 110 }]) {
      expect(simulate(rows, input(bad)).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it('keeps an overridden modal and says so', () => {
    const r = run(rowsWith(), input({ investmentIdr: 100_000_000 }));
    expect(r.investmentOverridden).toBe(true);
    expect(r.scenarios.dasar.monthly[3]?.cumulative).toBe(-100_000_000 + (-7_275_000 - 2_550_000 + 2_175_000 + 6_900_000));
  });

  it('starts the form from the HQ defaults', () => {
    expect(defaultInput(rowsWith())).toMatchObject({ package: 'OWNER', gallonsPerDay: 200, shareDepot: 100, investmentIdr: null });
  });
});

describe('the labels', () => {
  it('always has the header and a source text for every parameter row', () => {
    const rows = rowsWith();
    const l = labelsFor(rows);
    expect(l.header).toBe(HEADER);
    expect(l.sources).toHaveLength(rows.length);
    for (const s of l.sources) expect(s.source.length, s.key).toBeGreaterThan(0);
    expect(rows.filter((r) => r.source === HQ_SOURCE).length).toBe(rows.length - 2);
  });

  it('says "prospektus versi X" only for a backed key with an active handover', () => {
    const a = buildAssumptions(null, null, []);
    expect(parameterRows(a, 'v2', ['hppIdr']).find((r) => r.key === 'hppIdr')?.source).toBe('prospektus versi v2');
    expect(parameterRows(a, null, ['hppIdr']).find((r) => r.key === 'hppIdr')?.source).toBe(HQ_SOURCE);
    expect(parameterRows(a, 'v2').find((r) => r.key === 'hppIdr')?.source).toBe(HQ_SOURCE);
  });

  it('never uses the banned words', () => {
    const text = JSON.stringify([HEADER, labelsFor(rowsWith()), royaltyNote(rowsWith())]).toLowerCase();
    for (const w of ['inves' + 'tor', 'inves' + 'tasi', 'pasti untung']) expect(text).not.toContain(w);
  });
});

describe('parseRunInput', () => {
  const fb = defaultInput(rowsWith());
  const from = (o: Record<string, string>) => parseRunInput((k) => o[k], fb);
  it('takes the fallback for missing fields and reads Rupiah with dots', () => {
    expect(from({})).toEqual(fb);
    expect(from({ package: 'GROUP', gallonsPerDay: '350,5', investmentIdr: 'Rp 200.000.000' })).toMatchObject({ package: 'GROUP', gallonsPerDay: 350.5, investmentIdr: 200_000_000 });
  });
  it('turns garbage into something the validation refuses', () => {
    for (const o of ([{ gallonsPerDay: 'abc' }, { package: 'X' }, { shareGrosir: '-1' }, { investmentIdr: '12x' }, { gallonsPerDay: '1e3' }] as Record<string, string>[])) expect(invalidReason(from(o)), JSON.stringify(o)).not.toBeNull();
  });
});
