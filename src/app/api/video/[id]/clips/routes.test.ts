import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { redirect } from 'next/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18b: the three clip routes in front of src/lib/video/clips.ts: the switches first (nothing read while off), the page's own
// origin for a write, the session, the access asked again, then the call; the chunk size is cut before any database work.
const session = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', () => ({ requireSession: (...a: unknown[]) => session(...a) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const clips = vi.hoisted(() => ({ beginClip: vi.fn(), appendChunk: vi.fn(), clipStatus: vi.fn() }));
vi.mock('@/lib/video/clips', async (orig) => ({ ...(await orig<typeof import('@/lib/video/clips')>()), ...clips }));
const db = vi.hoisted(() => ({ videoClip: { findFirst: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: db }));

import { CHUNK_BYTES } from '@/lib/video/clip-rules';
import { CLIP_ERROR, type ClipCode } from '@/lib/video/clips';

import { POST } from './route';
import { GET as FILE, PUT } from './[clipId]/route';
import { GET as STATUS } from './[clipId]/status/route';

const C = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
const K = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ME = { sub: '00000000-0000-4000-8000-0000000000e1', role: 'MARKETING' };
const OWN = 'https://ai.example.test';
const marketing = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' };
const finance = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };

const post = (body: unknown, origin: string | null = OWN) =>
  POST(new Request(`${OWN}/api/video/${C}/clips`, { method: 'POST', headers: { ...(origin ? { origin } : {}), 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }), { params: Promise.resolve({ id: C }) });
const put = (data: Uint8Array<ArrayBuffer>, offset = '0', origin: string | null = OWN) =>
  PUT(new Request(`${OWN}/api/video/${C}/clips/${K}?offset=${offset}`, { method: 'PUT', headers: origin ? { origin } : {}, body: data }), { params: Promise.resolve({ id: C, clipId: K }) });
const file = (range?: string) => FILE(new Request(`${OWN}/api/video/${C}/clips/${K}`, { headers: range ? { range } : {} }), { params: Promise.resolve({ id: C, clipId: K }) });
/** What `fn` throws: next/navigation's redirect throws its own error, digest and all. */
const thrown = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('nothing thrown');
};
const status = () => STATUS(new Request(`${OWN}/api/video/${C}/clips/${K}/status`), { params: Promise.resolve({ id: C, clipId: K }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('VIDEO_ENABLED', 'true');
  vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
  vi.stubEnv('AI_WEB_URL', `${OWN}/`);
  vi.stubEnv('HYDROMART_WEB_URL', 'https://web.example.test');
  vi.stubEnv('HYDROMART_API_URL', 'https://api.example.test');
  session.mockResolvedValue({ sub: ME.sub, role: 'MARKETING', token: 'jwt' });
  access.mockResolvedValue(marketing);
});
afterEach(() => vi.unstubAllEnvs());

describe('every clip route', () => {
  it.each([
    ['VIDEO_RENDER_ENABLED blank', 'VIDEO_RENDER_ENABLED'],
    ['VIDEO_ENABLED blank', 'VIDEO_ENABLED'],
  ])('is 404 with %s, before the session is read', async (_n, key) => {
    vi.stubEnv(key, '');
    for (const r of [await post({}), await put(new Uint8Array(4)), await file(), await status()]) expect(r.status).toBe(404);
    expect(session).not.toHaveBeenCalled();
  });

  it('answers 401 without a session (the helper redirects to the sign-in round by throwing), 503 when access cannot be read, 403 without access', async () => {
    session.mockRejectedValue(thrown(() => redirect(`/masuk?${new URLSearchParams({ next: `/video/${C}` })}`)));
    for (const r of [await post({}), await put(new Uint8Array(4)), await file(), await status()]) {
      expect(r.status).toBe(401);
      expect((await r.json()).code).toBe('SESSION');
    }
    session.mockResolvedValue({ sub: 'x', role: 'MARKETING', token: 'jwt' });
    access.mockResolvedValue({ kind: 'unavailable' });
    expect((await put(new Uint8Array(4))).status).toBe(503);
    access.mockResolvedValue({ kind: 'none' });
    expect((await status()).status).toBe(403);
    expect(clips.beginClip).not.toHaveBeenCalled();
  });

  it('answers 503 when the session cannot be checked (no keys, no setup), and lets any other failure through', async () => {
    for (const to of [`/masuk/gagal?alasan=mati&next=%2Fvideo%2F${C}`, '/masuk/gagal?alasan=setelan']) {
      session.mockRejectedValueOnce(thrown(() => redirect(to)));
      const r = await put(new Uint8Array(4));
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ code: 'SESSION_CHECK', message: 'Sesi tidak bisa diperiksa sekarang. Coba lagi.' });
    }
    session.mockRejectedValueOnce(Object.assign(new Error('cookies unavailable'), { digest: 'NEXT_NOT_FOUND' }));
    await expect(status()).rejects.toThrow('cookies unavailable');
    expect(access).not.toHaveBeenCalled();
  });
});

describe('POST /api/video/<post>/clips', () => {
  it('refuses another origin, or none, before the session is read', async () => {
    expect((await post({ attest: true }, 'https://elsewhere.example')).status).toBe(403);
    expect((await post({ attest: true }, null)).status).toBe(403);
    expect((await post({ attest: true }, 'http://ai.example.test')).status).toBe(403);
    expect(session).not.toHaveBeenCalled();
  });
  it('refuses a person who may read but not write (Finance)', async () => {
    access.mockResolvedValue(finance);
    expect((await post({ attest: true })).status).toBe(403);
    expect(clips.beginClip).not.toHaveBeenCalled();
  });
  it('hands the fields to beginClip and answers 201 with the id', async () => {
    clips.beginClip.mockResolvedValue({ ok: true, id: K });
    const r = await post({ name: 'a.mp4', size: 10, type: 'video/mp4', attest: true });
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ id: K });
    expect(clips.beginClip).toHaveBeenCalledWith(db, ME, C, { name: 'a.mp4', size: 10, type: 'video/mp4', attest: true });
  });
  it('passes an unreadable body as no fields, and answers a refusal with its code and words', async () => {
    clips.beginClip.mockResolvedValue({ ok: false, status: 400, code: 'NO_ATTEST' });
    const r = await post('{not json');
    expect(clips.beginClip.mock.calls[0]![3]).toEqual({});
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ code: 'NO_ATTEST', message: expect.stringContaining('Centang') });
  });
  it.each<[ClipCode, number]>([
    ['NOT_FOUND', 404],
    ['WRONG_STATE', 409],
    ['BAD_TYPE', 415],
    ['BAD_SIZE', 413],
    ['BAD_NAME', 400],
    ['QUOTA', 507],
    ['DISK', 507],
    ['TOO_MANY', 429],
  ])('answers %s with status %i, the code and its words', async (code, s) => {
    clips.beginClip.mockResolvedValue({ ok: false, status: s, code });
    const r = await post({ attest: true });
    expect(r.status).toBe(s);
    expect(await r.json()).toEqual({ code, message: CLIP_ERROR[code] });
  });
  it('passes a JSON array or a bare value as no fields', async () => {
    clips.beginClip.mockResolvedValue({ ok: false, status: 400, code: 'NO_ATTEST' });
    await post([{ attest: true }]);
    await post('true');
    expect(clips.beginClip.mock.calls.map((c) => c[3])).toEqual([{}, {}]);
  });
});

describe('PUT /api/video/<post>/clips/<clip>?offset=N', () => {
  it('refuses another origin before the session is read', async () => {
    expect((await put(new Uint8Array(4), '0', 'https://elsewhere.example')).status).toBe(403);
    expect(session).not.toHaveBeenCalled();
  });
  it('refuses a chunk over 8 MiB (413) or an empty one (400) without touching the database', async () => {
    for (const [data, s] of [[new Uint8Array(CHUNK_BYTES + 1), 413], [new Uint8Array(0), 400]] as const) {
      const r = await put(data);
      expect(r.status).toBe(s);
      expect(await r.json()).toEqual({ code: 'BAD_CHUNK', message: CLIP_ERROR.BAD_CHUNK });
    }
    expect(clips.appendChunk).not.toHaveBeenCalled();
  });
  it('refuses a person who may read but not write (Finance)', async () => {
    access.mockResolvedValue(finance);
    expect((await put(new Uint8Array(4))).status).toBe(403);
    expect(clips.appendChunk).not.toHaveBeenCalled();
  });
  it('passes who sends it, the offset and the bytes, and answers where the upload stands', async () => {
    clips.appendChunk.mockResolvedValue({ ok: true, status: 'UPLOADING', bytes: CHUNK_BYTES });
    const r = await put(new Uint8Array(CHUNK_BYTES), '0');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: 'UPLOADING', bytes: CHUNK_BYTES });
    const [d, who, content, clip, offset, chunk] = clips.appendChunk.mock.calls[0]!;
    expect([d, who, content, clip, offset, (chunk as Uint8Array).byteLength]).toEqual([db, ME, C, K, '0', CHUNK_BYTES]);
  });
  it('passes a missing offset as null, for the library to refuse', async () => {
    clips.appendChunk.mockResolvedValue({ ok: false, status: 400, code: 'BAD_OFFSET' });
    const r = await PUT(new Request(`${OWN}/api/video/${C}/clips/${K}`, { method: 'PUT', headers: { origin: OWN }, body: new Uint8Array(4) }), { params: Promise.resolve({ id: C, clipId: K }) });
    expect(clips.appendChunk.mock.calls[0]![4]).toBeNull();
    expect(r.status).toBe(400);
  });
  it.each<[ClipCode, number, number | undefined]>([
    ['OFFSET', 409, 4096],
    ['DONE', 409, 20],
    ['NOT_FOUND', 404, undefined],
    ['WRONG_STATE', 409, undefined],
    ['BAD_OFFSET', 400, undefined],
    ['OVERRUN', 400, undefined],
    ['NOT_VIDEO', 415, undefined],
    ['DISK', 507, undefined],
  ])('answers %s with status %i, the code, its words and the place to resume from (%s)', async (code, s, bytes) => {
    clips.appendChunk.mockResolvedValue({ ok: false, status: s, code, ...(bytes === undefined ? {} : { bytes }) });
    const r = await put(new Uint8Array(4), '8');
    expect(r.status).toBe(s);
    expect(await r.json()).toEqual({ code, message: CLIP_ERROR[code], ...(bytes === undefined ? {} : { bytes }) });
  });
});

describe('GET /api/video/<post>/clips/<clip>/status', () => {
  it('is a writer’s call, without an origin check (a GET carries none), asked for the caller', async () => {
    clips.clipStatus.mockResolvedValue({ ok: true, status: 'UPLOADING', bytes: 8, declaredBytes: 20 });
    const r = await status();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: 'UPLOADING', bytes: 8, declaredBytes: 20 });
    expect(clips.clipStatus).toHaveBeenCalledWith(db, ME, C, K);
    access.mockResolvedValue(finance);
    expect((await status()).status).toBe(403);
  });
  it('answers an upload that is not the caller’s, or gone, as 404 with its words', async () => {
    clips.clipStatus.mockResolvedValue({ ok: false, status: 404, code: 'NOT_FOUND' });
    const r = await status();
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ code: 'NOT_FOUND', message: CLIP_ERROR.NOT_FOUND });
  });
});

describe('GET /api/video/<post>/clips/<clip> (the player)', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ai18b-route-'));
    vi.stubEnv('VIDEO_DATA_DIR', dir);
  });
  afterEach(async () => rm(dir, { recursive: true, force: true }));

  it('serves a READY clip of this post to anyone who may read, with ranges', async () => {
    access.mockResolvedValue(finance);
    db.videoClip.findFirst.mockResolvedValue({ ext: 'mov' });
    await mkdir(path.join(dir, C, 'clips'), { recursive: true });
    await writeFile(path.join(dir, C, 'clips', `${K}.mov`), Buffer.from('0123456789'));
    const r = await file('bytes=0-3');
    expect(r.status).toBe(206);
    expect(r.headers.get('content-type')).toBe('video/quicktime');
    expect(r.headers.get('content-range')).toBe('bytes 0-3/10');
    expect(await r.text()).toBe('0123');
    expect(db.videoClip.findFirst).toHaveBeenCalledWith({ where: { id: K, contentId: C, status: 'READY', purgedAt: null, content: { format: 'VIDEO' } }, select: { ext: true } });
  });
  it('is 404 for a clip that is not READY here, and for a file that is gone from the volume', async () => {
    db.videoClip.findFirst.mockResolvedValue(null);
    expect((await file()).status).toBe(404);
    db.videoClip.findFirst.mockResolvedValue({ ext: 'mp4' });
    expect((await file()).status).toBe(404);
  });
});
