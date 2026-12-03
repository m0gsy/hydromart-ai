import { describe, expect, it } from 'vitest';

import { canApprove } from '@/components/approval';

import { checksFor, dueAt, ESCALATE_TO, isOverdue, mayDecide } from './rules';

const access = (role: string, manage: boolean) => ({ read: true, manage, stop: false, role });

describe('dueAt', () => {
  it('is 3 days after a playbook was proposed and 2 after a flag was raised', () => {
    expect(dueAt('PLAYBOOK', new Date('2026-11-27T03:00:00Z')).toISOString()).toBe('2026-11-30T03:00:00.000Z');
    expect(dueAt('FLAG', new Date('2026-11-27T03:00:00Z')).toISOString()).toBe('2026-11-29T03:00:00.000Z');
  });

  it('is Monday 12:00 WIB (05:00 UTC) for a weekly target, the same instant on a month edge', () => {
    expect(dueAt('TARGET', '2026-11-23').toISOString()).toBe('2026-11-23T05:00:00.000Z');
    expect(dueAt('TARGET', '2026-12-28').toISOString()).toBe('2026-12-28T05:00:00.000Z');
  });

  it('is overdue only after the due instant, not at it', () => {
    const due = dueAt('TARGET', '2026-11-23');
    expect(isOverdue(due, new Date('2026-11-23T05:00:00.000Z'))).toBe(false);
    expect(isOverdue(due, new Date('2026-11-23T05:00:00.001Z'))).toBe(true);
    // 11.59 WIB Monday is still on time, 12.01 is not.
    expect(isOverdue(due, new Date('2026-11-23T04:59:00Z'))).toBe(false);
    expect(isOverdue(due, new Date('2026-11-23T05:01:00Z'))).toBe(true);
  });
});

describe('dueAt for claims and posts (AI-30)', () => {
  it('is 3 days after a claim was submitted', () => {
    expect(dueAt('CLAIM', new Date('2026-12-01T03:00:00Z')).toISOString()).toBe('2026-12-04T03:00:00.000Z');
  });

  it('is 2 days after a post was submitted, or noon WIB the day before it should go live, whichever is earlier', () => {
    expect(dueAt('CONTENT', new Date('2026-12-01T03:00:00Z'), '2026-12-20').toISOString()).toBe('2026-12-03T03:00:00.000Z');
    expect(dueAt('CONTENT', new Date('2026-12-01T03:00:00Z'), '2026-12-02').toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(dueAt('CONTENT', new Date('2026-12-01T03:00:00Z')).toISOString()).toBe('2026-12-03T03:00:00.000Z');
  });
});

describe('dueAt for a template (AI-24)', () => {
  it('is 2 days after it was submitted', () => {
    expect(dueAt('TEMPLAT', new Date('2026-12-01T03:00:00Z')).toISOString()).toBe('2026-12-03T03:00:00.000Z');
  });
});

describe('dueAt for an ad variant (AI-30c)', () => {
  it('is 2 days after it was submitted, or noon WIB the day before its first planned day, whichever is earlier', () => {
    expect(dueAt('IKLAN', new Date('2026-12-01T03:00:00Z'), '2026-12-20').toISOString()).toBe('2026-12-03T03:00:00.000Z');
    expect(dueAt('IKLAN', new Date('2026-12-01T03:00:00Z'), '2026-12-02').toISOString()).toBe('2026-12-01T05:00:00.000Z');
  });

  it('keeps the checklist manual line for the Meta policy', () => {
    expect(checksFor('IKLAN', null).at(-1)).toEqual({ result: 'manual', text: 'Teks sudah dibaca dan sesuai kebijakan iklan Meta' });
  });
});

describe('escalation targets', () => {
  it('sends a playbook to SUPER_ADMIN and a target or flag to DIREKTUR', () => {
    expect(ESCALATE_TO).toEqual({ PLAYBOOK: 'SUPER_ADMIN', TARGET: 'DIREKTUR', FLAG: 'DIREKTUR', CLAIM: 'DIREKTUR', CONTENT: 'DIREKTUR', SITUS: 'DIREKTUR', TEMPLAT: 'DIREKTUR', REKENING: 'DIREKTUR', IKLAN: 'DIREKTUR', PLAFON_AGEN: 'DIREKTUR' });
  });
});

describe('mayDecide for claims and posts', () => {
  it('needs aiTeamManage, whatever the role', () => {
    for (const kind of ['CLAIM', 'CONTENT', 'SITUS', 'TEMPLAT', 'REKENING', 'IKLAN', 'PLAFON_AGEN'] as const) {
      expect(mayDecide(kind, access('DIREKTUR', true), 'FINANCE')).toBe(true);
      expect(mayDecide(kind, access('MARKETING', false), 'FINANCE')).toBe(false);
      expect(mayDecide(kind, access('FINANCE', false), 'FINANCE')).toBe(false);
    }
  });
});

describe('mayDecide', () => {
  it('follows the existing actions: manage for playbook and target, manage or the Keuangan boss for a flag', () => {
    expect(mayDecide('PLAYBOOK', access('DIREKTUR', true), 'FINANCE')).toBe(true);
    expect(mayDecide('PLAYBOOK', access('FINANCE', false), 'FINANCE')).toBe(false);
    expect(mayDecide('TARGET', access('FINANCE', false), 'FINANCE')).toBe(false);
    expect(mayDecide('FLAG', access('FINANCE', false), 'FINANCE')).toBe(true);
    expect(mayDecide('FLAG', access('HEAD_OFFICE', false), 'FINANCE')).toBe(false);
    expect(mayDecide('FLAG', access('FINANCE', false), null)).toBe(false);
    expect(mayDecide('FLAG', access('SUPER_ADMIN', true), null)).toBe(true);
  });
});

describe('checksFor the automatic checks of a claim or a post', () => {
  it('puts them before the one manual check; a failing one blocks the approval', () => {
    const c = checksFor('CONTENT', null, [{ result: 'pass', text: 'a', automatic: true }, { result: 'fail', text: 'b', automatic: true }]);
    expect(c.map((x) => x.result)).toEqual(['pass', 'fail', 'manual']);
    expect(c.at(-1)!.text).toBe('Naskah sudah dibaca dan sesuai aturan');
    expect(canApprove(c, new Set([2]))).toBe(false);
    expect(checksFor('CLAIM', null).at(-1)!.text).toBe('Sumber klaim sudah dibuka dan isinya cocok');
  });
});

describe('checksFor', () => {
  const none: ReadonlySet<number> = new Set();
  it('has only a manual check without a depot, which blocks until ticked', () => {
    const c = checksFor('PLAYBOOK', null);
    expect(c.map((x) => x.result)).toEqual(['manual']);
    expect(canApprove(c, none)).toBe(false);
    expect(canApprove(c, new Set([0]))).toBe(true);
  });

  it('passes the depot hold check when the depot is NOT_HELD, automatically', () => {
    const c = checksFor('FLAG', 'NOT_HELD');
    expect(c[0]).toMatchObject({ result: 'pass', automatic: true });
    expect(canApprove(c, new Set([1]))).toBe(true);
  });

  it('fails when the depot is HELD, whatever is ticked', () => {
    const c = checksFor('FLAG', 'HELD');
    expect(c[0]).toMatchObject({ result: 'fail', automatic: true });
    expect(canApprove(c, new Set([0, 1]))).toBe(false);
  });

  it('makes UNKNOWN a manual check of its own: one tick never stands for two', () => {
    const c = checksFor('FLAG', 'UNKNOWN');
    expect(c.map((x) => x.result)).toEqual(['manual', 'manual']);
    expect(canApprove(c, new Set([1]))).toBe(false);
    expect(canApprove(c, new Set([0, 1]))).toBe(true);
  });
});
