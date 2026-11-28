import { describe, expect, it } from 'vitest';
import { capRefusal, costOf, crossed, monthKey, warnAt } from './cap';
import { mulaiPurposes, parseKeyword } from './keywords';
import { mergePull, newestByPurpose, peerFresh, type PullItem, pullAfter, templateRefusal } from './optouts';
import { normalizeWaPhone } from './phone';
import { windowLeft, windowOpen, windowUntil } from './window';

describe('normalizeWaPhone', () => {
  it.each([
    ['6281234567890', '6281234567890'],
    ['+62 812-3456-7890', '6281234567890'],
    ['081234567890', '6281234567890'],
  ])('reads %s', (input, out) => expect(normalizeWaPhone(input)).toBe(out));
  it.each(['', '+6591234567', 'abc', '62'])('refuses %j', (input) => expect(normalizeWaPhone(input)).toBeNull());
});

describe('parseKeyword', () => {
  it.each([
    ['STOP', 'STOP'],
    [' stop. ', 'STOP'],
    ['Berhenti!', 'STOP'],
    ['unsub', 'STOP'],
    ['ＳＴＯＰ', 'STOP'], // full-width letters
    ['mulai', 'MULAI'],
    ['  Mulai... ', 'MULAI'],
  ])('reads %j', (text, kw) => expect(parseKeyword(text)).toBe(kw));
  it.each(['stop saya', 'tolong stop', 'mulai lagi', '', '4', 'menu'])('does not read %j', (text) => expect(parseKeyword(text)).toBeNull());
  it('lets MULAI restore only what was revoked, and nothing for a number that never stopped', () => {
    expect(mulaiPurposes({})).toEqual([]);
    expect(mulaiPurposes({ UTILITY: true, MARKETING: true })).toEqual([]);
    expect(mulaiPurposes({ UTILITY: false, MARKETING: false })).toEqual(['UTILITY', 'MARKETING']);
    expect(mulaiPurposes({ UTILITY: true, MARKETING: false })).toEqual(['MARKETING']);
  });
});

describe('the 24 hour window', () => {
  const at = new Date('2026-11-29T01:00:00Z');
  const until = windowUntil(null, at);
  it('closes exactly 24 h after the last customer message', () => {
    expect(until.toISOString()).toBe('2026-11-30T01:00:00.000Z');
    expect(windowOpen(until, new Date('2026-11-30T00:59:59Z'))).toBe(true);
    expect(windowOpen(until, new Date('2026-11-30T01:00:00Z'))).toBe(false);
    expect(windowLeft(until, new Date('2026-11-29T19:47:30Z'))).toBe('5 j 12 m');
    expect(windowLeft(until, new Date('2026-11-30T01:00:00Z'))).toBeNull();
  });
  it('only moves forward', () => {
    expect(windowUntil(until, new Date('2026-11-29T00:00:00Z'))).toEqual(until); // an older message arriving late
    expect(windowUntil(until, new Date('2026-11-29T05:00:00Z')).toISOString()).toBe('2026-11-30T05:00:00.000Z');
  });
});

describe('the cap', () => {
  it('counts in WIB months', () => {
    expect(monthKey(new Date('2026-12-31T16:59:59Z'))).toBe('2026-12');
    expect(monthKey(new Date('2026-12-31T17:00:00Z'))).toBe('2027-01');
  });
  it('refuses with no row (fail closed) and when paused', () => {
    expect(capRefusal(null)).toBe('CAP');
    expect(capRefusal({ monthlyMessages: 10, paused: true })).toBe('PAUSED');
    expect(capRefusal({ monthlyMessages: 10, paused: false })).toBeNull();
  });
  it('warns at 80 % rounded up and stops at the cap, each when crossed', () => {
    expect([warnAt(10), warnAt(5), warnAt(1), warnAt(7)]).toEqual([8, 4, 1, 6]);
    expect(crossed(6, 7, 10)).toEqual({ warn: false, stop: false });
    expect(crossed(7, 8, 10)).toEqual({ warn: true, stop: false });
    expect(crossed(8, 9, 10)).toEqual({ warn: false, stop: false });
    expect(crossed(9, 10, 10)).toEqual({ warn: false, stop: true });
    expect(crossed(0, 1, 1)).toEqual({ warn: true, stop: true });
  });
  it('shows a cost only when a rate is set', () => {
    expect(costOf(12, null)).toBeNull();
    expect(costOf(12, 350)).toBe(4200);
    expect(costOf(12, 0)).toBe(0);
  });
});

describe('the STOP ledger', () => {
  it('lets the newest row per purpose win', () => {
    expect(newestByPurpose([])).toEqual({ UTILITY: undefined, MARKETING: undefined });
    expect(
      newestByPurpose([
        { seq: 5, purpose: 'UTILITY', granted: false },
        { seq: 9, purpose: 'UTILITY', granted: true },
        { seq: 7, purpose: 'MARKETING', granted: false },
        { seq: 3, purpose: 'MARKETING', granted: true },
      ]),
    ).toEqual({ UTILITY: true, MARKETING: false });
  });

  const item = (id: string, seq: number, over: Partial<PullItem> = {}): PullItem => ({
    id, seq, phone: '6281200000001', purpose: 'UTILITY', granted: false, source: 'APP', recordedAt: '2026-11-29T01:00:00Z', ...over,
  });
  it('starts a pull 1000 seq behind the cursor, never below zero', () => {
    expect([pullAfter(5000), pullAfter(400), pullAfter(0)]).toEqual([4000, 0, 0]);
  });
  it('writes each item once: skips seen ids, our own rows echoed back, and repeats in one page', () => {
    const { fresh, cursor } = mergePull(
      [item('a', 10), item('b', 12), item('c', 11, { source: 'AIWEB' }), item('b', 12), item('d', 9)],
      new Set(['a']),
      8,
    );
    expect(fresh.map((i) => i.id)).toEqual(['b', 'd']);
    expect(cursor).toBe(12);
  });
  it('picks up a late-committed lower seq inside the overlap, and keeps the cursor from going back', () => {
    // the cursor read 2500 earlier; seq 2200 committed afterwards and shows up in the overlapped page
    const page = mergePull([item('x', 2200), item('y', 2500)], new Set(['y']), 2500);
    expect(page.fresh.map((i) => i.id)).toEqual(['x']);
    expect(page.cursor).toBe(2500);
    expect(mergePull([], new Set(), 700).cursor).toBe(700);
  });
  it('refuses a template when stopped on either purpose, or when the peer list is stale or never read', () => {
    const now = new Date('2026-11-29T01:00:00Z');
    const fresh = new Date(now.getTime() - 180_000);
    const base = { newest: {}, lastOkAt: fresh, now, maxAgeSeconds: 180 };
    expect(templateRefusal(base)).toBeNull();
    expect(templateRefusal({ ...base, newest: { MARKETING: false } })).toBe('STOPPED');
    expect(templateRefusal({ ...base, newest: { UTILITY: false, MARKETING: true } })).toBe('STOPPED');
    expect(templateRefusal({ ...base, newest: { UTILITY: true } })).toBeNull();
    expect(templateRefusal({ ...base, lastOkAt: new Date(fresh.getTime() - 1) })).toBe('PEER_STOP_UNKNOWN');
    expect(templateRefusal({ ...base, lastOkAt: null })).toBe('PEER_STOP_UNKNOWN');
    // a stop wins over an unknown peer
    expect(templateRefusal({ ...base, lastOkAt: null, newest: { UTILITY: false } })).toBe('STOPPED');
    expect(peerFresh(null, now, 180)).toBe(false);
  });
});
