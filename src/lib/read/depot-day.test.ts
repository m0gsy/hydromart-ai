import { describe, expect, it } from 'vitest';

import { completeness, depotDaysOf, lastOrderOf, zeroOrderDepots, type DepotDay } from './depot-day';
import type { Answer } from './types';

const d = (over: Partial<DepotDay>): DepotDay => ({ depotId: 'a', code: null, dailyClosed: true, firstOrderAt: null, lastOrderAt: null, usualFirstOrderTime: '07:10', ...over });
const wib = (hhmm: string) => Date.parse(`2026-11-18T${hhmm}:00+07:00`);

describe('zeroOrderDepots', () => {
  it('lists a depot only from 60 minutes after its usual first order, with 0 orders today', () => {
    expect(zeroOrderDepots([d({})], wib('08:09'))).toEqual([]);
    expect(zeroOrderDepots([d({})], wib('08:10'))).toHaveLength(1);
    expect(zeroOrderDepots([d({ firstOrderAt: wib('07:20') })], wib('09:30'))).toEqual([]);
  });
  it('lists no depot without a usual time', () => {
    expect(zeroOrderDepots([d({ usualFirstOrderTime: null })], wib('15:00'))).toEqual([]);
  });
});

it('counts the complete depots and names the open ones', () => {
  expect(completeness([d({ depotId: 'a' }), d({ depotId: 'b', dailyClosed: false })])).toEqual({ done: 1, of: 2, open: ['b'] });
});

it('reads a D-01 answer and refuses a bad shape', () => {
  const ok = { status: 'ok', value: { byDepot: [{ depotId: 'a', code: 'D1', dailyClosed: false, firstOrderAt: '2026-11-18T00:05:00.000Z', lastOrderAt: '2026-11-18T02:28:00.000Z', usualFirstOrderTime: '07:10' }] } } as Answer;
  const days = depotDaysOf(ok);
  expect(days?.[0]).toMatchObject({ depotId: 'a', dailyClosed: false, usualFirstOrderTime: '07:10' });
  expect(lastOrderOf(days ?? [])).toBe(Date.parse('2026-11-18T02:28:00.000Z'));
  expect(depotDaysOf({ status: 'ok', value: { byDepot: [{ depotId: 'a' }] } } as Answer)).toBeNull();
  expect(depotDaysOf({ status: 'ditahan', value: null } as Answer)).toBeNull();
});
