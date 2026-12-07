import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { redirect } from 'next/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18c: the narration route for the player under "Narasi": the switches first (nothing read while off), the session, the
// access asked again (any reader of the post), then a kept narration of this post with byte ranges.
const session = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', () => ({ requireSession: (...a: unknown[]) => session(...a) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const db = vi.hoisted(() => ({ videoAudio: { findFirst: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: db }));

import { GET } from './[audioId]/route';

const C = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
const A = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const OWN = 'https://ai.example.test';
const finance = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };
const get = (range?: string, id = C, audioId = A) => GET(new Request(`${OWN}/api/video/${id}/audio/${audioId}`, { headers: range ? { range } : {} }), { params: Promise.resolve({ id, audioId }) });
const thrown = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('nothing thrown');
};

let dir = '';
beforeEach(async () => {
  vi.clearAllMocks();
  dir = await mkdtemp(path.join(tmpdir(), 'ai18c-route-'));
  vi.stubEnv('VIDEO_ENABLED', 'true');
  vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
  vi.stubEnv('VIDEO_DATA_DIR', dir);
  session.mockResolvedValue({ sub: '00000000-0000-4000-8000-0000000000e1', role: 'FINANCE', token: 'jwt' });
  access.mockResolvedValue(finance);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe('GET /api/video/<post>/audio/<narration>', () => {
  it.each(['VIDEO_RENDER_ENABLED', 'VIDEO_ENABLED'])('is 404 with %s blank, before the session is read', async (key) => {
    vi.stubEnv(key, '');
    expect((await get()).status).toBe(404);
    expect(session).not.toHaveBeenCalled();
  });

  it('answers 401 without a session and 403 without access, reading nothing', async () => {
    session.mockRejectedValueOnce(thrown(() => redirect(`/masuk?${new URLSearchParams({ next: `/video/${C}` })}`)));
    const r = await get();
    expect(r.status).toBe(401);
    expect((await r.json()).code).toBe('SESSION');
    access.mockResolvedValue({ kind: 'none' });
    expect((await get()).status).toBe(403);
    expect(db.videoAudio.findFirst).not.toHaveBeenCalled();
  });

  it('answers 503 when the session cannot be checked or the access cannot be read, reading nothing', async () => {
    session.mockRejectedValueOnce(thrown(() => redirect('/masuk/gagal?alasan=setelan')));
    const r = await get();
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ code: 'SESSION_CHECK', message: 'Sesi tidak bisa diperiksa sekarang. Coba lagi.' });
    access.mockResolvedValue({ kind: 'unavailable' });
    const a = await get();
    expect(a.status).toBe(503);
    expect((await a.json()).code).toBe('ACCESS');
    expect(db.videoAudio.findFirst).not.toHaveBeenCalled();
  });

  it('plays a kept narration of this post to anyone who may read it, with ranges', async () => {
    db.videoAudio.findFirst.mockResolvedValue({ id: A });
    await mkdir(path.join(dir, C, 'audio'), { recursive: true });
    await writeFile(path.join(dir, C, 'audio', `${A}.mp3`), Buffer.from('ID3456789'));
    const r = await get('bytes=0-2');
    expect(r.status).toBe(206);
    expect(r.headers.get('content-type')).toBe('audio/mpeg');
    expect(r.headers.get('content-range')).toBe('bytes 0-2/9');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('content-disposition')).toBe('inline');
    expect(await r.text()).toBe('ID3');
    expect(db.videoAudio.findFirst).toHaveBeenCalledWith({ where: { id: A, contentId: C, purgedAt: null, content: { format: 'VIDEO' } }, select: { id: true } });
    // Upper-case ids name the same file.
    const whole = await get(undefined, C.toUpperCase(), A.toUpperCase());
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe('ID3456789');
  });

  it('is 404 for ids that are not uuids (nothing read), a narration that is not kept here, and a file gone from the volume', async () => {
    expect((await get(undefined, '../x', A)).status).toBe(404);
    expect((await get(undefined, C, 'x.mp3')).status).toBe(404);
    expect(db.videoAudio.findFirst).not.toHaveBeenCalled();
    db.videoAudio.findFirst.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    db.videoAudio.findFirst.mockResolvedValue({ id: A });
    const r = await get();
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ code: 'NOT_FOUND', message: 'Narasi tidak ditemukan.' });
    // A folder where the file should be is no file either.
    await mkdir(path.join(dir, C, 'audio', `${A}.mp3`), { recursive: true });
    expect((await get()).status).toBe(404);
  });
});
