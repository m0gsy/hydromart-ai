import { describe, expect, it } from 'vitest';

import type { Answer } from '@/lib/read/types';

import { cashByDepot, cashDay, cashOf, dailyTarget, depotSentence, median, networkSentence, orderDecisions, rankVsTarget, shortfallExplained, vsTarget, weekChange, type AiDecision, type HdDecision } from './model';

const answer = (value: unknown, status: Answer['status'] = 'ok'): Answer => ({
  metricId: 'x',
  period: { unit: 'day', from: '2026-11-17', to: '2026-11-17' },
  scope: { depotIds: [], legalEntityIds: [] },
  value,
  status,
  unit: 'Rp',
  asOf: '2026-11-18T02:30:00.000Z',
});

describe('daily target', () => {
  it('is the monthly target over the days of that month', () => {
    expect(dailyTarget(294_500_000, '2026-11-17') * 30).toBeCloseTo(294_500_000);
    expect(dailyTarget(294_500_000, '2026-10-17')).toBe(9_500_000); // 31 days
    expect(dailyTarget(29_000_000, '2028-02-10')).toBe(1_000_000); // leap February
  });
});

describe('the network sentence (PDF page 7)', () => {
  const depots = new Map([['a', 9_430_000]]);
  const vs = vsTarget(depots, new Map([['a', 294_500_000]]), '2026-10-31');

  it('writes Rp9,43 jt, 99% and the daily target Rp9,50 jt', () => {
    expect(networkSentence(9_430_000, vs && { ...vs, used: 9, of: 9 }, 9)).toBe('Omzet kemarin Rp9,43 jt atau 99% dari target Rp9,50 jt (9 depot).');
  });

  it('names the omzet only when no target is set', () => {
    expect(vsTarget(depots, new Map([['a', null]]), '2026-10-31')).toBeNull();
    expect(networkSentence(9_430_000, null, 9)).toBe('Omzet kemarin Rp9,43 jt (9 depot).');
    expect(networkSentence(null, null, 9)).toBeNull();
  });

  it('counts only the depots that have a target, and says so', () => {
    const some = vsTarget(new Map([['a', 5_000_000], ['b', 4_000_000]]), new Map([['a', 31_000_000]]), '2026-10-31');
    expect(some).toMatchObject({ actual: 5_000_000, target: 1_000_000, used: 1, of: 2 });
    expect(networkSentence(9_000_000, some, 2)).toContain('(1 dari 2 depot punya target)');
  });

  it('writes the depot sentence in millions (PDF page 9)', () => {
    const one = vsTarget(new Map([['d', 440_000]]), new Map([['d', 27_900_000]]), '2026-10-31');
    expect(depotSentence(440_000, one)).toBe('Omzet kemarin Rp0,44 jt, 49% dari target.');
    expect(depotSentence(440_000, null)).toBe('Omzet kemarin Rp0,44 jt.');
  });
});

describe('weekChange', () => {
  it('is +5,7% for Rp9,43 jt against Rp8,92 jt', () => {
    expect(weekChange(9_430_000, 8_920_000)).toBe('+5,7%');
    expect(weekChange(1, null)).toBeNull();
    expect(weekChange(1, 0)).toBeNull();
  });
});

describe('median', () => {
  it('takes the middle, or the mean of the two middle ones', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('orderDecisions', () => {
  const ai = (id: string, dueAt: number, overdue: boolean): AiDecision => ({ kind: 'ai', id, title: id, meta: '', dueAt, overdue, href: '/inbox' });
  const hd = (key: string, oldestAt: number | null): HdDecision => ({ kind: 'hd', key, count: 1, oldestAt, href: '/x' });

  it('puts overdue AI first, then HD oldest first, then the other AI by due time, at most 3', () => {
    const out = orderDecisions([ai('late-2', 20, true), ai('soon', 5, false), ai('late-1', 10, true), ai('later', 9, false)], [hd('new', 300), hd('old', 100), hd('none', null)]);
    expect(out.map((d) => (d.kind === 'ai' ? d.id : d.key))).toEqual(['late-1', 'late-2', 'old']);
  });

  it('with HYDROMART items: the overdue AI item, then the oldest HD item, then the nearest due AI item', () => {
    const item = (key: string, createdAt: string): HdDecision => ({ kind: 'hd', key, count: 1, oldestAt: Date.parse(createdAt), href: '/x', item: { id: key, title: key, amountRp: null, requesterRole: null, createdAt, depotId: null } });
    const out = orderDecisions([ai('soon', 5, false), ai('late', 10, true), ai('later', 9, false)], [item('oldest', '2026-11-17T09:40:00Z')]);
    expect(out.map((d) => (d.kind === 'ai' ? d.id : d.key))).toEqual(['late', 'oldest', 'soon']);
  });

  it('fills the rest from HD and then AI by due time when nothing is overdue', () => {
    const out = orderDecisions([ai('b', 9, false), ai('a', 5, false)], [hd('q', 1)]);
    expect(out.map((d) => (d.kind === 'ai' ? d.id : d.key))).toEqual(['q', 'a', 'b']);
  });
});

describe('cash (U-04 and U-05)', () => {
  const cod = (expected: number, short: number) => ({ collectedIdr: expected, depositedIdr: expected - short, undepositedIdr: 0, expectedIdr: expected, shortfallIdr: short, surplusIdr: 0 });
  const till = (cash: number, short: number) => ({ cashIdr: cash, shiftVariance: { shifts: 2, shortfallIdr: short, surplusIdr: 0 } });

  it('is recorded = expected COD + counter cash, short = both shortfalls; shown = recorded - short (PDF: Rp5,97 jt of Rp6,12 jt)', () => {
    expect(cashOf(cod(4_000_000, 100_000), till(2_120_000, 50_000))).toEqual({ recorded: 6_120_000, shortfall: 150_000 });
  });

  it('is unknown, never 0, when a part is missing', () => {
    expect(cashOf(cod(1, 0), { cashIdr: 5, shiftVariance: { status: 'belum_ada', reason: 'down' } })).toBeNull();
    expect(cashOf(null, till(1, 0))).toBeNull();
  });

  it('sums per depot into the network, and gives no total while a depot is unknown', () => {
    const a = answer({ total: 0, byDepot: [{ depotId: 'a', value: cod(4_000_000, 100_000) }, { depotId: 'b', value: cod(0, 0) }] });
    const b = answer({ total: 0, byDepot: [{ depotId: 'a', value: till(2_120_000, 50_000) }, { depotId: 'b', value: till(0, 0) }] });
    expect(cashByDepot(a, b)?.total).toEqual({ recorded: 6_120_000, shortfall: 150_000 });
    const partial = answer({ total: 0, byDepot: [{ depotId: 'a', value: till(2_120_000, 50_000) }] });
    const out = cashByDepot(a, partial);
    expect(out?.byDepot.size).toBe(1);
    expect(out?.total).toBeNull();
    expect(cashByDepot(answer(null, 'belum_ada'), b)).toBeNull();
  });

  it('reads one network day without a split', () => {
    expect(cashDay(answer(cod(10, 1)), answer(till(5, 0)))).toEqual({ recorded: 15, shortfall: 1 });
    expect(cashDay(answer(null, 'ditahan'), answer(till(5, 0)))).toBeNull();
  });
});

describe('rankVsTarget', () => {
  const depots = [
    { depotId: 'a', name: 'Depot A' },
    { depotId: 'b', name: 'Depot B' },
    { depotId: 'c', name: 'Depot C' },
    { depotId: 'd', name: 'Depot D' },
  ];
  it('ranks by percent of the daily target and lists a depot without a target apart', () => {
    const r = rankVsTarget(
      depots,
      new Map([['a', 800_000], ['b', 2_570_000], ['c', 1_000_000]]),
      new Map([['a', 31_000_000], ['b', 31_000_000], ['c', 31_000_000], ['d', null]]),
      '2026-10-17',
    );
    expect(r.ranked.map((x) => [x.name, Math.round(x.pct), Math.round(x.gap)])).toEqual([
      ['Depot B', 257, 1_570_000],
      ['Depot C', 100, 0],
      ['Depot A', 80, -200_000],
    ]);
    expect(r.noTarget).toEqual(['Depot D']);
    expect(r.noData).toEqual([]);
  });

  it('keeps a depot with a target but no answer out of the ranking, not at 0%', () => {
    const r = rankVsTarget(depots.slice(0, 2), new Map([['a', 1]]), new Map([['a', 31], ['b', 31]]), '2026-10-17');
    expect(r.ranked.map((x) => x.name)).toEqual(['Depot A']);
    expect(r.noData).toEqual(['Depot B']);
  });
});

describe('shortfallExplained', () => {
  const f = (over: object = {}) => ({ rule: 'LARGE_SHORTFALL', period: '2026-11-17..2026-11-17', depotId: 'a', ...over });
  const short = new Set(['a']);
  it('needs a cash rule, a period that includes the day, and a depot that is short', () => {
    expect(shortfallExplained([f()], '2026-11-17', short, true)).toBe(true);
    expect(shortfallExplained([f({ period: '2026-11' })], '2026-11-17', short, true)).toBe(true);
    expect(shortfallExplained([f({ period: '2026-10' })], '2026-11-17', short, true)).toBe(false);
    expect(shortfallExplained([f({ period: '2026-11-01..2026-11-16' })], '2026-11-17', short, true)).toBe(false);
    expect(shortfallExplained([f({ depotId: 'b' })], '2026-11-17', short, true)).toBe(false);
    expect(shortfallExplained([f({ rule: 'AGENT_SPEND_PACE' })], '2026-11-17', short, true)).toBe(false);
  });
  it('a flag for the whole scope covers the network figure only', () => {
    expect(shortfallExplained([f({ depotId: null })], '2026-11-17', short, true)).toBe(true);
    expect(shortfallExplained([f({ depotId: null })], '2026-11-17', short, false)).toBe(false);
  });
});
