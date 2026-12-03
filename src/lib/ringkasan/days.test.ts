import { describe, expect, it } from 'vitest';

import { chartSummary, depotTrend, monthChart, readWindow, withoutSpike, type DayRow } from './days';

const row = (date: string, byDepot: Record<string, number>): DayRow => ({ date, ok: true, total: Object.values(byDepot).reduce((a, b) => a + b, 0), byDepot: new Map(Object.entries(byDepot)) });

// 17 Nov 2026 is a Tuesday; the Tuesdays before are 10, 3 Nov, 27 and 20 Oct.
const rows: DayRow[] = [
  row('2026-10-20', { s: 500_000, o: 8_000_000 }),
  row('2026-10-27', { s: 510_000, o: 8_000_000 }),
  row('2026-11-03', { s: 510_000, o: 8_000_000 }),
  row('2026-11-10', { s: 520_000, o: 8_000_000 }),
  row('2026-11-17', { s: 1_540_000, o: 7_890_000 }),
];

describe('Tanpa lonjakan acara', () => {
  it('replaces an ACARA depot-day by the median of its four same weekdays: 9,43 - 1,54 + 0,51 = 8,40', () => {
    const r = withoutSpike(rows, [{ date: '2026-11-17', depotId: 's', kind: 'ACARA' }], '2026-11-17');
    expect(r?.total).toBe(8_400_000);
    expect(r?.replaced).toEqual([{ depotId: 's', actual: 1_540_000, baseline: 510_000 }]);
  });
  it('is not triggered by any other kind of note, or by a note of another day', () => {
    expect(withoutSpike(rows, [{ date: '2026-11-17', depotId: 's', kind: 'PROMO' }], '2026-11-17')).toBeNull();
    expect(withoutSpike(rows, [{ date: '2026-11-16', depotId: 's', kind: 'ACARA' }], '2026-11-17')).toBeNull();
  });
  it('covers every depot with a note that names none', () => {
    expect(withoutSpike(rows, [{ date: '2026-11-17', depotId: null, kind: 'ACARA' }], '2026-11-17')?.replaced).toHaveLength(2);
  });
  it('does not adjust when the usual cannot be made (fewer than 2 known weeks) or the day has no answer', () => {
    expect(withoutSpike(rows.slice(3), [{ date: '2026-11-17', depotId: 's', kind: 'ACARA' }], '2026-11-17')).toBeNull();
    expect(withoutSpike([{ date: '2026-11-17', ok: false }], [{ date: '2026-11-17', depotId: 's', kind: 'ACARA' }], '2026-11-17')).toBeNull();
  });
  it('skips a baseline week that is a gap', () => {
    const gap = rows.map((r) => (r.date === '2026-11-10' ? ({ date: r.date, ok: false } as DayRow) : r));
    expect(withoutSpike(gap, [{ date: '2026-11-17', depotId: 's', kind: 'ACARA' }], '2026-11-17')?.replaced[0]?.baseline).toBe(510_000);
  });
});

describe('monthChart', () => {
  it('runs from the 1st to today, today partial, a gap day null and never 0', () => {
    const { days, target } = monthChart([row('2026-11-01', { a: 10_000_000 }), { date: '2026-11-02', ok: false }, row('2026-11-03', { a: 9_000_000 })], '2026-11-03', 300_000_000);
    expect(target).toBe(10_000_000);
    expect(days.map((d) => d.value)).toEqual([10_000_000, null, 9_000_000]);
    expect(days.map((d) => d.gap)).toEqual([0, null, -1_000_000]);
    expect(days.map((d) => d.partial)).toEqual([false, false, true]);
  });
  it('has no target line and no gap without a target', () => {
    expect(monthChart([row('2026-11-01', { a: 1 })], '2026-11-01', null)).toMatchObject({ target: null, days: [{ gap: null }] });
  });
});

describe('depotTrend', () => {
  it('is the percent of each depot daily target over 14 days with gaps for unknown days', () => {
    const t = depotTrend([row('2026-11-17', { s: 1_000_000 })], '2026-11-17', [{ depotId: 's', name: 'S' }, { depotId: 'n', name: 'N' }], () => new Map([['s', 30_000_000], ['n', null]]));
    expect(t[0]?.points).toHaveLength(14);
    expect(t[0]?.last).toBe(100);
    expect(t[0]?.points.slice(0, 13).every((p) => p === null)).toBe(true);
    expect(t[1]?.last).toBeNull();
  });
});

describe('readWindow', () => {
  it('on the 1st reaches 28 days behind yesterday, so the fourth baseline week of yesterday is inside', () => {
    expect(readWindow('2026-12-01')).toEqual({ today: '2026-12-01', first: '2026-12-01', from: '2026-11-02' });
  });
  it('mid-month it reaches 28 days behind yesterday, late in the month it starts on the 1st', () => {
    expect(readWindow('2026-12-18').from).toBe('2026-11-19');
    expect(readWindow('2026-12-31').from).toBe('2026-12-01');
    expect(readWindow('2026-12-30').from).toBe('2026-12-01');
  });
});

describe('chartSummary', () => {
  const day = (date: string, value: number | null, partial = false) => ({ date, value, partial }) as never;
  const days = [day('2026-11-06', 8_100_000), day('2026-11-11', 12_400_000), day('2026-11-17', 3_000_000, true)];
  it('names the target, the running day with its open depots, and the lowest and highest complete day', () => {
    const t = chartSummary(days, 10_500_000, ['Depot A']);
    expect(t).toContain('Garis putus-putus hitam: target Rp10,5 jt per hari.');
    expect(t).toContain('Titik terakhir (17 Nov) belum lengkap: Depot A belum masuk.');
    expect(t).toContain('Terendah 6 Nov (Rp8,1 jt), tertinggi 11 Nov (Rp12,4 jt).');
  });
  it('leaves the unfinished part out when the last day is complete', () => {
    expect(chartSummary([days[0], days[1]] as never, null, null)).not.toContain('belum lengkap');
  });
});
