import { describe, expect, it } from 'vitest';

import { flagsOf, planKinds, reasonOfStop } from './reminder-rules';

// Due Wednesday 16 Dec 2026: D-3 Sunday 13 Dec, D Wed 16, D+3 Sat 19, D+7 Wed 23.
const DUE = '2026-12-16';
const kinds = (today: string, issue = '') => planKinds(DUE, today, issue).map((p) => `${p.kind}${p.missed ? '!' : ''}`);

describe('planKinds', () => {
  it('owes nothing before D-3 and nothing on a Sunday', () => {
    expect(kinds('2026-12-12')).toEqual([]);
    expect(kinds('2026-12-13')).toEqual([]); // D-3 itself is a Sunday: no run
    expect(kinds('2026-12-20')).toEqual([]); // a Sunday after D+3
  });
  it('runs a kind on its day and for two days after (catch-up), then it is missed', () => {
    expect(kinds('2026-12-14')).toEqual(['BEFORE3']); // Monday: D-3 fell on a Sunday
    expect(kinds('2026-12-15')).toEqual(['BEFORE3']);
    expect(kinds('2026-12-16')).toEqual(['BEFORE3!', 'DUE']);
    expect(kinds('2026-12-18')).toEqual(['BEFORE3!', 'DUE']);
    expect(kinds('2026-12-19')).toEqual(['BEFORE3!', 'DUE!', 'LATE3']);
    expect(kinds('2026-12-23')).toEqual(['BEFORE3!', 'DUE!', 'LATE3!', 'LATE7']);
  });
  it('never has two live kinds at once (no burst), and four at most', () => {
    for (let d = 0; d < 40; d++) {
      const day = new Date(Date.UTC(2026, 11, 1 + d)).toISOString().slice(0, 10);
      const plan = planKinds(DUE, day);
      expect(plan.filter((p) => !p.missed).length).toBeLessThanOrEqual(1);
      expect(plan.length).toBeLessThanOrEqual(4);
    }
  });
  it('only ever misses a kind dated before the invoice was issued, so a late-issued invoice still reaches LATE7', () => {
    expect(kinds('2026-12-16', '2026-12-15')).toEqual(['BEFORE3!', 'DUE']);
    expect(kinds('2026-12-16', '2026-12-16')).toEqual(['BEFORE3!', 'DUE']);
    expect(kinds('2026-12-17', '2026-12-17')).toEqual(['BEFORE3!', 'DUE!']);
    expect(kinds('2026-12-24', '2026-12-24')).toEqual(['BEFORE3!', 'DUE!', 'LATE3!', 'LATE7!']);
  });
});

describe('reasonOfStop', () => {
  it('maps the gate to a code', () => {
    expect(reasonOfStop('STOP')).toBe('STOPPED');
    expect(reasonOfStop('CLOSED')).toBe('STOPPED');
    expect(reasonOfStop('NO_CONSENT')).toBe('NO_CONSENT');
    expect(reasonOfStop('CONSENT_WITHDRAWN')).toBe('NO_CONSENT');
    expect(reasonOfStop('NOT_ACTIVE')).toBe('GATE');
  });
});

describe('flagsOf', () => {
  it('flags "Hubungi manual" for a missing contact and "Perlu ditindak manual" after the last kind, only while ISSUED', () => {
    expect(flagsOf('ISSUED', [{ kind: 'BEFORE3', reason: 'NO_CONTACT' }])).toEqual(['CONTACT']);
    expect(flagsOf('ISSUED', [{ kind: 'BEFORE3', reason: 'NO_CONSENT' }, { kind: 'LATE7', reason: 'NO_CONSENT' }])).toEqual(['CONTACT', 'MANUAL']);
    expect(flagsOf('ISSUED', [{ kind: 'LATE7', reason: null }])).toEqual(['MANUAL']);
    expect(flagsOf('ISSUED', [{ kind: 'DUE', reason: 'MISSED' }])).toEqual([]);
    expect(flagsOf('ISSUED', [{ kind: 'DUE', reason: 'GATE', status: 'FAILED' }])).toEqual(['MANUAL']);
    expect(flagsOf('PAID', [{ kind: 'LATE7', reason: 'PAID' }])).toEqual([]);
  });
});
