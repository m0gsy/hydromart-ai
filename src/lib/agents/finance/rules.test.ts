import { describe, expect, it } from 'vitest';
import type { Answer } from '@/lib/read/types';
import { DEFAULT_SETTINGS, paymentAgeRule, shortfallRules, spendPaceRule, type DayShortfall } from './rules';
import { u02Bucket8, u04Shortfall, u05Shortfall } from './scan';

const days = (shortfalls: number[], from = 1): DayShortfall[] =>
  shortfalls.map((shortfallIdr, i) => ({ day: `2026-11-${String(from + i).padStart(2, '0')}`, shortfallIdr }));
const S = DEFAULT_SETTINGS;

describe('selisih berulang: 3 of the last 14 closed days', () => {
  it('flags three short days in the window and names the days that made the case', () => {
    const out = shortfallRules(days([0, 1000, 0, 2000, 0, 0, 3000, 0, 0, 0, 0, 0, 0, 0]), S, null);
    expect(out).toEqual([
      { rule: 'REPEATED_SHORTFALL', depotId: null, agentId: null, period: '2026-11-02..2026-11-07', severity: 'MEDIUM', detail: { days: 3, totalIdr: 6000, windowDays: 14 } },
    ]);
  });
  it('does not flag two short days', () => {
    expect(shortfallRules(days([0, 1000, 0, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), S, null)).toEqual([]);
  });
  it('looks only at the last 14 days given: older short days do not count', () => {
    const old = days([5000, 5000, 5000], 1);
    const recent = days(new Array(14).fill(0), 4);
    expect(shortfallRules([...old, ...recent], S, null)).toEqual([]);
  });
  it('flags one day above Rp50.000 on its own, and not a day exactly at it', () => {
    const out = shortfallRules(days([0, 50_001, 50_000]), S, 'depot-1'.padEnd(36, '0'));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ rule: 'LARGE_SHORTFALL', period: '2026-11-02', severity: 'HIGH', detail: { shortfallIdr: 50_001, limitIdr: 50_000 } });
  });
  it('follows the settings', () => {
    const s = { ...S, repeatDays: 2, singleShortfallIdr: 500 };
    expect(shortfallRules(days([0, 100, 100]), s, null).map((c) => c.rule)).toEqual(['REPEATED_SHORTFALL']);
    expect(shortfallRules(days([600]), s, null).map((c) => c.rule)).toEqual(['LARGE_SHORTFALL']);
  });
  it('gives the same flag again tomorrow while the evidence is the same', () => {
    const a = shortfallRules(days([1, 1, 1, 0, 0]), S, null)[0]!;
    const b = shortfallRules(days([1, 1, 1, 0, 0, 0]), S, null)[0]!;
    expect(b.period).toBe(a.period);
  });
});

describe('pembayaran menunggu 8 hari atau lebih', () => {
  it('flags above the limit and not at it', () => {
    expect(paymentAgeRule({ month: '2026-11', totalIdr: 1_000_001, count: 4 }, S, null)).toHaveLength(1);
    expect(paymentAgeRule({ month: '2026-11', totalIdr: 1_000_000, count: 4 }, S, null)).toEqual([]);
  });
});

describe('biaya agen lebih cepat dari jatah', () => {
  const x = { agentId: 'keuangan', month: '2026-11', capIdr: 300_000, dayOfMonth: 10, daysInMonth: 30 };
  it('flags an agent past 125% of its pace, once it used a tenth of its cap', () => {
    expect(spendPaceRule({ ...x, spentIdr: 200_000 }, S)).toMatchObject([{ rule: 'AGENT_SPEND_PACE', agentId: 'keuangan', severity: 'MEDIUM' }]);
  });
  it('is high when the cap is used up', () => {
    expect(spendPaceRule({ ...x, spentIdr: 300_000 }, S)[0]?.severity).toBe('HIGH');
  });
  it('leaves an agent on its pace, or one that has hardly spent, alone', () => {
    expect(spendPaceRule({ ...x, spentIdr: 100_000 }, S)).toEqual([]);
    expect(spendPaceRule({ ...x, dayOfMonth: 1, spentIdr: 29_000 }, S)).toEqual([]);
  });
});

describe('reading the read API answers', () => {
  const answer = (value: unknown, status: Answer['status'] = 'ok'): Answer => ({ metricId: 'U-04', period: { unit: 'day', from: '2026-11-01', to: '2026-11-01' }, scope: { depotIds: [], legalEntityIds: [] }, value, status, unit: 'Rp', asOf: '2026-11-02T00:00:00Z' });
  it('takes U-04 and U-05 shortfalls, and never reads an unreadable one as 0', () => {
    expect(u04Shortfall(answer({ shortfallIdr: 1200 }))).toBe(1200);
    expect(u04Shortfall(answer({ shortfallIdr: 1200 }, 'belum_ada'))).toBeNull();
    expect(u05Shortfall(answer({ shiftVariance: { shifts: 2, shortfallIdr: 300, surplusIdr: 0 } }))).toBe(300);
    expect(u05Shortfall(answer({ shiftVariance: { status: 'belum_ada', reason: 'x' } }))).toBeNull();
  });
  it('takes the 8+ bucket of U-02 in either shape', () => {
    expect(u02Bucket8(answer({ byAge: { '8+': { totalIdr: 900, count: 3 } } }))).toEqual({ totalIdr: 900, count: 3 });
    expect(u02Bucket8(answer({ byAge: { '8+': 700 } }))).toEqual({ totalIdr: 700, count: 0 });
    expect(u02Bucket8(answer({ byAge: {} }))).toBeNull();
  });
});
