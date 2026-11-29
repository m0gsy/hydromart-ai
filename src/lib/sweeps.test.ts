import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const forwardDue = vi.fn(async () => ({ forwarded: 0, failed: 0 }));
const releaseStaleLlmSpend = vi.fn(async () => 0);
vi.mock('@/lib/events/forward', () => ({ forwardDue }));
vi.mock('@/lib/llm-guard', () => ({ releaseStaleLlmSpend }));
const sendAlarm = vi.fn(async () => true);
vi.mock('@/lib/alarm', () => ({ sendAlarm }));
const purgeExpired = vi.fn(async () => 0);
vi.mock('@/lib/crm/purge', () => ({ purgeExpired }));

const expireQuotes = vi.fn(async () => 0);
const purgeQuotes = vi.fn(async () => 0);
vi.mock('@/lib/docs/public', () => ({ expireQuotes, purgeQuotes }));

const purgeReminders = vi.fn(async () => 0);
vi.mock('@/lib/docs/reminders', () => ({ purgeReminders }));

const { sweeper } = await import('./sweeps');

const db = {} as PrismaClient;
const n8n = { origin: 'http://n8n:5678', token: 't'.repeat(40) };

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('sweeper', () => {
  it('hands events on every tick and expires stale LLM reservations every five minutes', async () => {
    let now = 10 * 60_000;
    const tick = sweeper(db, n8n, () => now);
    await tick();
    expect(forwardDue).toHaveBeenCalledWith({ db, n8n });
    expect(releaseStaleLlmSpend).toHaveBeenCalledWith(db, new Date(now - 60 * 60_000));
    now += 30_000;
    await tick();
    expect(forwardDue).toHaveBeenCalledTimes(2);
    expect(releaseStaleLlmSpend).toHaveBeenCalledTimes(1);
    now += 5 * 60_000;
    await tick();
    expect(releaseStaleLlmSpend).toHaveBeenCalledTimes(2);
  });

  it('purges expired calon mitra records every six hours', async () => {
    let now = 10 * 60_000;
    const tick = sweeper(db, n8n, () => now);
    await tick();
    expect(purgeExpired).toHaveBeenCalledWith(db);
    now += 5 * 3_600_000;
    await tick();
    expect(purgeExpired).toHaveBeenCalledTimes(1);
    now += 3_600_000;
    await tick();
    expect(purgeExpired).toHaveBeenCalledTimes(2);
  });

  it('alarms on-call when the purge fails, and still finishes the tick', async () => {
    purgeExpired.mockRejectedValueOnce(Object.assign(new Error('permission denied for function crm_purge_expired'), { name: 'PrismaClientKnownRequestError' }));
    await sweeper(db, n8n)();
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    const text = (sendAlarm.mock.calls[0] as unknown as [string])[0];
    expect(text).toContain('retention purge failed');
    expect(text).toContain('PrismaClientKnownRequestError');
    expect(text).not.toContain('permission denied');
  });

  it('alarms when the quote expiry fails and still runs the purges of the tick', async () => {
    vi.stubEnv('QUOTES_ENABLED', 'true');
    expireQuotes.mockRejectedValueOnce(Object.assign(new Error('boom'), { name: 'PrismaClientKnownRequestError' }));
    await sweeper(db, n8n)();
    vi.unstubAllEnvs();
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    expect((sendAlarm.mock.calls[0] as unknown as [string])[0]).toContain('quote expiry sweep failed');
    expect(purgeQuotes).toHaveBeenCalledTimes(1);
    expect(purgeExpired).toHaveBeenCalledTimes(1);
  });

  it('purges the billing reminders only once INVOICES_ENABLED is set, and alarms when that fails without skipping the other purge', async () => {
    await sweeper(db, n8n)();
    expect(purgeReminders).not.toHaveBeenCalled();
    vi.stubEnv('INVOICES_ENABLED', 'true');
    purgeReminders.mockRejectedValueOnce(Object.assign(new Error('boom'), { name: 'PrismaClientKnownRequestError' }));
    await sweeper(db, n8n)();
    vi.unstubAllEnvs();
    expect(purgeReminders).toHaveBeenCalledTimes(1);
    expect((sendAlarm.mock.calls[0] as unknown as [string])[0]).toContain('billing reminder retention purge failed');
    expect(purgeExpired).toHaveBeenCalledTimes(2);
  });

  it('does nothing for quotes while both switches are blank', async () => {
    await sweeper(db, n8n)();
    expect(expireQuotes).not.toHaveBeenCalled();
    expect(purgeQuotes).not.toHaveBeenCalled();
  });

  it('leaves events waiting while n8n is not configured, and still does the rest', async () => {
    await sweeper(db, null)();
    expect(forwardDue).not.toHaveBeenCalled();
    expect(releaseStaleLlmSpend).toHaveBeenCalledTimes(1);
  });

  it('runs one tick at a time', async () => {
    let finish: () => void = () => undefined;
    forwardDue.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({ forwarded: 0, failed: 0 }))));
    const tick = sweeper(db, n8n);
    const first = tick();
    await tick();
    expect(forwardDue).toHaveBeenCalledTimes(1);
    finish();
    await first;
    await tick();
    expect(forwardDue).toHaveBeenCalledTimes(2);
  });

  it('logs a tick that throws and carries on with the next', async () => {
    forwardDue.mockRejectedValueOnce(new Error('db down'));
    const tick = sweeper(db, n8n);
    await expect(tick()).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith('sweep: a tick failed', expect.any(Error));
    await tick();
    expect(forwardDue).toHaveBeenCalledTimes(2);
  });
});
