import { describe, expect, it } from 'vitest';

import { attendanceRule, followUpRules, holdRules, permitRules, stockRules, visitRules, waterRules, type Row } from './rules';

const D1 = '00000000-0000-4000-8000-0000000000d1';
const D2 = '00000000-0000-4000-8000-0000000000d2';
const TODAY = '2026-12-29';
const WEEK = '2026-12-28';
const row = (depotId: string, r: object): Row => ({ depotId, ...r });

describe('stockRules (S-01)', () => {
  it('says out of stock before low, once per depot and week, and nothing for a stocked depot', () => {
    expect(stockRules([row(D1, { lines: 4, lowLines: 2, outLines: 1 }), row(D2, { lines: 4, lowLines: 1, outLines: 0 })], WEEK)).toEqual([
      { rule: 'STOCK_OUT', depotId: D1, period: WEEK, severity: 'HIGH' },
      { rule: 'STOCK_LOW', depotId: D2, period: WEEK, severity: 'MEDIUM' },
    ]);
    expect(stockRules([row(D1, { lines: 4, lowLines: 0, outLines: 0 })], WEEK)).toEqual([]);
  });
  it('throws on a figure it cannot read: that is not a quiet day', () => {
    expect(() => stockRules([row(D1, { lowLines: 0, outLines: null })], WEEK)).toThrow();
  });
});

describe('waterRules (Q-01)', () => {
  const test = (result: string | null, dueOn: string | null, takenOn = '2026-12-10') => ({ kind: 'ECOLI', latest: result && { takenOn, resultOn: takenOn, result, labName: null }, dueOn });
  it('flags a failed latest test by its day and an overdue one by the month', () => {
    expect(waterRules([row(D1, { tests: [test('FAIL', '2027-03-01'), test('PASS', '2026-12-28')] })], TODAY)).toEqual([
      { rule: 'WATER_TEST_FAILED', depotId: D1, period: '2026-12-10', severity: 'HIGH' },
      { rule: 'WATER_TEST_OVERDUE', depotId: D1, period: '2026-12', severity: 'MEDIUM' },
    ]);
  });
  it('a test due today is not overdue', () => {
    expect(waterRules([row(D1, { tests: [test('PASS', TODAY), test('PASS', null)] })], TODAY)).toEqual([]);
  });
  it('says once how many depots have no test at all, instead of one overdue row each', () => {
    expect(waterRules([row(D1, { tests: [test(null, '2026-10-01')] }), row(D2, { tests: [] })], TODAY)).toEqual([{ rule: 'WATER_NEVER_TESTED', depotId: null, period: '2026-12', severity: 'MEDIUM', depots: 2 }]);
  });
});

describe('holdRules (Q-02)', () => {
  it('flags a hold from its seventh day, by the WIB day it began', () => {
    const held = (startedAt: string) => holdRules([row(D1, { hold: { active: true, startedAt, reasonCode: 'LAB_FAIL', note: null } })], TODAY);
    // 21 Dec 23:30 UTC is 22 Dec in WIB: seven days on 29 Dec.
    expect(held('2026-12-21T23:30:00.000Z')).toEqual([{ rule: 'HOLD_LONG', depotId: D1, period: '2026-12-22', severity: 'HIGH' }]);
    expect(held('2026-12-22T23:30:00.000Z')).toEqual([]);
    expect(holdRules([row(D1, { hold: { active: false } })], TODAY)).toEqual([]);
    expect(() => held('kemarin')).toThrow();
  });
});

describe('permitRules (Q-03)', () => {
  it('flags an ended permit, one that ends within 30 days, and counts the depots without any', () => {
    const permit = (validUntil: string) => ({ kind: null, validUntil });
    expect(permitRules([row(D1, { permits: [permit('2026-12-28'), permit(TODAY), permit('2027-01-28'), permit('2027-01-29')] }), row(D2, { permits: [] })], TODAY)).toEqual([
      { rule: 'PERMIT_EXPIRED', depotId: D1, period: '2026-12-28', severity: 'HIGH' },
      { rule: 'PERMIT_EXPIRING', depotId: D1, period: TODAY, severity: 'MEDIUM' },
      { rule: 'PERMIT_EXPIRING', depotId: D1, period: '2027-01-28', severity: 'MEDIUM' },
      { rule: 'PERMITS_MISSING', depotId: null, period: '2026-12', severity: 'MEDIUM', depots: 1 },
    ]);
  });
});

describe('visitRules, followUpRules (V-02, V-03) and attendanceRule (H-02)', () => {
  it('flags a depot last visited more than 30 days ago and counts the ones never visited', () => {
    expect(visitRules([row(D1, { days: 31 }), row(D2, { days: 30 })], '2026-12')).toEqual([{ rule: 'VISIT_OVERDUE', depotId: D1, period: '2026-12', severity: 'MEDIUM' }]);
    expect(visitRules([row(D1, { days: null }), row(D2, { days: 0 })], '2026-12')).toEqual([{ rule: 'VISITS_NEVER', depotId: null, period: '2026-12', severity: 'MEDIUM', depots: 1 }]);
  });
  it('flags follow-ups past their deadline', () => {
    expect(followUpRules([row(D1, { open: 3, overdue: 1 }), row(D2, { open: 3, overdue: 0 })], WEEK)).toEqual([{ rule: 'FOLLOW_UP_OVERDUE', depotId: D1, period: WEEK, severity: 'MEDIUM' }]);
  });
  it('flags a rate under 90, and says nothing about one that is held back', () => {
    const at = (rate: object) => attendanceRule({ rate }, '2026-11');
    expect(at({ status: 'ok', value: 89.9, unit: 'persen' })).toEqual([{ rule: 'ATTENDANCE_LOW', depotId: null, period: '2026-11', severity: 'MEDIUM' }]);
    expect(at({ status: 'ok', value: 90, unit: 'persen' })).toEqual([]);
    expect(at({ status: 'ditahan', reason: 'x' })).toEqual([]);
    expect(() => attendanceRule({}, '2026-11')).toThrow();
  });
});
