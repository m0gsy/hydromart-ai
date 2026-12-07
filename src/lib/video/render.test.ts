import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18d: the parts of "Buat video" that need no database (the queue itself is proven on Postgres in
// test/db/ai18d-render.db.test.ts): the page token, the job the worker gets (render/fixtures/job.json is the contract V4's
// worker checks too), how the worker's answer is read, and the refusals made before anything is read.
const sendAlarm = vi.hoisted(() => vi.fn<(text: string) => Promise<boolean>>(async () => true));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));

import type { PrismaClient } from '@/generated/prisma/client';
import { AlarmThrottle } from '@/lib/n8n-failure';

import type { Frame } from './frames';
import { postJob, renderJob, renderPageFrame, requestRender, setRenderSwitch, SIZES, tokenMatches, type RenderJob } from './render';

const C = '22222222-2222-4222-8222-222222222222';
const R = '11111111-1111-4111-8111-111111111111';
const A = '33333333-3333-4333-8333-333333333333';
const K = '44444444-4444-4444-8444-444444444444';
const TOKEN = 'fixture-token-for-tests-only-00000000000000';
const who = { sub: '55555555-5555-4555-8555-555555555555', role: 'MARKETING' };
const writer = { read: true, manage: false, stop: false, role: 'MARKETING' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };
const boss = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const ON = { VIDEO_ENABLED: 'true', VIDEO_RENDER_ENABLED: 'true' };

const frame = (n: number, over: Partial<Frame> = {}): Frame => ({ n, name: 'Isi', startSec: 0, endSec: 1, subtitle: `Kalimat ${n}.`, motion: [], aspect: 'VERTICAL', ...over });
const FRAMES: Frame[] = [frame(1, { name: 'Pembuka', clipId: K }), frame(2), frame(3, { name: 'Penutup', closing: true })];
const job = (over: Partial<Parameters<typeof renderJob>[0]> = {}) =>
  renderJob({ renderId: R, contentId: C, aspect: 'VERTICAL', token: TOKEN, audioId: A, frames: FRAMES, clips: new Map([[K, `${C}/clips/${K}.mp4`]]), tempo: 1, starts: [0, 1.5, 3.2], lengthSec: 5, ...over });

describe('tokenMatches', () => {
  const hash = new Uint8Array(createHash('sha256').update(TOKEN).digest());
  it('takes the token whose sha256 is kept, and nothing else', () => {
    expect(tokenMatches(hash, TOKEN)).toBe(true);
    expect(tokenMatches(hash, `${TOKEN.slice(0, -1)}1`)).toBe(false);
    expect(tokenMatches(null, TOKEN)).toBe(false);
    expect(tokenMatches(hash.slice(1), TOKEN)).toBe(false);
    for (const k of ['', TOKEN.slice(1), `${TOKEN}0`, `${TOKEN.slice(1)}=`, `${TOKEN.slice(1)}/`]) expect(tokenMatches(hash, k)).toBe(false);
  });
});

describe('renderJob', () => {
  it('is the job of render/fixtures/job.json (the worker contract) for the same input', () => {
    expect(job()).toEqual(JSON.parse(readFileSync('render/fixtures/job.json', 'utf8')) as RenderJob);
  });

  it('runs the frames back to back from 0 to the end, the opening and the closing frame moving', () => {
    const j = job();
    expect(j.frames.map((f) => [f.startSec, f.endSec])).toEqual([[0, 1.5], [1.5, 3.2], [3.2, 5]]);
    expect(j.frames.map((f) => f.animated)).toEqual([true, false, true]);
    // Only the first frame of "Pembuka" moves; a frame named otherwise first does not.
    const two = job({ frames: [frame(1, { name: 'Pembuka' }), frame(2, { name: 'Pembuka' }), frame(3)], clips: new Map() });
    expect(two.frames.map((f) => f.animated)).toEqual([true, false, false]);
    expect(job({ frames: [frame(1, { name: 'Penutup', closing: true })], starts: [0], clips: new Map() }).frames).toEqual([{ n: 1, startSec: 0, endSec: 5, clip: null, animated: true }]);
  });

  it('takes the size of the aspect, and a clip only from the files found', () => {
    expect(job({ aspect: 'WIDE' })).toMatchObject(SIZES.WIDE);
    expect(SIZES).toEqual({ VERTICAL: { width: 1080, height: 1920 }, WIDE: { width: 1920, height: 1080 }, SQUARE: { width: 1080, height: 1080 } });
    expect(job({ clips: new Map() }).frames[0]!.clip).toBeNull();
  });
});

describe('postJob', () => {
  const env = { RENDER_URL: 'http://render:3100', RENDER_TOKEN: 'r'.repeat(40) };
  let throttle: AlarmThrottle;
  beforeEach(() => {
    throttle = new AlarmThrottle(3_600_000);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());
  const worker = (res: Response | Error) => vi.fn<(url: unknown, init?: RequestInit) => Promise<Response>>(async () => (res instanceof Error ? Promise.reject(res) : res));

  it('posts the job to <RENDER_URL>/render with the token, refusing redirects, and reads a finished video', async () => {
    const fetchImpl = worker(Response.json({ ok: true, bytes: 1234, durationMs: 5000 }));
    expect(await postJob(job(), { ...env, RENDER_URL: ' http://render:3100/ ' }, fetchImpl as unknown as typeof fetch, throttle)).toEqual({ kind: 'done', bytes: 1234, durationMs: 5000 });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe('http://render:3100/render');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${env.RENDER_TOKEN}`, 'content-type': 'application/json' } });
    expect(JSON.parse(String(init!.body))).toEqual(job());
    expect(init!.signal).toBeInstanceOf(AbortSignal);
  });

  it('reads 409 as busy, and a worker code it knows as that code', async () => {
    expect(await postJob(job(), env, worker(new Response('busy', { status: 409 })) as unknown as typeof fetch, throttle)).toEqual({ kind: 'busy' });
    for (const code of ['CLIP_BAD', 'CLIP_MISSING', 'RENDER_FAILED']) {
      expect(await postJob(job(), env, worker(Response.json({ ok: false, code }, { status: 422 })) as unknown as typeof fetch, throttle)).toEqual({ kind: 'failed', code });
    }
    expect(sendAlarm).not.toHaveBeenCalled();
  });

  it('reads anything else as RENDER_FAILED: an unknown code, an ok without a size, a body that is not JSON', async () => {
    for (const res of [
      Response.json({ ok: false, code: 'DROP TABLE' }, { status: 500 }),
      Response.json({ ok: false, code: 'TTS_CAP' }, { status: 422 }),
      Response.json({ ok: true, bytes: 0, durationMs: 5000 }),
      Response.json({ ok: true, bytes: 12.5, durationMs: 5000 }),
      Response.json({ ok: true, bytes: 10 }),
      Response.json({ ok: 'true', bytes: 10, durationMs: 5000 }),
      new Response('<html>', { status: 200 }),
      Response.json({ ok: true, bytes: 10, durationMs: 5000 }, { status: 500 }),
    ]) {
      expect(await postJob(job(), env, worker(res) as unknown as typeof fetch, throttle)).toEqual({ kind: 'failed', code: 'RENDER_FAILED' });
    }
    expect(sendAlarm).not.toHaveBeenCalled();
  });

  it('tells on-call once an hour about a refused token and a worker it cannot reach, not about a slow one', async () => {
    expect(await postJob(job(), env, worker(new Response('', { status: 401 })) as unknown as typeof fetch, throttle)).toEqual({ kind: 'failed', code: 'RENDER_FAILED' });
    await postJob(job(), env, worker(new Response('', { status: 403 })) as unknown as typeof fetch, throttle);
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    expect(sendAlarm.mock.calls[0]![0]).toMatch(/refused the token \(401\)/);
    await postJob(job(), env, worker(Object.assign(new Error('x'), { name: 'TypeError' })) as unknown as typeof fetch, throttle);
    expect(sendAlarm.mock.calls.at(-1)![0]).toBe('video: the render worker could not be reached (TypeError)');
    await postJob(job(), env, worker(Object.assign(new Error('x'), { name: 'TimeoutError' })) as unknown as typeof fetch, throttle);
    expect(sendAlarm).toHaveBeenCalledTimes(2);
    sendAlarm.mockClear();
  });

  it('sends nothing without RENDER_URL (or one that is not http) or RENDER_TOKEN, and says so', async () => {
    for (const bad of [{ RENDER_URL: '' }, { RENDER_URL: 'file:///etc/passwd' }, { RENDER_URL: 'not a url' }, { RENDER_TOKEN: ' ' }]) {
      const fetchImpl = worker(Response.json({ ok: true, bytes: 1, durationMs: 1 }));
      expect(await postJob(job(), { ...env, ...bad }, fetchImpl as unknown as typeof fetch, new AlarmThrottle(3_600_000))).toEqual({ kind: 'failed', code: 'RENDER_FAILED' });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
    expect(sendAlarm.mock.calls[0]![0]).toBe('video: RENDER_URL or RENDER_TOKEN is not set, so no video is made');
    sendAlarm.mockClear();
  });
});

describe('refusals made before anything is read', () => {
  afterEach(() => vi.unstubAllEnvs());
  const none = {} as unknown as PrismaClient;

  it('"Buat video": a writer only, while render is on, of a post id; the switch read next', async () => {
    expect(await requestRender(none, who, finance, C, ON)).toEqual({ ok: false, error: 'NOT_RENDERER' });
    expect(await requestRender(none, who, writer, C, { VIDEO_ENABLED: 'true' })).toEqual({ ok: false, error: 'NOT_RENDERER' });
    expect(await requestRender(none, who, writer, '../x', ON)).toEqual({ ok: false, error: 'NO_ITEM' });
    const db = { killSwitch: { count: vi.fn(async () => 1) }, $transaction: vi.fn() } as unknown as PrismaClient & { $transaction: ReturnType<typeof vi.fn> };
    expect(await requestRender(db, who, writer, C, ON)).toEqual({ ok: false, error: 'SWITCHED_OFF' });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('the switch: manage users only, while render is on, with a reason of 1 to 500 characters', async () => {
    for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
    expect(await setRenderSwitch(none, who, writer, true, 'rusak')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setRenderSwitch(none, who, boss, true, '   ')).toEqual({ ok: false, error: 'REASON_REQUIRED' });
    expect(await setRenderSwitch(none, who, boss, false, 'x'.repeat(501))).toEqual({ ok: false, error: 'REASON_REQUIRED' });
    vi.stubEnv('VIDEO_RENDER_ENABLED', '');
    expect(await setRenderSwitch(none, who, boss, true, 'rusak')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
  });

  it('the render page: a render id, a frame number 1 to 999 and a token of the right shape, else nothing is read', async () => {
    for (const [id, n, k] of [
      ['x', '1', TOKEN],
      [R, '0', TOKEN],
      [R, '01', TOKEN],
      [R, '1000', TOKEN],
      [R, '1.5', TOKEN],
      [R, '1', ''],
      [R, '1', TOKEN.slice(1)],
      [R, '1', `${TOKEN.slice(1)}%`],
    ] as const) {
      expect(await renderPageFrame(none, id, n, k)).toBeNull();
    }
  });
});
