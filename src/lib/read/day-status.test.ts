import { describe, expect, it } from 'vitest';

import { dayStatusOf, lastOrderLine, unclosedLine, usualLine, zeroTransactions, type DepotDay } from './day-status';
import type { Answer } from './types';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const answer = (byDepot: unknown, status: Answer['status'] = 'ok'): Answer =>
  ({ metricId: 'D-01', period: { unit: 'day', from: '2026-11-18', to: '2026-11-18' }, scope: { depotIds: [], legalEntityIds: [] }, value: { byDepot }, status, unit: 'depot-hari', asOf: '2026-11-18T02:30:00.000Z' });
const row = (over: object = {}) => ({ depotId: A, code: 'D01', dailyClosed: false, firstOrderAt: '2026-11-18T00:10:00.000Z', lastOrderAt: '2026-11-18T02:12:00.000Z', usualFirstOrderTime: '07:10', ...over });
const day = (over: Partial<DepotDay> = {}): DepotDay => ({ depotId: A, dailyClosed: false, firstOrderAt: null, lastOrderAt: null, usualFirstOrderTime: '07:10', ...over });
// 18 Nov 2026, WIB clock -> instant
const wib = (hhmm: string) => Date.parse(`2026-11-18T${hhmm}:00+07:00`);

describe('dayStatusOf', () => {
  it('reads the depots of an ok answer', () => {
    const m = dayStatusOf(answer([row()]));
    expect(m?.get(A)).toEqual({ depotId: A, dailyClosed: false, firstOrderAt: Date.parse('2026-11-18T00:10:00.000Z'), lastOrderAt: Date.parse('2026-11-18T02:12:00.000Z'), usualFirstOrderTime: '07:10' });
  });
  it('keeps nulls as nulls and drops a malformed usual time', () => {
    const d = dayStatusOf(answer([row({ firstOrderAt: null, lastOrderAt: null, usualFirstOrderTime: '7:10' })]))?.get(A);
    expect(d).toMatchObject({ firstOrderAt: null, lastOrderAt: null, usualFirstOrderTime: null });
  });
  it('is null for an answer that is not ok or has no depots list, or a row without its fields', () => {
    expect(dayStatusOf(answer([row()], 'belum_ada'))).toBeNull();
    expect(dayStatusOf(answer(undefined))).toBeNull();
    expect(dayStatusOf(answer([{ depotId: A }]))).toBeNull();
    expect(dayStatusOf(null)).toBeNull();
  });
});

describe('zeroTransactions: no order today and 60 minutes past the usual first order', () => {
  it('waits the full hour (usual 07.10, so 08.10)', () => {
    expect(zeroTransactions(day(), wib('08:09'))).toBe(false);
    expect(zeroTransactions(day(), wib('08:10'))).toBe(true);
  });
  it('is silent once the depot has an order today', () => {
    expect(zeroTransactions(day({ firstOrderAt: wib('07:30') }), wib('12:00'))).toBe(false);
  });
  it('is silent without a usual time: nothing to compare with', () => {
    expect(zeroTransactions(day({ usualFirstOrderTime: null }), wib('12:00'))).toBe(false);
  });
});

describe('the lines', () => {
  it('writes the last order, the usual first order and an unclosed day', () => {
    expect(lastOrderLine(day({ lastOrderAt: wib('16:30') }))).toBe('Pesanan terakhir masuk 16.30 WIB');
    expect(usualLine(day())).toBe('Biasanya transaksi pertama sekitar 07.10 WIB');
    expect(unclosedLine(day(), '2026-11-17')).toBe('Belum tutup hari 17 Nov');
  });
  it('writes nothing for what is missing or done', () => {
    expect(lastOrderLine(day())).toBeNull();
    expect(usualLine(day({ usualFirstOrderTime: null }))).toBeNull();
    expect(unclosedLine(day({ dailyClosed: true }), '2026-11-17')).toBeNull();
  });
});
