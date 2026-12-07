import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { redirect } from 'next/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18d: the made video for the player and "Unduh MP4": the switches first (nothing read while off), the session, the access
// asked again; inline to any reader of the post, as a download only to a writer of an approved or published post; only the
// newest finished video of its aspect.
const session = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', () => ({ requireSession: (...a: unknown[]) => session(...a) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const db = vi.hoisted(() => ({ videoRender: { findFirst: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: db }));

import { GET } from './[renderId]/route';

const C = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
const R = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const OWN = 'https://ai.example.test';
const finance = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };
const marketing = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' };
const get = (o: { range?: string; id?: string; renderId?: string; q?: string } = {}) => {
  const { id = C, renderId = R } = o;
  return GET(new Request(`${OWN}/api/video/${id}/renders/${renderId}${o.q ?? ''}`, { headers: o.range ? { range: o.range } : {} }), { params: Promise.resolve({ id, renderId }) });
};
const done = (status = 'DRAFT', trackingCode = 'v-1a2b3c', aspect = 'VERTICAL') => ({ aspect, content: { status, videoAsset: { trackingCode } } });
/** The render asked for (`row`, by its id), and the newest finished one of its aspect (`newest`, by created_at then id). */
let row: unknown = null;
let newest: unknown = { id: R };
const rows = (r: unknown, n: unknown = { id: R }) => {
  row = r;
  newest = n;
};
const thrown = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('nothing thrown');
};

let dir = '';
const put = async (bytes = 'MP4BYTES12') => {
  await mkdir(path.join(dir, C, 'renders'), { recursive: true });
  await writeFile(path.join(dir, C, 'renders', `${R}.mp4`), Buffer.from(bytes));
};
beforeEach(async () => {
  vi.clearAllMocks();
  dir = await mkdtemp(path.join(tmpdir(), 'ai18d-route-'));
  vi.stubEnv('VIDEO_ENABLED', 'true');
  vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
  vi.stubEnv('VIDEO_DATA_DIR', dir);
  session.mockResolvedValue({ sub: '00000000-0000-4000-8000-0000000000e1', role: 'FINANCE', token: 'jwt' });
  access.mockResolvedValue(finance);
  rows(null);
  db.videoRender.findFirst.mockImplementation(async (q: { orderBy?: unknown }) => (q.orderBy ? newest : row));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe('GET /api/video/<post>/renders/<render>', () => {
  it.each(['VIDEO_RENDER_ENABLED', 'VIDEO_ENABLED'])('is 404 with %s blank, before the session is read', async (key) => {
    vi.stubEnv(key, '');
    expect((await get()).status).toBe(404);
    expect(session).not.toHaveBeenCalled();
  });

  it('answers 401 without a session, 403 without access and 503 when either cannot be checked, reading nothing', async () => {
    session.mockRejectedValueOnce(thrown(() => redirect(`/masuk?${new URLSearchParams({ next: `/video/${C}` })}`)));
    expect((await get()).status).toBe(401);
    access.mockResolvedValueOnce({ kind: 'none' });
    expect((await get()).status).toBe(403);
    access.mockResolvedValueOnce({ kind: 'unavailable' });
    expect((await get()).status).toBe(503);
    expect(db.videoRender.findFirst).not.toHaveBeenCalled();
  });

  it('plays a finished, kept video of this post inline to any reader, with ranges', async () => {
    rows(done());
    await put();
    const r = await get({ range: 'bytes=0-2' });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-type')).toBe('video/mp4');
    expect(r.headers.get('content-range')).toBe('bytes 0-2/10');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('content-disposition')).toBe('inline');
    expect(await r.text()).toBe('MP4');
    expect(db.videoRender.findFirst).toHaveBeenCalledWith({
      where: { id: R, contentId: C, status: 'DONE', purgedAt: null, content: { format: 'VIDEO' } },
      select: { aspect: true, content: { select: { status: true, videoAsset: { select: { trackingCode: true } } } } },
    });
    expect(db.videoRender.findFirst).toHaveBeenCalledWith({
      where: { contentId: C, aspect: 'VERTICAL', status: 'DONE', purgedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    // Upper-case ids name the same row and file.
    const whole = await get({ id: C.toUpperCase(), renderId: R.toUpperCase() });
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe('MP4BYTES12');
    expect(db.videoRender.findFirst.mock.calls.at(-2)![0].where).toMatchObject({ id: R, contentId: C });
  });

  it('downloads as hydromart-<code>-<aspect>.mp4 for a writer once the post is approved or published', async () => {
    access.mockResolvedValue(marketing);
    await put();
    for (const [status, aspect] of [['APPROVED', 'VERTICAL'], ['TAYANG', 'WIDE']] as const) {
      rows(done(status, 'v-1a2b3c', aspect));
      const r = await get({ q: '?download=1' });
      expect(r.status).toBe(200);
      expect(r.headers.get('content-disposition')).toBe(`attachment; filename="hydromart-v-1a2b3c-${aspect.toLowerCase()}.mp4"`);
    }
    // A code that is not a plain code never reaches the header.
    rows(done('APPROVED', 'v-1"; x=y'));
    expect((await get({ q: '?download=1' })).headers.get('content-disposition')).toBe('attachment; filename="hydromart-video-vertical.mp4"');
  });

  it('refuses the download to a reader, and to a writer before approval, while the player still plays', async () => {
    await put();
    rows(done('APPROVED'));
    const reader = await get({ q: '?download=1' });
    expect(reader.status).toBe(403);
    expect(await reader.json()).toEqual({ code: 'NOT_ALLOWED', message: 'Unduh MP4 hanya untuk penulis, setelah naskah disetujui.' });
    access.mockResolvedValue(marketing);
    for (const status of ['DRAFT', 'PENDING', 'REJECTED', 'REVISI']) {
      rows(done(status));
      expect((await get({ q: '?download=1' })).status).toBe(403);
    }
    rows(done('PENDING'));
    expect((await get({ q: '?download=0' })).headers.get('content-disposition')).toBe('inline');
  });

  it('is 404 for ids that are not uuids (nothing read), a render that is not a finished one of this post, and a file gone', async () => {
    expect((await get({ id: '../x' })).status).toBe(404);
    expect((await get({ renderId: 'x.mp4' })).status).toBe(404);
    expect(db.videoRender.findFirst).not.toHaveBeenCalled();
    rows(null);
    expect((await get()).status).toBe(404);
    rows(done());
    const r = await get();
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ code: 'NOT_FOUND', message: 'Video tidak ditemukan.' });
    await mkdir(path.join(dir, C, 'renders', `${R}.mp4`), { recursive: true });
    expect((await get()).status).toBe(404);
  });

  it('is 404 for a video a newer one of its aspect replaced, to the player and the download alike (owner, 7 Dec)', async () => {
    access.mockResolvedValue(marketing);
    await put();
    for (const q of ['', '?download=1']) {
      rows(done('APPROVED'), { id: '7e6d5c4b-3a29-4180-9f7e-6d5c4b3a2918' });
      const r = await get({ q });
      expect(r.status).toBe(404);
      expect(await r.json()).toEqual({ code: 'NOT_FOUND', message: 'Video tidak ditemukan.' });
      rows(done('APPROVED'), null);
      expect((await get({ q })).status).toBe(404);
    }
    rows(done('APPROVED'));
    expect((await get({ q: '?download=1' })).status).toBe(200);
  });
});
