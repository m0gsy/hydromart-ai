import { describe, expect, it } from 'vitest';

import { comparisonDays, leagueRows, monthShare, networkUsual, splitOf, targetsOf, topBottom, usual } from './league';
import { D1, D2, D3, D4, envelope, split } from './test-api';

const depots = [
  { depotId: D1, name: 'Alfa' },
  { depotId: D2, name: 'Beta' },
  { depotId: D3, name: 'Gamma' },
  { depotId: D4, name: 'Delta' },
];
const day = (byDepot: Record<string, number>) => splitOf(split('P-01', '2026-11-10', byDepot));
const yesterday = (byDepot: Record<string, number>) => splitOf(split('P-01', '2026-11-17', byDepot))!;

describe('the same weekday of the four weeks before', () => {
  it('is 7, 14, 21 and 28 days back', () => {
    expect(comparisonDays('2026-11-17')).toEqual(['2026-11-10', '2026-11-03', '2026-10-27', '2026-10-20']);
  });
});

describe('splitOf', () => {
  it('takes a split only from an ok answer of the right shape', () => {
    expect(splitOf(split('P-01', '2026-11-10', { [D1]: 5 }))?.total).toBe(5);
    expect(splitOf(envelope({ metricId: 'P-01', status: 'belum_ada', reason: 'x' }))).toBeNull();
    expect(splitOf(envelope({ metricId: 'P-01', value: 5 }))).toBeNull();
    expect(splitOf(null)).toBeNull();
  });
});

describe('usual', () => {
  it('averages the days that have a value, and wants at least two', () => {
    expect(usual([100, 200, null, 300])).toEqual({ avg: 200, days: 3 });
    expect(usual([100, null, undefined, null])).toBeNull();
    expect(usual([0, 0])).toEqual({ avg: 0, days: 2 });
  });
});

describe('the league', () => {
  const full = { [D1]: 100, [D2]: 100, [D3]: 100, [D4]: 100 };
  const past = [day(full), day(full), null, null];

  it('ranks by percent of the depot own usual, best first', () => {
    const rows = leagueRows(depots, yesterday({ [D1]: 80, [D2]: 130, [D3]: 100, [D4]: 50 }), past);
    expect(rows.map((r) => [r.name, Math.round(r.pct!), r.rank])).toEqual([
      ['Beta', 130, 1],
      ['Gamma', 100, 2],
      ['Alfa', 80, 3],
      ['Delta', 50, 4],
    ]);
  });

  it('gives ties one rank (on the percent as shown) and breaks them by name', () => {
    const rows = leagueRows(depots, yesterday({ [D1]: 90, [D2]: 90.4, [D3]: 120, [D4]: 90 }), past);
    expect(rows.map((r) => [r.name, r.rank])).toEqual([
      ['Gamma', 1],
      ['Alfa', 2],
      ['Beta', 2],
      ['Delta', 2],
    ]);
  });

  it('leaves out a depot with no data yesterday, too few comparison days, or a usual of nothing', () => {
    const thin = [day({ [D1]: 100, [D2]: 100, [D3]: 0, [D4]: 100 }), day({ [D1]: 100, [D3]: 0, [D4]: 100 }), null, null];
    const rows = leagueRows(depots, yesterday({ [D1]: 100, [D2]: 100, [D3]: 10 }), thin);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by.Alfa?.rank).toBe(1);
    expect(by.Beta?.why).toBe('belum ada pembanding (1 dari 4 hari sejenis terbaca)');
    expect(by.Gamma?.why).toBe('biasanya nol, tidak ada yang dibandingkan');
    expect(by.Delta?.why).toBe('tidak ada data kemarin');
    // Not ranked comes last, and never as 0%.
    expect(rows.slice(-3).every((r) => r.pct === null && r.rank === null)).toBe(true);
  });

  it('names a depot the scope answer did not', () => {
    const rows = leagueRows([], yesterday({ [D1]: 100 }), past);
    expect(rows[0]?.name).toBe('Depot 11111111');
  });

  it('takes three best and three worst without repeating a depot', () => {
    const rows = leagueRows(depots, yesterday({ [D1]: 80, [D2]: 130, [D3]: 100, [D4]: 50 }), past);
    const { top, bottom } = topBottom(rows);
    expect(top.map((r) => r.name)).toEqual(['Beta', 'Gamma', 'Alfa']);
    expect(bottom.map((r) => r.name)).toEqual(['Delta']);
  });
});

describe('the network against its own usual', () => {
  it('divides the total by the average of the totals', () => {
    const past = [day({ [D1]: 100 }), day({ [D1]: 100 }), day({ [D1]: 100 }), day({ [D1]: 100 })];
    expect(networkUsual(yesterday({ [D1]: 99 }), past).pct).toBe(99);
    expect(networkUsual(yesterday({ [D1]: 99 }), [null, null, null, null]).pct).toBeNull();
  });
});

describe('the league against a target', () => {
  const full = { [D1]: 100, [D2]: 100, [D3]: 100, [D4]: 100 };
  const past = [day(full), day(full), null, null];
  const y = yesterday({ [D1]: 80, [D2]: 130, [D3]: 100, [D4]: 50 });
  const targetAnswer = (byDepot: { depotId: string; pct: number | null }[]) =>
    envelope({ metricId: 'T-01', value: { target: null, actual: 0, pct: null, byDepot: byDepot.map((r) => ({ ...r, target: r.pct === null ? null : 1, actual: 0 })) } });

  // 15 Nov 2026 12.00 WIB = 05:00Z
  const at = (iso: string) => Date.parse(iso);
  const NOON_15 = at('2026-11-15T05:00:00Z');

  it('takes the share as the time elapsed through now in WIB, over the month', () => {
    // 14 whole days + half of the 15th, of 30
    expect(monthShare('2026-11-14', NOON_15)).toBeCloseTo(14.5 / 30, 10);
    expect(monthShare('2026-02-14', at('2026-02-15T05:00:00Z'))).toBeCloseTo(14.5 / 28, 10);
  });

  it('is the whole month for a closed one (today is the 1st, the day was last month)', () => {
    expect(monthShare('2026-10-31', at('2026-11-01T02:30:00Z'))).toBe(1);
    expect(monthShare('2026-12-31', at('2027-01-02T02:30:00Z'))).toBe(1);
  });

  it('is not used until three full days of a running month are behind us', () => {
    expect(monthShare('2026-11-01', at('2026-11-02T02:30:00Z'))).toBeNull();
    expect(monthShare('2026-11-02', at('2026-11-03T16:59:00Z'))).toBeNull();
  });

  it('starts at the 4th (WIB)', () => {
    expect(monthShare('2026-11-03', at('2026-11-04T02:30:00Z'))).toBeCloseTo((3 + 9.5 / 24) / 30, 10);
  });

  it('reads only depots with a pct from an ok answer', () => {
    const t = targetsOf(targetAnswer([{ depotId: D1, pct: 40 }, { depotId: D2, pct: null }]));
    expect([...t!]).toEqual([[D1, 40]]);
    expect(targetsOf(envelope({ metricId: 'T-01', status: 'belum_ada', reason: 'x' }))).toBeNull();
    expect(targetsOf(envelope({ metricId: 'T-01', value: 5 }))).toBeNull();
    expect(targetsOf(null)).toBeNull();
  });

  it('uses the pace for a depot with a target (100 = on track) and usual for one without', () => {
    // 15 of 30 days gone: 50% of target is exactly on track, 30% is 60% of the pace.
    const rows = leagueRows(depots, y, past, new Map([[D1, 50], [D4, 30]]), 0.5);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect([by.Alfa!.basis, by.Alfa!.pct, by.Alfa!.targetPct]).toEqual(['target', 100, 50]);
    expect([by.Delta!.basis, by.Delta!.pct]).toEqual(['target', 60]);
    expect([by.Beta!.basis, by.Beta!.pct]).toEqual(['usual', 130]);
    // One ranking over both kinds of number: Beta 130, Gamma 100 (usual), Alfa 100 (target), Delta 60.
    expect(rows.map((r) => [r.name, r.rank])).toEqual([['Beta', 1], ['Alfa', 2], ['Gamma', 2], ['Delta', 4]]);
  });

  it('ranks a depot on its target even with too few comparison days, but not one with no data yesterday', () => {
    const rows = leagueRows(depots, yesterday({ [D1]: 80 }), [null, null, null, null], new Map([[D1, 50], [D2, 50]]), 0.5);
    expect(rows.find((r) => r.name === 'Alfa')?.pct).toBe(100);
    expect(rows.find((r) => r.name === 'Beta')?.pct).toBeNull();
  });

  it('is plain usual for everyone when there are no targets', () => {
    const rows = leagueRows(depots, y, past, null, 0.5);
    expect(rows.every((r) => r.basis === 'usual')).toBe(true);
    expect(rows.map((r) => r.name)).toEqual(['Beta', 'Gamma', 'Alfa', 'Delta']);
  });

  it('stays on usual without a usable share (early month, or a non-finite one), never NaN', () => {
    const t = new Map([[D1, 50]]);
    for (const share of [null, 0, Number.NaN, Number.POSITIVE_INFINITY]) {
      const rows = leagueRows(depots, y, past, t, share);
      expect(rows.every((r) => r.basis === 'usual' && Number.isFinite(r.pct))).toBe(true);
    }
  });

  it('on a closed month the pct is the whole-month percent (share 1)', () => {
    const rows = leagueRows(depots, y, past, new Map([[D1, 87]]), 1);
    expect(rows.find((r) => r.name === 'Alfa')).toMatchObject({ basis: 'target', pct: 87, targetPct: 87 });
  });

  it('a pct of 0 is a real 0% pace, a null pct is no target', () => {
    const t = targetsOf(targetAnswer([{ depotId: D1, pct: 0 }, { depotId: D2, pct: null }]))!;
    const rows = leagueRows(depots, y, past, t, 0.5);
    expect(rows.find((r) => r.name === 'Alfa')).toMatchObject({ basis: 'target', pct: 0 });
    expect(rows.find((r) => r.name === 'Beta')?.basis).toBe('usual');
  });
});
