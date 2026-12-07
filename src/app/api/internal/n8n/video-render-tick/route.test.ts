import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18d: n8n's call every 10 minutes: the shared token, a ten-minute event id, 200 {off: true} while render is off, and
// otherwise 202 at once with the queue worked after the answer.
const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
const db = vi.hoisted(() => ({}));
vi.mock('@/lib/db', () => ({ prisma: db }));
const advanceRenders = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/video/render', () => ({ advanceRenders }));
const after = vi.hoisted(() => vi.fn<(task: () => Promise<unknown>) => undefined>(() => undefined));
vi.mock('next/server', () => ({ after }));

import { POST } from './route';

const EVENT = 'ai-video-tick:2026-12-07T21:40';
const post = (body: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://aiweb:3000/api/internal/n8n/video-render-tick', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));

describe('the video render tick', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VIDEO_ENABLED', 'true');
    vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('refuses a missing or wrong token, and an event id that is not a ten-minute slot of this workflow', async () => {
    expect((await post({ eventId: EVENT }, null)).status).toBe(401);
    expect((await post({ eventId: EVENT }, 'x'.repeat(40))).status).toBe(401);
    for (const body of [{}, { eventId: 3 }, { eventId: 'ai-video-tick:2026-12-07T21:45' }, { eventId: 'ai-cs-sla:2026-12-07T21:40' }, { eventId: `${EVENT}x` }]) expect((await post(body)).status).toBe(400);
    expect(after).not.toHaveBeenCalled();
  });

  it('answers 202 at once and works the queue after the answer; a failure there is logged, not thrown', async () => {
    const res = await post({ eventId: EVENT });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ started: true });
    expect(advanceRenders).not.toHaveBeenCalled();
    await after.mock.calls[0]![0]();
    expect(advanceRenders).toHaveBeenCalledWith(db);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    advanceRenders.mockRejectedValueOnce(new TypeError('x'));
    await post({ eventId: EVENT });
    await expect(after.mock.calls[1]![0]()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('video tick: TypeError');
    log.mockRestore();
  });

  it.each(['VIDEO_RENDER_ENABLED', 'VIDEO_ENABLED'])('answers 200 {off: true} with %s blank and starts nothing, so the schedule never alarms', async (key) => {
    vi.stubEnv(key, '');
    const res = await post({ eventId: EVENT });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ off: true });
    expect(after).not.toHaveBeenCalled();
  });
});
