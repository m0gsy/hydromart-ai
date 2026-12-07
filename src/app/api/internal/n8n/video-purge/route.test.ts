import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { wibDate } from '@/lib/read/format';

// AI-18f: n8n's daily call: the shared token, today's WIB day in the event id, the counts back, and 503 when the purge
// failed (n8n then retries and alarms). It runs with the video switches off too.
const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
const db = vi.hoisted(() => ({}));
vi.mock('@/lib/db', () => ({ prisma: db }));
const COUNTS = { clips: 1, audio: 2, renders: 3, uploads: 0, files: 4, folders: 1, work: 0, usedBytes: 1024, quotaAlarm: false };
const purgeVideo = vi.hoisted(() => vi.fn(async () => ({ clips: 1, audio: 2, renders: 3, uploads: 0, files: 4, folders: 1, work: 0, usedBytes: 1024, quotaAlarm: false })));
vi.mock('@/lib/video/purge', () => ({ purgeVideo }));

import { POST } from './route';

const post = (body: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://aiweb:3000/api/internal/n8n/video-purge', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));

describe('the video purge call', () => {
  const day = () => wibDate(new Date());
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('refuses a missing or wrong token, and an event that is not today in WIB for this workflow', async () => {
    expect((await post({ eventId: `ai-video-purge:${day()}`, day: day() }, null)).status).toBe(401);
    expect((await post({ eventId: `ai-video-purge:${day()}`, day: day() }, 'x'.repeat(40))).status).toBe(401);
    const yesterday = wibDate(Date.now() - 86_400_000);
    const tomorrow = wibDate(Date.now() + 86_400_000);
    for (const body of [{}, { day: day() }, { eventId: `ai-video-purge:${day()}` }, { eventId: `ai-video-purge:${yesterday}`, day: yesterday }, { eventId: `ai-video-purge:${tomorrow}`, day: tomorrow }, { eventId: `ai-video-tick:${day()}`, day: day() }, { eventId: `ai-video-purge:${day()}x`, day: day() }, { eventId: `ai-video-purge:${day()}`, day: 20261208 }, { eventId: 7, day: day() }])
      expect((await post(body)).status).toBe(400);
    expect(purgeVideo).not.toHaveBeenCalled();
  });

  it('takes the WIB day, not the UTC one: at 00:30 WIB the day has already turned', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T17:30:00Z'));
    expect((await post({ eventId: 'ai-video-purge:2026-12-07', day: '2026-12-07' })).status).toBe(400);
    const res = await post({ eventId: 'ai-video-purge:2026-12-08', day: '2026-12-08' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ day: '2026-12-08', ...COUNTS });
  });

  it.each(['', 'true'])('purges and answers the counts with the render switch %j', async (value) => {
    vi.stubEnv('VIDEO_ENABLED', value);
    vi.stubEnv('VIDEO_RENDER_ENABLED', value);
    const res = await post({ eventId: `ai-video-purge:${day()}`, day: day() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ day: day(), ...COUNTS });
    expect(purgeVideo).toHaveBeenCalledWith(db);
  });

  it('a retry that comes while the first run still works waits for it instead of starting a second run beside it', async () => {
    let finish: (c: typeof COUNTS) => void = () => undefined;
    purgeVideo.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const body = { eventId: `ai-video-purge:${day()}`, day: day() };
    const first = post(body);
    await vi.waitFor(() => expect(purgeVideo).toHaveBeenCalledTimes(1));
    const retry = post(body);
    // No answer of its own (a second run would answer at once with the default counts): it waits for the run in flight.
    expect(await Promise.race([retry.then(() => 'answered'), new Promise((r) => setTimeout(r, 50, 'waiting'))])).toBe('waiting');
    expect(purgeVideo).toHaveBeenCalledTimes(1);
    finish({ ...COUNTS, files: 9 });
    for (const res of await Promise.all([first, retry])) expect(await res.json()).toEqual({ day: day(), ...COUNTS, files: 9 });
    expect(purgeVideo).toHaveBeenCalledTimes(1);
    // Once it is over, the next call is a run of its own.
    expect((await post(body)).status).toBe(200);
    expect(purgeVideo).toHaveBeenCalledTimes(2);
  });

  it('answers 503 when the purge failed, and logs only the message', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    purgeVideo.mockRejectedValueOnce(new Error('2 files or folders could not be read or removed'));
    expect((await post({ eventId: `ai-video-purge:${day()}`, day: day() })).status).toBe(503);
    expect(log).toHaveBeenCalledWith('video purge: 2 files or folders could not be read or removed');
    log.mockRestore();
  });
});
