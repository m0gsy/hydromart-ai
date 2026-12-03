import { describe, expect, it } from 'vitest';

import { cashHistory, cashMonth, depotLine, holdStopsOnline, omzetTrend, onlineOf, ownershipLabel, profitOf } from './depot-model';

describe('the header line', () => {
  it('maps every depot type, and none for an unknown one', () => {
    expect(ownershipLabel('WARALABA')).toBe('Waralaba');
    expect(ownershipLabel('HKP')).toBe('Milik HKP');
    expect(ownershipLabel('LAINNYA')).toBeNull();
    expect(ownershipLabel(null)).toBeNull();
  });
  it('writes the PDF line, and says so when no head is recorded', () => {
    expect(depotLine('D09', 'WARALABA', 'Budi Santoso')).toBe('D09. Waralaba. Kepala depot: Budi Santoso.');
    expect(depotLine('D09', 'WARALABA', null)).toBe('D09. Waralaba. Kepala depot belum tercatat.');
    expect(depotLine(null, 'X', undefined)).toBe('Kepala depot belum tercatat.');
  });
});

describe('omzetTrend: percent of the day target, gaps stay gaps', () => {
  const dates = ['2026-11-15', '2026-11-16', '2026-11-17'];
  // 30 jt in November (30 days) = 1 jt a day
  const monthly = () => 30_000_000;
  it('divides by the month target over its days', () => {
    expect(omzetTrend(dates, [1_000_000, 490_000, 440_000], monthly)).toEqual({ points: [100, 49, 44], gaps: 0, target: 1_000_000 });
  });
  it('a day not read is null (and counted), a real 0 is 0%', () => {
    const t = omzetTrend(dates, [0, null, 'x'], monthly);
    expect(t.points).toEqual([0, null, null]);
    expect(t.gaps).toBe(2);
  });
  it('a depot with no target has no percent, and no target to say', () => {
    expect(omzetTrend(dates, [1, 2, 3], () => null)).toEqual({ points: [null, null, null], gaps: 0, target: null });
  });
  it("uses each day's own month: 31 days in October, 30 in November", () => {
    const t = omzetTrend(['2026-10-31', '2026-11-01'], [1_000_000, 1_000_000], (d) => (d.startsWith('2026-10') ? 31_000_000 : 30_000_000));
    expect(t.points).toEqual([100, 100]);
  });
});

describe('the 30-day cash difference', () => {
  const cod = (short: number) => ({ expectedIdr: 100, shortfallIdr: short });
  const till = (short: number) => ({ cashIdr: 50, shiftVariance: { shortfallIdr: short } });
  it('sums the shortfall, counts the days that came up short, and counts unread days apart', () => {
    const days = cashHistory([cod(0), cod(10_000), null, cod(0)], [till(0), till(5_000), till(0), till(0)]);
    expect(cashMonth(days)).toEqual({ shortfall: 15_000, events: 1, gaps: 1 });
  });
  it('is Rp0 and 0 kejadian when every day is whole', () => {
    expect(cashMonth(cashHistory([cod(0)], [till(0)]))).toEqual({ shortfall: 0, events: 0, gaps: 0 });
  });
});

describe('P-08 and L-07 rows', () => {
  const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  it('reads the app and the counter of one depot', () => {
    const value = { total: {}, byDepot: [{ depotId: A, value: { app: { orders: 5, revenueIdr: 150_000 }, counter: { orders: 12, revenueIdr: 290_000 } } }] };
    expect(onlineOf(value, A)).toEqual({ app: { orders: 5, revenue: 150_000 }, counter: { orders: 12, revenue: 290_000 } });
    expect(onlineOf(value, 'other')).toBeNull();
    expect(onlineOf({ byDepot: [{ depotId: A, value: { app: { orders: 5 } } }] }, A)).toBeNull();
  });
  it('reads a profit, or the reason inside a row, never a number for a missing one', () => {
    const value = { byDepot: [{ depotId: A, value: 1_200_000 }, { depotId: 'b', value: { status: 'belum_ada', reason: 'gaji belum selesai' } }, { depotId: 'c', value: null }] };
    expect(profitOf(value, A)).toEqual({ kind: 'value', idr: 1_200_000 });
    expect(profitOf(value, 'b')).toEqual({ kind: 'none', reason: 'gaji belum selesai' });
    expect(profitOf(value, 'c')).toBeNull();
    expect(profitOf(value, 'zzz')).toBeNull();
  });
});

describe('holdStopsOnline', () => {
  const none = { app: { orders: 0, revenue: 0 }, counter: { orders: 3, revenue: 1 } };
  const some = { app: { orders: 2, revenue: 1 }, counter: { orders: 3, revenue: 1 } };
  const held = (iso: string) => ({ startedAt: Date.parse(iso) });
  it('needs a hold that began on or before yesterday AND no app order yesterday', () => {
    expect(holdStopsOnline(held('2026-11-16T07:20:00Z'), none, '2026-11-17')).toBe(true);
    expect(holdStopsOnline(held('2026-11-17T17:30:00Z'), none, '2026-11-17')).toBe(false); // 00.30 WIB on 18 Nov: began today
    expect(holdStopsOnline(held('2026-11-18T01:00:00Z'), none, '2026-11-17')).toBe(false); // began today (18 Nov 08.00 WIB)
    expect(holdStopsOnline(held('2026-11-16T07:20:00Z'), some, '2026-11-17')).toBe(false); // a quiet app day is not the hold's doing
    expect(holdStopsOnline(null, none, '2026-11-17')).toBe(false);
    expect(holdStopsOnline(held('2026-11-16T07:20:00Z'), null, '2026-11-17')).toBe(false);
  });
});
