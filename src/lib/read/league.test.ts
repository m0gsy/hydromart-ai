import { describe, expect, it } from 'vitest';

import { comparisonDays, leagueRows, networkUsual, splitOf, topBottom, usual } from './league';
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
