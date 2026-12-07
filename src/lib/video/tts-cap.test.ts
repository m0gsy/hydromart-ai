import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18c: the monthly narration cap on a fake database (the real lock and concurrency are in test/db/ai18c-narration):
// the rule, the reservation and its two one-a-month alarms, the release, and the cap editor.
const sendAlarm = vi.hoisted(() => vi.fn<(text: string) => Promise<boolean>>(async () => true));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));

import { decideTts, releaseTts, reserveTts, setTtsCap, ttsMonth } from './tts-cap';

type Usage = { monthKey: string; chars: number; warnedAt: Date | null; stoppedAt: Date | null };
function fakeDb(cap: { monthlyChars: number; warnAtPercent: number } | null, usage: Usage[] = []) {
  const raw: string[] = [];
  const rows = new Map(usage.map((u) => [u.monthKey, { ...u }]));
  const tx = {
    $executeRaw: vi.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
      raw.push(s.join('?'));
      if (s.join('?').includes('UPDATE tts_usage')) {
        const r = rows.get(v[1] as string);
        if (r) r.chars = Math.max(r.chars - (v[0] as number), 0);
      }
      return 1;
    }),
    ttsCap: { findUnique: vi.fn(async () => cap), upsert: vi.fn(async (a: unknown) => a) },
    ttsUsage: {
      findUnique: vi.fn(async ({ where }: { where: { monthKey: string } }) => rows.get(where.monthKey) ?? null),
      upsert: vi.fn(async ({ where }: { where: { monthKey: string } }) => {
        if (!rows.has(where.monthKey)) rows.set(where.monthKey, { monthKey: where.monthKey, chars: 0, warnedAt: null, stoppedAt: null });
        return { ...rows.get(where.monthKey)! };
      }),
      update: vi.fn(async ({ where, data }: { where: { monthKey: string }; data: { chars?: { increment: number }; warnedAt?: Date; stoppedAt?: Date } }) => {
        const r = rows.get(where.monthKey)!;
        if (data.chars) r.chars += data.chars.increment;
        if (data.warnedAt) r.warnedAt = data.warnedAt;
        if (data.stoppedAt) r.stoppedAt = data.stoppedAt;
        return r;
      }),
    },
  };
  const db = { ...tx, $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)) };
  return { db: db as never, rows, raw, tx };
}
const NOW = new Date('2026-12-31T16:59:59Z'); // 23:59:59 WIB on 31 Dec
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => vi.stubEnv('ALERT_WEBHOOK_URL', ''));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('decideTts', () => {
  it.each([
    ['no cap row', { cap: null, warnAtPercent: 80, used: 0, chars: 1, warned: false }, { ok: false }],
    ['a cap of 0', { cap: 0, warnAtPercent: 80, used: 0, chars: 1, warned: false }, { ok: false }],
    ['one character past the cap', { cap: 100, warnAtPercent: 80, used: 60, chars: 41, warned: false }, { ok: false }],
    ['exactly the cap, crossing the line', { cap: 100, warnAtPercent: 80, used: 60, chars: 40, warned: false }, { ok: true, warn: true }],
    ['just under the line', { cap: 100, warnAtPercent: 80, used: 60, chars: 19, warned: false }, { ok: true, warn: false }],
    ['on the line', { cap: 100, warnAtPercent: 80, used: 60, chars: 20, warned: false }, { ok: true, warn: true }],
    ['past the line, already warned', { cap: 100, warnAtPercent: 80, used: 85, chars: 5, warned: true }, { ok: true, warn: false }],
  ])('%s', (_name, input, out) => {
    expect(decideTts(input)).toEqual(out);
  });
});

describe('reserveTts', () => {
  it('counts the characters in the WIB month under the advisory lock', async () => {
    const f = fakeDb({ monthlyChars: 30_000, warnAtPercent: 80 });
    expect(await reserveTts(f.db, 1200, NOW)).toEqual({ month: '2026-12', chars: 1200 });
    expect(f.rows.get('2026-12')!.chars).toBe(1200);
    expect(f.raw).toEqual(["SET LOCAL lock_timeout = '3s'", "SELECT pg_advisory_xact_lock(hashtext('tts-cap'))"]);
    // A second later it is January in WIB.
    expect(await reserveTts(f.db, 10, new Date(NOW.getTime() + 1000))).toEqual({ month: '2027-01', chars: 10 });
    expect(sendAlarm).not.toHaveBeenCalled();
  });

  it('crosses the warning line once a month: the stamp and one alarm', async () => {
    const f = fakeDb({ monthlyChars: 1000, warnAtPercent: 80 }, [{ monthKey: '2026-12', chars: 700, warnedAt: null, stoppedAt: null }]);
    expect(await reserveTts(f.db, 150, NOW)).not.toBeNull();
    expect(f.rows.get('2026-12')!.warnedAt).toEqual(NOW);
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    expect(sendAlarm.mock.calls[0]![0]).toContain('850 of 1000 characters (80% line crossed)');
    expect(await reserveTts(f.db, 50, NOW)).not.toBeNull();
    expect(sendAlarm).toHaveBeenCalledTimes(1);
  });

  it('refuses what does not fit, stamps the first refusal of the month, and tells on-call once', async () => {
    const f = fakeDb({ monthlyChars: 1000, warnAtPercent: 80 }, [{ monthKey: '2026-12', chars: 900, warnedAt: NOW, stoppedAt: null }]);
    expect(await reserveTts(f.db, 101, NOW)).toBeNull();
    expect(f.rows.get('2026-12')).toMatchObject({ chars: 900, stoppedAt: NOW });
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    expect(sendAlarm.mock.calls[0]![0]).toContain('900 of 1000 characters used');
    expect(await reserveTts(f.db, 101, NOW)).toBeNull();
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    // What still fits goes through.
    expect(await reserveTts(f.db, 100, NOW)).toEqual({ month: '2026-12', chars: 100 });
  });

  it('refuses one text larger than the whole cap without stopping the month or using up its stop alarm', async () => {
    const log = quiet();
    const f = fakeDb({ monthlyChars: 1000, warnAtPercent: 80 });
    expect(await reserveTts(f.db, 1001, NOW)).toBeNull();
    expect(f.rows.get('2026-12')).toMatchObject({ chars: 0, stoppedAt: null });
    expect(sendAlarm).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('tts: a narration of 1001 characters is larger than the whole monthly cap (1000)');
    // The month still takes what fits, and its real stop still tells on-call.
    expect(await reserveTts(f.db, 1000, NOW)).toEqual({ month: '2026-12', chars: 1000 });
    expect(await reserveTts(f.db, 1, NOW)).toBeNull();
    expect(f.rows.get('2026-12')!.stoppedAt).toEqual(NOW);
    expect(sendAlarm.mock.calls.at(-1)![0]).toContain('1000 of 1000 characters used');
  });

  it('keeps a reservation that was made when its alarm fails', async () => {
    sendAlarm.mockRejectedValueOnce(new Error('webhook down'));
    const f = fakeDb({ monthlyChars: 1000, warnAtPercent: 80 });
    expect(await reserveTts(f.db, 900, NOW)).toEqual({ month: '2026-12', chars: 900 });
    expect(f.rows.get('2026-12')!.chars).toBe(900);
    expect(sendAlarm).toHaveBeenCalledTimes(1);
  });

  it('fails closed without the cap row: nothing reserved, logged, no alarm flood', async () => {
    const log = quiet();
    const f = fakeDb(null);
    expect(await reserveTts(f.db, 1, NOW)).toBeNull();
    expect(f.rows.get('2026-12')).toMatchObject({ chars: 0, stoppedAt: null });
    expect(log).toHaveBeenCalledWith('tts: the narration cap row (tts_caps) is missing, so no narration is made');
    expect(sendAlarm).not.toHaveBeenCalled();
  });

  it('refuses a count that is not a whole number of at least one character', async () => {
    const f = fakeDb({ monthlyChars: 1000, warnAtPercent: 80 });
    for (const n of [0, -1, 1.5, Number.NaN]) await expect(reserveTts(f.db, n, NOW)).rejects.toThrow('at least one character');
    expect(f.tx.ttsUsage.upsert).not.toHaveBeenCalled();
  });
});

describe('releaseTts and ttsMonth', () => {
  it('gives the characters back to the month they were counted in, never below zero', async () => {
    const f = fakeDb({ monthlyChars: 1000, warnAtPercent: 80 }, [
      { monthKey: '2026-12', chars: 500, warnedAt: null, stoppedAt: null },
      { monthKey: '2027-01', chars: 30, warnedAt: null, stoppedAt: null },
    ]);
    await releaseTts(f.db, { month: '2026-12', chars: 200 });
    expect(f.rows.get('2026-12')!.chars).toBe(300);
    expect(f.rows.get('2027-01')!.chars).toBe(30);
    await releaseTts(f.db, { month: '2027-01', chars: 50 });
    expect(f.rows.get('2027-01')!.chars).toBe(0);
  });
  it("reads this month's use and the cap", async () => {
    const f = fakeDb({ monthlyChars: 30_000, warnAtPercent: 80 }, [{ monthKey: '2026-12', chars: 1234, warnedAt: null, stoppedAt: null }]);
    expect(await ttsMonth(f.db, NOW)).toEqual({ used: 1234, cap: 30_000 });
    expect(await ttsMonth(f.db, new Date('2027-01-05T00:00:00Z'))).toEqual({ used: 0, cap: 30_000 });
    expect(await ttsMonth(fakeDb(null).db, NOW)).toEqual({ used: 0, cap: null });
  });
});

describe('setTtsCap', () => {
  const manage = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' } as never;
  const marketing = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' } as never;
  const who = { sub: '11111111-1111-4111-8111-111111111111', role: 'DIREKTUR' };
  beforeEach(() => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
  });

  it('saves the cap of a manage user, with who and when', async () => {
    const f = fakeDb(null);
    for (const [raw, n] of [['30000', 30_000], [' 30.000 ', 30_000], ['1.000.000', 1_000_000], ['0', 0]] as const) {
      expect(await setTtsCap(f.db, who, manage, raw)).toEqual({ ok: true, done: 'TTS_CAP_SAVED', id: '' });
      const arg = f.tx.ttsCap.upsert.mock.calls.at(-1)![0] as { where: unknown; create: Record<string, unknown>; update: Record<string, unknown> };
      expect(arg.where).toEqual({ id: 1 });
      expect(arg.create).toMatchObject({ id: 1, monthlyChars: n, changedBy: who.sub });
      expect(arg.update).toMatchObject({ monthlyChars: n, changedBy: who.sub });
      expect(arg.update.changedAt).toBeInstanceOf(Date);
    }
  });

  it('refuses anything but 0 to 1,000,000 whole characters', async () => {
    const f = fakeDb(null);
    for (const raw of ['', 'abc', '-5', '1000001', '1.000.001', '30,000', '30.00', '3.0000', '12345678', '1e5', '.000', '1000.000', '30.000.', '1..000']) {
      expect(await setTtsCap(f.db, who, manage, raw), raw).toEqual({ ok: false, error: 'BAD_CAP' });
    }
    expect(f.tx.ttsCap.upsert).not.toHaveBeenCalled();
  });

  it('refuses everyone but a manage user, and everyone while the render switch is off', async () => {
    const f = fakeDb(null);
    expect(await setTtsCap(f.db, who, marketing, '100')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    vi.stubEnv('VIDEO_RENDER_ENABLED', '');
    expect(await setTtsCap(f.db, who, manage, '100')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(f.tx.ttsCap.upsert).not.toHaveBeenCalled();
  });
});
