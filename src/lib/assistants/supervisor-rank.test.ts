import { describe, expect, it } from 'vitest';

import { checklist, type DepotInput, rankDepots, reasonText, scoreDepot, TOP, WEIGHTS } from './supervisor-rank';

const quiet = (over: Partial<DepotInput> = {}): DepotInput => ({
  depotId: '00000000-0000-4000-8000-000000000001',
  name: 'Depot Alfa',
  followUps: { open: 0, overdue: 0 },
  daysSince: 3,
  findings30: 0,
  hold: false,
  targetBehind: 0,
  shortfall7: 0,
  ...over,
});
const points = (over: Partial<DepotInput>) => scoreDepot(quiet(over)).points;

describe('the points of one depot', () => {
  it('a quiet depot scores nothing', () => {
    expect(points({})).toBe(0);
  });

  it('each rule alone, by the weights', () => {
    expect(points({ hold: true })).toBe(100);
    expect(points({ followUps: { open: 2, overdue: 2 } })).toBe(24);
    expect(points({ followUps: { open: 3, overdue: 1 } })).toBe(12 + 3 * 2);
    expect(points({ daysSince: 21 })).toBe(14);
    expect(points({ daysSince: null })).toBe(30);
    expect(points({ findings30: 2 })).toBe(6);
    expect(points({ targetBehind: 20 })).toBe(10);
    expect(points({ targetBehind: 19.9 })).toBe(0);
    expect(points({ shortfall7: 1 })).toBe(8);
  });

  it('caps every rule', () => {
    expect(points({ followUps: { open: 99, overdue: 99 } })).toBe(60);
    expect(points({ followUps: { open: 99, overdue: 0 } })).toBe(15);
    expect(points({ daysSince: 500 })).toBe(WEIGHTS.staleMax);
    expect(points({ findings30: 99 })).toBe(15);
  });

  it('a visit inside the 14 days adds nothing', () => {
    expect(points({ daysSince: 14 })).toBe(0);
  });

  it('a missing input adds 0 and is named, never read as quiet or as bad', () => {
    const r = scoreDepot(quiet({ followUps: null, daysSince: undefined, findings30: null, hold: null, targetBehind: null, shortfall7: null }));
    expect(r.points).toBe(0);
    expect(r.missing).toEqual(['hold', 'followUps', 'visit', 'findings', 'target', 'shortfall']);
  });

  it('a quality hold outranks an overdue follow-up pile', () => {
    expect(points({ hold: true })).toBeGreaterThan(points({ followUps: { open: 9, overdue: 9 } }));
  });
});

describe('rankDepots', () => {
  const depots = [
    quiet({ depotId: 'b', name: 'Depot Bintara', daysSince: 20 }),
    quiet({ depotId: 'a', name: 'Depot Alfa', daysSince: 20 }),
    quiet({ depotId: 'c', name: 'Depot Citra', hold: true }),
    quiet({ depotId: 'd', name: 'Depot Dua' }),
  ];

  it('puts the highest first, ties by name, and leaves out depots with no points', () => {
    expect(rankDepots(depots).map((r) => r.name)).toEqual(['Depot Citra', 'Depot Alfa', 'Depot Bintara']);
  });

  it('is the same for the same input, whatever the order it came in', () => {
    expect(rankDepots([...depots].reverse())).toEqual(rankDepots(depots));
  });

  it('keeps at most the top ten', () => {
    const many = Array.from({ length: 15 }, (_, i) => quiet({ depotId: String(i), name: `Depot ${String.fromCharCode(65 + i)}`, hold: true }));
    expect(rankDepots(many)).toHaveLength(TOP);
  });
});

describe('the reasons and the checklist', () => {
  it('words each reason in Indonesian, strongest first, with the number the caller writes', () => {
    const r = scoreDepot(quiet({ followUps: { open: 3, overdue: 2 }, daysSince: 21 }));
    expect(r.reasons.map((x) => reasonText(x, String(x.n)))).toEqual(['2 tindak lanjut lewat tenggat', '21 hari sejak kunjungan terakhir', '1 tindak lanjut masih terbuka']);
  });

  it('builds the checklist from a fixed table, each item once', () => {
    const r = scoreDepot(quiet({ hold: true, followUps: { open: 2, overdue: 2 }, daysSince: null, shortfall7: 5 }));
    expect(checklist(r).sort()).toEqual(['Cek status penahanan mutu dan SOP', 'Cocokkan setoran kas COD', 'Jadwalkan kunjungan minggu ini', 'Tanyakan hasil tindak lanjut ke Kepala depot']);
  });
});
