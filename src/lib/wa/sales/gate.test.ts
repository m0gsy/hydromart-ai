import { describe, expect, it } from 'vitest';
import { decide, frequencyWait, inSendingHours, nextOpening, recheck, recheckOther, type Facts } from './gate';

const wib = (s: string) => new Date(`${s.replace(' ', 'T')}:00+07:00`);
// 2026-11-30 is a Monday, 2026-12-05 a Saturday, 2026-12-06 a Sunday.

describe('sending hours (Monday to Saturday, 08:00 up to 20:00 WIB)', () => {
  it.each([
    ['2026-11-30 07:59', false],
    ['2026-11-30 08:00', true],
    ['2026-11-30 19:59', true],
    ['2026-11-30 20:00', false],
    ['2026-12-05 12:00', true], // Saturday
    ['2026-12-06 12:00', false], // Sunday
    ['2026-12-06 08:00', false],
  ])('%s -> %s', (at, open) => expect(inSendingHours(wib(at))).toBe(open));

  it('moves a closed moment to the next 08:00 that is not a Sunday', () => {
    expect(nextOpening(wib('2026-11-30 07:59'))).toEqual(wib('2026-11-30 08:00'));
    expect(nextOpening(wib('2026-11-30 20:00'))).toEqual(wib('2026-12-01 08:00'));
    expect(nextOpening(wib('2026-12-05 20:30'))).toEqual(wib('2026-12-07 08:00')); // Saturday night -> Monday
    expect(nextOpening(wib('2026-12-06 03:00'))).toEqual(wib('2026-12-07 08:00')); // Sunday small hours -> Monday
    expect(nextOpening(wib('2026-12-02 09:15'))).toEqual(wib('2026-12-02 09:15')); // open: itself
  });
  it('reads the WIB day, not the UTC day', () => {
    expect(inSendingHours(new Date('2026-12-05T20:00:00Z'))).toBe(false); // Sunday 03:00 WIB
    expect(inSendingHours(new Date('2026-12-05T01:00:00Z'))).toBe(true); // Saturday 08:00 WIB
  });
});

describe('frequency: 1 per 24 h, 3 per 7 days, 6 per 30 days (rolling)', () => {
  const now = wib('2026-12-02 10:00');
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
  it('lets the first message through', () => expect(frequencyWait([], now)).toBeNull());
  it('1 in the last 24 hours blocks, until that one is 24 hours old', () => {
    expect(frequencyWait([ago(5)], now)).toEqual({ code: 'DAY', until: new Date(ago(5).getTime() + 24 * 3_600_000) });
    expect(frequencyWait([ago(24)], now)).toBeNull(); // exactly 24 h old is outside the window
    expect(frequencyWait([ago(25)], now)).toBeNull();
  });
  it('3 in 7 days blocks even when none is within 24 hours, until the oldest ages out', () => {
    expect(frequencyWait([ago(30), ago(60), ago(100)], now)).toEqual({ code: 'WEEK', until: new Date(ago(100).getTime() + 7 * 24 * 3_600_000) });
    expect(frequencyWait([ago(30), ago(60), ago(7 * 24 + 1)], now)).toBeNull();
  });
  it('6 in 30 days blocks, 5 do not', () => {
    const sent = [10, 12, 14, 16, 18, 20].map((d) => ago(d * 24 + 3));
    expect(frequencyWait(sent, now)).toEqual({ code: 'MONTH', until: new Date(sent[5]!.getTime() + 30 * 24 * 3_600_000) });
    expect(frequencyWait(sent.slice(0, 5), now)).toBeNull();
  });
  it('takes the latest of several breached limits', () => {
    expect(frequencyWait([ago(2), ago(50), ago(100)], now)?.code).toBe('WEEK');
  });
});

const base = (over: Partial<Facts> = {}): Facts => ({
  now: wib('2026-12-02 10:00'),
  marketing: true,
  run: { state: 'ACTIVE', pausedUntil: null },
  automationPaused: false,
  stage: 'QUALIFIED',
  phoneWithdrawn: false,
  ledger: { UTILITY: true, MARKETING: true },
  dataConsent: true,
  sentAt: [],
  unansweredTemplates: 0,
  cap: { monthlyMessages: 10, paused: false },
  usedThisMonth: 0,
  ...over,
});

describe('the gate', () => {
  it('lets a clean message through', () => expect(decide(base())).toEqual({ go: true }));
  it.each([
    ['STOP revoked UTILITY', { ledger: { UTILITY: false, MARKETING: true } }, 'STOP'],
    ['STOP revoked MARKETING', { ledger: { MARKETING: false } }, 'STOP'],
    ['Closing: WON', { stage: 'WON' as const }, 'CLOSED'],
    ['Closing: LOST', { stage: 'LOST' as const }, 'CLOSED'],
    ['ONBOARDING', { stage: 'ONBOARDING' as const }, 'CLOSED'],
    ['consent withdrawn on the prospect phone', { phoneWithdrawn: true }, 'CONSENT_WITHDRAWN'],
    ['no data consent (never said Lanjut)', { dataConsent: false }, 'NO_CONSENT'],
    ['a marketing template without a Boleh', { ledger: {} }, 'NO_OPTIN'],
    ['two templates in a row unanswered', { unansweredTemplates: 2 }, 'NO_REPLY'],
    ['the run is not active', { run: { state: 'STOPPED' as const, pausedUntil: null } }, 'NOT_ACTIVE'],
  ])('stops: %s', (_name, over, stop) => expect(decide(base(over))).toEqual({ go: false, stop }));

  it('free text in the window needs only the data consent, not the marketing Boleh', () => {
    expect(decide(base({ marketing: false, ledger: {} }))).toEqual({ go: true });
    expect(decide(base({ marketing: false, ledger: {}, dataConsent: false }))).toEqual({ go: false, stop: 'NO_CONSENT' });
  });
  it('fails closed on the cap: no row, paused, full', () => {
    expect(decide(base({ cap: null }))).toMatchObject({ go: false, why: 'NO_CAP' });
    expect(decide(base({ cap: { monthlyMessages: 10, paused: true } }))).toMatchObject({ go: false, why: 'CAP_PAUSED' });
    expect(decide(base({ cap: { monthlyMessages: 0, paused: false } }))).toMatchObject({ go: false, why: 'CAP_FULL' });
    expect(decide(base({ usedThisMonth: 10 }))).toMatchObject({ go: false, why: 'CAP_FULL' });
    expect(decide(base({ usedThisMonth: 9 }))).toEqual({ go: true });
  });
  it('waits while automation is paused or the run is paused (the 72 h after a Sales reply)', () => {
    expect(decide(base({ automationPaused: true }))).toMatchObject({ go: false, why: 'AUTOMATION_PAUSED' });
    const until = wib('2026-12-04 10:00');
    expect(decide(base({ run: { state: 'ACTIVE', pausedUntil: until } }))).toEqual({ go: false, wait: until, why: 'RUN_PAUSED' });
    expect(decide(base({ run: { state: 'ACTIVE', pausedUntil: wib('2026-12-02 09:00') } }))).toEqual({ go: true });
  });
  it('waits for the sending hours: Sunday, before 08:00, from 20:00', () => {
    expect(decide(base({ now: wib('2026-12-06 11:00') }))).toEqual({ go: false, wait: wib('2026-12-07 08:00'), why: 'QUIET_HOURS' });
    expect(decide(base({ now: wib('2026-12-02 07:59') }))).toEqual({ go: false, wait: wib('2026-12-02 08:00'), why: 'QUIET_HOURS' });
    expect(decide(base({ now: wib('2026-12-02 20:00') }))).toEqual({ go: false, wait: wib('2026-12-03 08:00'), why: 'QUIET_HOURS' });
    expect(decide(base({ now: wib('2026-12-02 19:59') }))).toEqual({ go: true });
  });
  it('waits for the frequency limit, and for the next sending hour when the limit lifts outside them', () => {
    const now = wib('2026-12-02 10:00');
    expect(decide(base({ now, sentAt: [wib('2026-12-02 09:00')] }))).toEqual({ go: false, wait: wib('2026-12-03 09:00'), why: 'DAY' });
    // the limit lifts at 21:30 (outside the hours): the next opening is 08:00 the day after
    expect(decide(base({ now: wib('2026-12-02 10:00'), sentAt: [wib('2026-12-01 21:30')] }))).toEqual({ go: false, wait: wib('2026-12-03 08:00'), why: 'QUIET_HOURS' });
    expect(decide(base({ now: wib('2026-12-02 19:00'), sentAt: [wib('2026-12-01 18:30')] }))).toEqual({ go: true });
    expect(decide(base({ now: wib('2026-12-02 11:00'), sentAt: [wib('2026-12-01 21:30'), wib('2026-12-01 21:00'), wib('2026-12-01 20:30')] }))).toMatchObject({ go: false, wait: wib('2026-12-09 08:00') });
  });
  it('billing reminders keep the 1/24 h limit but not the 3/7 d and 6/30 d ones (D8)', () => {
    const now = wib('2026-12-02 11:00');
    const three = [wib('2026-12-01 09:00'), wib('2026-11-30 09:00'), wib('2026-11-28 09:00')];
    expect(decide(base({ now, sentAt: three })).go).toBe(false);
    expect(decide(base({ now, sentAt: three, billing: true }))).toEqual({ go: true });
    expect(decide(base({ now, sentAt: [wib('2026-12-02 09:00')], billing: true }))).toEqual({ go: false, wait: wib('2026-12-03 09:00'), why: 'DAY' });
    expect(decide(base({ now: wib('2026-12-06 11:00'), billing: true }))).toMatchObject({ go: false, why: 'QUIET_HOURS' });
  });
  it('checks stops before waits: a revoked person is stopped even in quiet hours or at a full cap', () => {
    expect(decide(base({ now: wib('2026-12-06 11:00'), usedThisMonth: 10, ledger: { MARKETING: false } }))).toEqual({ go: false, stop: 'STOP' });
  });
});

describe('recheck (right before the HTTP call)', () => {
  const NOW = wib('2026-12-02 10:00');
  const mk = (over: { run?: { state: string; pausedUntil: Date | null } | null; automation?: boolean; reply?: Date | null; cap?: boolean } = {}) =>
    ({
      waMessage: { findUnique: async () => ({ conversationId: 'c', conversation: { salesState: { automationPaused: over.automation ?? false } } }) },
      waSequenceRun: { findFirst: async () => (over.run === undefined ? { state: 'ACTIVE', pausedUntil: null } : over.run) },
      waSequenceCap: { findUnique: async () => ({ paused: over.cap ?? false }) },
      $queryRaw: async () => [{ at: over.reply ?? null }],
    }) as never;
  it('lets a clean message go', async () => expect(await recheck(mk(), 'm', 'FOLLOWUP', NOW)).toBeNull());
  it('cancels for a stopped run, a paused run, a Sales reply inside 72 h, paused automation and a paused sequence', async () => {
    expect(await recheck(mk({ run: { state: 'STOPPED', pausedUntil: null } }), 'm', 'FOLLOWUP', NOW)).toEqual({ cancel: 'RUN_STOPPED' });
    expect(await recheck(mk({ run: { state: 'ACTIVE', pausedUntil: new Date(NOW.getTime() + 1000) } }), 'm', 'FOLLOWUP', NOW)).toEqual({ cancel: 'RUN_PAUSED' });
    expect(await recheck(mk({ reply: new Date(NOW.getTime() - 71 * 3_600_000) }), 'm', 'FOLLOWUP', NOW)).toEqual({ cancel: 'RUN_PAUSED' });
    expect(await recheck(mk({ reply: new Date(NOW.getTime() - 73 * 3_600_000) }), 'm', 'FOLLOWUP', NOW)).toBeNull();
    expect(await recheck(mk({ automation: true }), 'm', 'FOLLOWUP', NOW)).toEqual({ cancel: 'AUTOMATION_PAUSED' });
    expect(await recheck(mk({ cap: true }), 'm', 'FOLLOWUP', NOW)).toEqual({ cancel: 'CAP_PAUSED' });
  });
  it('defers (does not cancel) outside the sending hours, to the next opening', async () => {
    expect(await recheck(mk(), 'm', 'FOLLOWUP', wib('2026-12-02 20:00'))).toEqual({ defer: wib('2026-12-03 08:00') });
    expect(await recheck(mk(), 'm', 'FOLLOWUP', wib('2026-12-06 11:00'))).toEqual({ defer: wib('2026-12-07 08:00') });
    expect(await recheck(mk(), 'm', 'FOLLOWUP', wib('2026-12-02 07:59'))).toEqual({ defer: wib('2026-12-02 08:00') });
  });
});

describe('recheckOther (a SALES message with a sequence value that is not a real sequence, e.g. QUOTE)', () => {
  const mk = (o: { kind?: string; category?: string; ledger?: { purpose: string; granted: boolean }[]; automation?: boolean } = {}) =>
    ({
      waMessage: { findUnique: async () => ({ kind: o.kind ?? 'TEMPLATE', category: o.category ?? 'MARKETING', conversation: { contact: { phone: '6281200000001' }, salesState: { automationPaused: o.automation ?? false } } }) },
      waOptout: { findMany: async () => (o.ledger ?? []).map((r, i) => ({ seq: BigInt(i + 1), ...r })) },
    }) as never;
  const at = wib('2026-12-02 10:00');
  it('lets a clean message go', async () => expect(await recheckOther(mk(), 'm', at)).toBeNull());
  it('defers outside the sending hours: 21:00 and Sunday', async () => {
    expect(await recheckOther(mk(), 'm', wib('2026-12-02 21:00'))).toEqual({ defer: wib('2026-12-03 08:00') });
    expect(await recheckOther(mk(), 'm', wib('2026-12-06 11:00'))).toEqual({ defer: wib('2026-12-07 08:00') });
  });
  it('cancels with STOPPED when the ledger revoked the purpose after queueing, for a template and for text', async () => {
    expect(await recheckOther(mk({ ledger: [{ purpose: 'MARKETING', granted: true }, { purpose: 'MARKETING', granted: false }] }), 'm', at)).toEqual({ cancel: 'STOPPED' });
    expect(await recheckOther(mk({ kind: 'TEXT', category: 'SERVICE', ledger: [{ purpose: 'UTILITY', granted: false }] }), 'm', at)).toEqual({ cancel: 'STOPPED' });
    // a MARKETING template is not stopped by a UTILITY-only revocation
    expect(await recheckOther(mk({ ledger: [{ purpose: 'UTILITY', granted: false }] }), 'm', at)).toBeNull();
  });
  it('cancels when automation is paused, and stops before it defers', async () => {
    expect(await recheckOther(mk({ automation: true }), 'm', at)).toEqual({ cancel: 'AUTOMATION_PAUSED' });
    expect(await recheckOther(mk({ automation: true }), 'm', wib('2026-12-06 11:00'))).toEqual({ cancel: 'AUTOMATION_PAUSED' });
  });
});
