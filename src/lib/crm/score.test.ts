import { describe, expect, it } from 'vitest';
import { computeScore, DEFAULT_POINTS, labelFor, parsePoints, readPoints, type Points, type ScoreInput } from './score';

const best: ScoreInput = { capitalRange: 'OVER_1B', locationOwnership: 'OWNED', seriousness: 'HIGH', startPlan: 'WITHIN_1M', responsiveness: 'FAST' };
const worst: ScoreInput = { capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', seriousness: 'NOT_ASSESSED', startPlan: 'UNDECIDED', responsiveness: 'NOT_ASSESSED' };
const T = { hotMin: 70, warmMin: 40 };
const edited = (over: Partial<{ [K in keyof Points]: Partial<Points[K]> }>): Points => {
  const p = structuredClone(DEFAULT_POINTS);
  for (const [k, v] of Object.entries(over)) Object.assign(p[k as keyof Points], v);
  return p;
};

describe('the default table (each factor is 20 points at most)', () => {
  const only = (over: Partial<ScoreInput>) => computeScore({ ...worst, ...over }, T).value;
  it.each([
    ['modal', 'capitalRange', { UNKNOWN: 0, UNDER_100M: 5, R100_250M: 10, R250_500M: 15, R500M_1B: 20, OVER_1B: 20 }],
    ['lokasi', 'locationOwnership', { OWNED: 20, RENTED: 12, NONE: 4, UNKNOWN: 0 }],
    ['keseriusan', 'seriousness', { HIGH: 20, MEDIUM: 10, LOW: 4, NOT_ASSESSED: 0 }],
    ['waktu mulai', 'startPlan', { WITHIN_1M: 20, M1_3: 15, M3_6: 10, OVER_6M: 5, UNDECIDED: 0 }],
    ['respons', 'responsiveness', { FAST: 20, SLOW: 10, NONE: 0, NOT_ASSESSED: 0 }],
  ] as const)('%s', (_name, field, table) => {
    for (const [value, points] of Object.entries(table)) expect(only({ [field]: value } as Partial<ScoreInput>), value).toBe(points);
  });
});

describe('the score', () => {
  it('runs from 0 to 100', () => {
    expect(computeScore(worst, T).value).toBe(0);
    expect(computeScore(best, T).value).toBe(100);
  });
  it('is the sum of the five factors, each recorded with what it came from', () => {
    const s = computeScore({ capitalRange: 'R250_500M', locationOwnership: 'RENTED', seriousness: 'MEDIUM', startPlan: 'M3_6', responsiveness: 'SLOW' }, T);
    expect(s.value).toBe(15 + 12 + 10 + 10 + 10);
    expect(s.factors.map((f) => [f.key, f.input, f.points])).toEqual([
      ['modal', 'R250_500M', 15],
      ['lokasi', 'RENTED', 12],
      ['keseriusan', 'MEDIUM', 10],
      ['waktu', 'M3_6', 10],
      ['respons', 'SLOW', 10],
    ]);
  });
  it('uses an edited table, and an edit can move the label', () => {
    const input: ScoreInput = { ...worst, capitalRange: 'R100_250M', locationOwnership: 'OWNED', startPlan: 'WITHIN_1M' }; // 10 + 20 + 20 = 50
    expect(computeScore(input, T)).toMatchObject({ value: 50, label: 'WARM' });
    const richer = edited({ modal: { R100_250M: 20 }, lokasi: { OWNED: 20 }, keseriusan: { NOT_ASSESSED: 10 }, respons: { NOT_ASSESSED: 0 } });
    expect(computeScore(input, T, richer)).toMatchObject({ value: 70, label: 'HOT' });
    const stricter = edited({ lokasi: { OWNED: 0 }, waktu: { WITHIN_1M: 0 } });
    expect(computeScore(input, T, stricter)).toMatchObject({ value: 10, label: 'COLD' });
  });
});

describe('the label at the edges of the thresholds (defaults 70 and 40)', () => {
  it.each([
    [100, 'HOT'],
    [70, 'HOT'],
    [69, 'WARM'],
    [40, 'WARM'],
    [39, 'COLD'],
    [0, 'COLD'],
  ] as const)('%i is %s', (value, label) => expect(labelFor(value, T)).toBe(label));

  it('follows the thresholds of the entity', () => {
    expect(labelFor(50, { hotMin: 50, warmMin: 10 })).toBe('HOT');
    expect(labelFor(49, { hotMin: 50, warmMin: 10 })).toBe('WARM');
    expect(labelFor(9, { hotMin: 50, warmMin: 10 })).toBe('COLD');
  });
});

describe('saving a table', () => {
  it('accepts the default table and an edited one', () => {
    expect(parsePoints(structuredClone(DEFAULT_POINTS))).toEqual(DEFAULT_POINTS);
    expect(parsePoints(edited({ modal: { OVER_1B: 0, UNKNOWN: 20 } }))).not.toBeNull();
  });
  it.each<[string, (p: Record<string, Record<string, unknown>>) => unknown]>([
    ['a point above 20', (p) => (p.modal!.OVER_1B = 21) && p],
    ['a negative point', (p) => (p.lokasi!.OWNED = -1) && p],
    ['a fraction', (p) => (p.waktu!.M1_3 = 7.5) && p],
    ['a string', (p) => (p.respons!.FAST = '20') && p],
    ['not a number', (p) => (p.respons!.FAST = Number.NaN) && p],
    ['a missing option', (p) => delete p.modal!.UNDER_100M && p],
    ['an unknown option', (p) => (p.modal!.HUGE = 5) && p],
    ['a missing factor', (p) => delete p.keseriusan && p],
    ['an unknown factor', (p) => (p.bonus = { X: 1 }) && p],
    ['a factor that is not a table', (p) => (p.lokasi = 5 as never) && p],
  ])('refuses %s', (_name, change) => {
    expect(parsePoints(change(structuredClone(DEFAULT_POINTS) as never))).toBeNull();
  });
  it.each([null, undefined, 5, 'x', [], {}])('refuses %j as a table', (value) => expect(parsePoints(value)).toBeNull());
});

describe('reading a stored table', () => {
  it('is the defaults for nothing, and fills a missing or invalid option from them', () => {
    expect(readPoints(null)).toEqual(DEFAULT_POINTS);
    expect(readPoints('junk')).toEqual(DEFAULT_POINTS);
    const read = readPoints({ modal: { OVER_1B: 3, UNKNOWN: 99, R100_250M: 'x' }, lokasi: 7, bonus: { X: 1 } });
    expect(read.modal.OVER_1B).toBe(3);
    expect(read.modal.UNKNOWN).toBe(DEFAULT_POINTS.modal.UNKNOWN);
    expect(read.modal.R100_250M).toBe(DEFAULT_POINTS.modal.R100_250M);
    expect(read.lokasi).toEqual(DEFAULT_POINTS.lokasi);
    expect(Object.keys(read)).toEqual(['modal', 'lokasi', 'keseriusan', 'waktu', 'respons', 'sumber']);
  });
  it('does not share the defaults', () => {
    readPoints(null).modal.UNKNOWN = 20;
    expect(DEFAULT_POINTS.modal.UNKNOWN).toBe(0);
  });
});

describe('the source factor (AI-17b)', () => {
  const mid: ScoreInput = { ...worst, capitalRange: 'R250_500M' }; // 15
  const withBand = (band: Partial<Points['sumber']>): Points => edited({ sumber: band });
  it('is 0 points by default: no factor is recorded and no score moves', () => {
    for (const sourceBand of ['DIRECT', 'AD', 'VIDEO', 'REFERRAL'] as const) {
      expect(computeScore({ ...mid, sourceBand }, T)).toEqual(computeScore(mid, T));
    }
    expect(computeScore(mid, T).factors.map((f) => f.key)).not.toContain('sumber');
  });
  it('adds its points for the band, and only when above 0', () => {
    const points = withBand({ AD: 8, REFERRAL: 10 });
    expect(computeScore({ ...mid, sourceBand: 'AD' }, T, points)).toMatchObject({ value: 23 });
    expect(computeScore({ ...mid, sourceBand: 'AD' }, T, points).factors.at(-1)).toEqual({ key: 'sumber', input: 'AD', points: 8 });
    expect(computeScore({ ...mid, sourceBand: 'VIDEO' }, T, points).value).toBe(15);
    expect(computeScore(mid, T, points).value).toBe(15); // no attribution = DIRECT
    expect(computeScore(mid, T, withBand({ DIRECT: 5 })).value).toBe(20);
  });
  it('is clamped to 100', () => {
    expect(computeScore({ ...best, sourceBand: 'REFERRAL' }, T, withBand({ REFERRAL: 10 })).value).toBe(100);
  });
  it('is limited to 10 points when saved', () => {
    expect(parsePoints(withBand({ AD: 10 }))).not.toBeNull();
    expect(parsePoints(withBand({ AD: 11 }))).toBeNull();
  });
  it('reads a table stored with five factors, as the defaults for the source, but refuses to save one', () => {
    const five: Partial<Points> = structuredClone(DEFAULT_POINTS);
    delete five.sumber;
    expect(readPoints(five)).toEqual(DEFAULT_POINTS);
    expect(parsePoints(five)).toBeNull(); // saving needs the source table
    expect(readPoints({ ...five, sumber: { AD: 4, VIDEO: 11 } }).sumber).toEqual({ DIRECT: 0, AD: 4, VIDEO: 0, REFERRAL: 0 });
  });
});
