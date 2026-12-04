import { describe, expect, it, vi } from 'vitest';
import { checkHealth } from './health';

const at = new Date('2026-11-21T02:30:00Z');
const now = () => at;
const held = async () => ({ rowSecurityBypassed: false });
const bypassing = async () => ({ rowSecurityBypassed: true });

describe('checkHealth', () => {
  it('is ok when the database answers as a role held to row level security', async () => {
    await expect(checkHealth(held, { now, requireRowSecurity: true })).resolves.toEqual({
      status: 'ok',
      database: 'ok',
      rowSecurity: 'enforced',
      checkedAt: '2026-11-21T02:30:00.000Z',
    });
  });

  // AI-4: a superuser or BYPASSRLS role sees every legal entity's rows, and nothing else shows it.
  it('fails in production when the role gets around row level security', async () => {
    await expect(checkHealth(bypassing, { now, requireRowSecurity: true })).resolves.toMatchObject({
      status: 'degraded',
      database: 'ok',
      rowSecurity: 'bypassed',
    });
  });

  it('only reports it on a laptop, whose compose user is a superuser', async () => {
    await expect(checkHealth(bypassing, { now, requireRowSecurity: false })).resolves.toMatchObject({
      status: 'ok',
      rowSecurity: 'bypassed',
    });
  });

  it('cannot be told to only report in production', async () => {
    process.env.ALLOW_RLS_BYPASS = '1';
    const env = process.env as Record<string, string | undefined>;
    const before = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      await expect(checkHealth(bypassing, { now })).resolves.toMatchObject({ status: 'degraded' });
      env.NODE_ENV = 'development';
      await expect(checkHealth(bypassing, { now })).resolves.toMatchObject({ status: 'ok' });
    } finally {
      // Assigning undefined to process.env stores the string "undefined".
      if (before === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = before;
      delete process.env.ALLOW_RLS_BYPASS;
    }
  });

  it('is degraded when the database refuses', async () => {
    const health = await checkHealth(() => Promise.reject(new Error('ECONNREFUSED')), { now });
    expect(health).toMatchObject({ status: 'degraded', database: 'unreachable', rowSecurity: 'unknown' });
  });

  it('is degraded when the database never answers, instead of hanging the probe', async () => {
    const started = Date.now();
    const health = await checkHealth(() => new Promise(() => {}), { now, timeoutMs: 50 });
    expect(health.status).toBe('degraded');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('logs one short warning, no "Error:", while the process is younger than 60 s; the answer is the same', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const health = await checkHealth(() => Promise.reject(new Error('timeout')), { now, uptime: () => 9 });
    expect(health).toMatchObject({ status: 'degraded', database: 'unreachable', rowSecurity: 'unknown' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual(['health: database not answering yet during startup (timeout)']);
    expect(String(warn.mock.calls[0]![0])).not.toContain('Error:');
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });

  it('keeps the console.error from 60 s on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const health = await checkHealth(() => Promise.reject(new Error('timeout')), { now, uptime: () => 60 });
    expect(health).toMatchObject({ status: 'degraded', database: 'unreachable' });
    expect(error).toHaveBeenCalledWith('health: database ping failed', expect.any(Error));
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });
});
