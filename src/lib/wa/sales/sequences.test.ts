import { describe, expect, it } from 'vitest';
import { SALES_COPY } from './copy';
import { due, maxSteps, messageFor, nextDue, runLabel, SEQUENCES, sequencesOn } from './sequences';
import { WA3_TEMPLATES } from './templates';

const DAY = 86_400_000;
const at = new Date('2026-12-02T01:00:00Z'); // 08:00 WIB

describe('due(): when the next message of each sequence is owed', () => {
  it('NUDGE: 2 hours after the unfinished step, one message', () => {
    const run = { sequence: 'NUDGE' as const, step: 0, anchorAt: at };
    expect(nextDue(run)).toEqual(new Date(at.getTime() + 2 * 3_600_000));
    expect(due(run, new Date(at.getTime() + 2 * 3_600_000 - 1))).toBe(false);
    expect(due(run, new Date(at.getTime() + 2 * 3_600_000))).toBe(true);
    expect(nextDue({ ...run, step: 1 })).toBeNull();
  });
  it('FOLLOWUP: day 1, 3 and 7 after the last inbound, then nothing', () => {
    const d = (step: number) => nextDue({ sequence: 'FOLLOWUP', step, anchorAt: at });
    expect([d(0), d(1), d(2)]).toEqual([1, 3, 7].map((n) => new Date(at.getTime() + n * DAY)));
    expect(d(3)).toBeNull();
    expect(maxSteps('FOLLOWUP')).toBe(3);
  });
  it('PROPOSAL: day 2 and 5 after the prospectus', () => {
    const d = (step: number) => nextDue({ sequence: 'PROPOSAL', step, anchorAt: at });
    expect([d(0), d(1)]).toEqual([2, 5].map((n) => new Date(at.getTime() + n * DAY)));
    expect(d(2)).toBeNull();
  });
  it('REENGAGE: day 30 and 75 after the last inbound, at most 2 for the prospect', () => {
    const d = (step: number) => nextDue({ sequence: 'REENGAGE', step, anchorAt: at });
    expect([d(0), d(1)]).toEqual([30, 75].map((n) => new Date(at.getTime() + n * DAY)));
    expect(d(2)).toBeNull();
    expect(maxSteps('REENGAGE')).toBe(2);
  });
  it('is never due once every message is sent', () => {
    for (const sequence of Object.keys(SEQUENCES) as (keyof typeof SEQUENCES)[]) expect(due({ sequence, step: maxSteps(sequence), anchorAt: at }, new Date(at.getTime() + 999 * DAY))).toBe(false);
  });
});

describe('what each sequence says', () => {
  it('a text inside the window, the template outside it (NUDGE has no template: it simply ends)', () => {
    expect(messageFor('NUDGE', true)).toEqual({ kind: 'TEXT', text: SALES_COPY.nudge });
    expect(messageFor('NUDGE', false)).toBeNull();
    expect(messageFor('FOLLOWUP', true)).toEqual({ kind: 'TEXT', text: SALES_COPY.followUp });
    expect(messageFor('FOLLOWUP', false)).toEqual({ kind: 'TEMPLATE', template: 'sales_ringan' });
    expect(messageFor('PROPOSAL', false)).toEqual({ kind: 'TEMPLATE', template: 'sales_proposal' });
    expect(messageFor('REENGAGE', false)).toEqual({ kind: 'TEMPLATE', template: 'sales_reengage' });
  });
  it('every template it names exists on the SALES line and is MARKETING; no body states a figure or a promise', () => {
    for (const name of ['sales_ringan', 'sales_proposal', 'sales_reengage'] as const) expect(WA3_TEMPLATES[name].category).toBe('MARKETING');
    for (const text of [SALES_COPY.nudge, SALES_COPY.followUp, SALES_COPY.proposal]) {
      expect(text).not.toMatch(/\d/);
      expect(text).toContain('STOP');
      expect(text).not.toMatch(/pasti untung|gratis|diskon|invest/i);
      expect(text.length).toBeLessThanOrEqual(1024);
    }
  });
});

describe('the label Sales reads', () => {
  it('"Follow-up 2 dari 3, berikutnya Rabu 08.10 WIB"', () => {
    expect(runLabel({ sequence: 'FOLLOWUP', step: 1, anchorAt: at, nextDueAt: new Date('2026-12-02T01:10:00Z') })).toBe('Follow-up 2 dari 3, berikutnya Rabu 08.10 WIB');
  });
});

describe('sequencesOn', () => {
  const cfg = { ready: true, line: 'SALES' } as never;
  it('needs the ready SALES line and SALES_SEQUENCES_ENABLED', () => {
    expect(sequencesOn(cfg, {})).toBe(false);
    expect(sequencesOn(cfg, { SALES_SEQUENCES_ENABLED: '' })).toBe(false);
    expect(sequencesOn(cfg, { SALES_SEQUENCES_ENABLED: 'true' })).toBe(true);
    expect(sequencesOn({ ready: false, enabled: false, missing: [] }, { SALES_SEQUENCES_ENABLED: 'true' })).toBe(false);
    expect(sequencesOn({ ready: true } as never, { SALES_SEQUENCES_ENABLED: 'true' })).toBe(false); // number 2's config
  });
});
