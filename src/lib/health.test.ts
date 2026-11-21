import { describe, expect, it } from 'vitest';
import { checkHealth } from './health';

const at = new Date('2026-11-21T02:30:00Z');
const now = () => at;

describe('checkHealth', () => {
  it('is ok when the database answers', async () => {
    await expect(checkHealth(async () => 1, { now })).resolves.toEqual({
      status: 'ok',
      database: 'ok',
      checkedAt: '2026-11-21T02:30:00.000Z',
    });
  });

  it('is degraded when the database refuses', async () => {
    const health = await checkHealth(() => Promise.reject(new Error('ECONNREFUSED')), { now });
    expect(health).toMatchObject({ status: 'degraded', database: 'unreachable' });
  });

  it('is degraded when the database never answers, instead of hanging the probe', async () => {
    const started = Date.now();
    const health = await checkHealth(() => new Promise(() => {}), { now, timeoutMs: 50 });
    expect(health.status).toBe('degraded');
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
