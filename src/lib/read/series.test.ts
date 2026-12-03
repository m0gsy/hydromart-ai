import { describe, expect, it } from 'vitest';

import { depotValues, seriesDays } from './series';
import type { Answer } from './types';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const answer = (days: unknown, status: Answer['status'] = 'ok'): Answer =>
  ({ metricId: 'P-01', period: { unit: 'day', from: '2026-11-15', to: '2026-11-17' }, scope: { depotIds: [], legalEntityIds: [] }, value: { days }, status, unit: 'Rp', asOf: '2026-11-18T02:30:00.000Z' });

const DAYS = [
  { date: '2026-11-15', total: 5, byDepot: [{ depotId: A, code: 'D01', value: 5 }] },
  { date: '2026-11-16', status: 'belum_ada', reason: 'sumber tidak terbaca' },
  { date: '2026-11-17', total: 0, byDepot: [{ depotId: A, code: 'D01', value: 0 }] },
];

describe('seriesDays and depotValues', () => {
  it('keeps a day that is not ok as a gap, never 0, and a real 0 as 0', () => {
    const days = seriesDays(answer(DAYS));
    expect(depotValues(days ?? [], ['2026-11-15', '2026-11-16', '2026-11-17'], A)).toEqual([5, null, 0]);
  });
  it('is a gap for a day the answer does not list, or a depot without a row', () => {
    const days = seriesDays(answer(DAYS)) ?? [];
    expect(depotValues(days, ['2026-11-14'], A)).toEqual([null]);
    expect(depotValues(days, ['2026-11-15'], 'other')).toEqual([null]);
  });
  it('is null for an answer that is not ok or has no days', () => {
    expect(seriesDays(answer(DAYS, 'ditahan'))).toBeNull();
    expect(seriesDays({ ...answer(DAYS), value: { total: 1 } })).toBeNull();
    expect(seriesDays(answer([{ nodate: 1 }]))).toBeNull();
    expect(seriesDays(null)).toBeNull();
  });
});
