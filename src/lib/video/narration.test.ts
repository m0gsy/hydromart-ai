import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18c: the narration of a post on a fake database, real files in a temporary folder, and a stand-in for ElevenLabs:
// the kept one replays without a call, a new one reserves, speaks, writes the file and keeps the row; a failed call gives
// the characters back; a purged or lost one is made again; two makers at once keep one file; a second press waits for the
// first; nothing is paid while the folder or the disk cannot take the file. And listen ("Dengar narasi").
const sendAlarm = vi.hoisted(() => vi.fn<(text: string) => Promise<boolean>>(async () => true));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));
const cap = vi.hoisted(() => ({ reserveTts: vi.fn(), releaseTts: vi.fn(async () => undefined) }));
vi.mock('./tts-cap', () => cap);
/** The disk as the narration sees it: a write that fails, and the free bytes (null: the real disk's). */
const io = vi.hoisted(() => ({ fail: null as Error | null, free: null as number | null }));
vi.mock('./files', async (orig) => {
  const real = await orig<typeof import('./files')>();
  return {
    ...real,
    diskFree: async (d: string) => io.free ?? real.diskFree(d),
    writeAtomic: async (abs: string, data: Uint8Array) => {
      if (io.fail) {
        await mkdir(path.dirname(abs), { recursive: true });
        await writeFile(real.tmpOf(abs), data.subarray(0, 4)); // half a file left behind, as a full disk does
        throw io.fail;
      }
      return real.writeAtomic(abs, data);
    },
  };
});

import { AlarmThrottle } from '@/lib/n8n-failure';

import { framesFromBody } from './frames';
import { keptNarration, listen, mp3Ms, narrate, textHash } from './narration';

const POST = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
const OLD = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const BODY = 'Selamat datang di depot Hydromart. Air diisi di depan Anda. Datang hari ini.';
const MP3 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 9, 1, 2, 3, 4, 5, 6]);
const timesOf = (text: string) => {
  const characters = Array.from(text);
  return { characters, character_start_times_seconds: characters.map((_, i) => i / 10), character_end_times_seconds: characters.map((_, i) => (i + 1) / 10) };
};

type Row = { id: string; contentId: string; textHash: string; model: string; voiceId: string; purgedAt: Date | null; alignment: unknown; durationMs: number; chars?: number; bytes?: number };
function fakeDb(rows: Row[] = [], content: unknown = null) {
  const audio = [...rows];
  const keyOf = (w: { contentId_textHash_model_voiceId: Pick<Row, 'contentId' | 'textHash' | 'model' | 'voiceId'> }) => w.contentId_textHash_model_voiceId;
  const same = (r: Row, k: Pick<Row, 'contentId' | 'textHash' | 'model' | 'voiceId'>) => r.contentId === k.contentId && r.textHash === k.textHash && r.model === k.model && r.voiceId === k.voiceId;
  const tx = {
    videoAudio: {
      findUnique: vi.fn(async ({ where }: { where: { contentId_textHash_model_voiceId: Row } }) => audio.find((r) => same(r, keyOf(where))) ?? null),
      deleteMany: vi.fn(async ({ where }: { where: { id: string } }) => {
        const at = audio.findIndex((r) => r.id === where.id);
        if (at >= 0) audio.splice(at, 1);
        return { count: at >= 0 ? 1 : 0 };
      }),
      create: vi.fn(async ({ data }: { data: Omit<Row, 'purgedAt' | 'alignment'> & { alignment?: unknown } }) => {
        if (audio.some((r) => same(r, data))) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        audio.push({ purgedAt: null, alignment: null, ...data });
        return data;
      }),
    },
    contentItem: { findUnique: vi.fn(async () => content) },
  };
  return { db: { ...tx, $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)) } as never, audio, tx };
}

/** A fetch standing in for ElevenLabs: the answers in turn; every request kept. */
function vendor(...answers: Response[]) {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const a = answers.shift();
    if (!a) throw new Error('no more answers');
    return a;
  }) as unknown as typeof fetch;
  return { fetchImpl, bodies };
}
const said = (text: string, over: Record<string, unknown> = {}) => Response.json({ audio_base64: MP3.toString('base64'), alignment: timesOf(text), ...over });

let dir = '';
let env: Record<string, string>;
const fileOf = (id: string) => path.join(dir, POST, 'audio', `${id}.mp3`);
const audioFiles = async () => (await readdir(path.join(dir, POST, 'audio')).catch(() => [] as string[])).sort();
const row = (over: Partial<Row> = {}): Row => ({ id: OLD, contentId: POST, textHash: textHash(BODY), model: 'eleven_multilingual_v2', voiceId: 'Zan123', purgedAt: null, alignment: null, durationMs: 4000, ...over });
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'ai18c-narration-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await rm(path.join(dir, POST), { recursive: true, force: true });
  env = { VIDEO_DATA_DIR: dir, VIDEO_ENABLED: 'true', VIDEO_RENDER_ENABLED: 'true', ELEVENLABS_API_KEY: 'sk_test', VIDEO_VOICE_ID: 'Zan123', VIDEO_TTS_MODEL: '', ALERT_WEBHOOK_URL: '' };
  cap.reserveTts.mockImplementation(async (_db: unknown, chars: number) => ({ month: '2026-12', chars }));
  io.fail = null;
  // Plenty free, so no test depends on the disk it runs on; the reserve test sets its own.
  io.free = 100 * 1024 ** 3;
});
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('narrate', () => {
  it('replays the kept narration without a call or a character', async () => {
    await mkdir(path.dirname(fileOf(OLD)), { recursive: true });
    await writeFile(fileOf(OLD), MP3);
    const f = fakeDb([row()]);
    const v = vendor();
    expect(await narrate(f.db, POST, BODY, { env, fetchImpl: v.fetchImpl })).toEqual({ ok: true, audioId: OLD, made: false });
    expect(v.fetchImpl).not.toHaveBeenCalled();
    expect(cap.reserveTts).not.toHaveBeenCalled();
  });

  it('makes a new one: reserves the characters, speaks, writes the file, keeps the row with the timings', async () => {
    const f = fakeDb();
    const v = vendor(said(BODY));
    const r = await narrate(f.db, POST.toUpperCase(), BODY, { env, fetchImpl: v.fetchImpl });
    if (!r.ok) throw new Error(r.code);
    expect(r.made).toBe(true);
    expect(cap.reserveTts).toHaveBeenCalledWith(f.db, BODY.length);
    expect(cap.releaseTts).not.toHaveBeenCalled();
    expect(v.bodies[0]).toMatchObject({ text: BODY, model_id: 'eleven_multilingual_v2' });
    expect(await readFile(fileOf(r.audioId))).toEqual(MP3);
    expect(await audioFiles()).toEqual([`${r.audioId}.mp3`]);
    expect(f.audio).toEqual([
      { id: r.audioId, contentId: POST, textHash: textHash(BODY), model: 'eleven_multilingual_v2', voiceId: 'Zan123', chars: BODY.length, bytes: MP3.length, durationMs: mp3Ms(MP3.length), alignment: timesOf(BODY), purgedAt: null },
    ]);
    // And it is kept now.
    expect(await keptNarration(f.db, POST, BODY, env)).toEqual({ id: r.audioId, alignment: timesOf(BODY), durationMs: mp3Ms(MP3.length) });
  });

  it('keeps no timings that belong to another text, and says so in the log', async () => {
    const log = quiet();
    const f = fakeDb();
    const r = await narrate(f.db, POST, BODY, { env, fetchImpl: vendor(said(BODY, { alignment: timesOf('Teks lain.') })).fetchImpl });
    expect(r.ok).toBe(true);
    expect(f.audio[0]!.alignment).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('do not match the text'));
  });

  it('gives the characters back when ElevenLabs makes nothing, and keeps nothing', async () => {
    quiet();
    const f = fakeDb();
    for (const [status, code] of [
      [401, 'TTS_AUTH'],
      [404, 'TTS_VOICE_GONE'],
      [500, 'TTS_FAILED'],
    ] as const) {
      const r = await narrate(f.db, POST, BODY, { env, fetchImpl: vendor(new Response('{}', { status })).fetchImpl, alarms: new AlarmThrottle() });
      expect(r).toEqual({ ok: false, code });
      expect(cap.releaseTts).toHaveBeenLastCalledWith(f.db, { month: '2026-12', chars: BODY.length });
    }
    expect(cap.releaseTts).toHaveBeenCalledTimes(3);
    expect(f.audio).toEqual([]);
    expect(await audioFiles()).toEqual([]);
  });

  it('answers TTS_CAP without a call when the characters do not fit', async () => {
    cap.reserveTts.mockResolvedValueOnce(null);
    const v = vendor(said(BODY));
    expect(await narrate(fakeDb().db, POST, BODY, { env, fetchImpl: v.fetchImpl })).toEqual({ ok: false, code: 'TTS_CAP' });
    expect(v.fetchImpl).not.toHaveBeenCalled();
    expect(cap.releaseTts).not.toHaveBeenCalled();
  });

  it('without a key: TTS_AUTH and an alarm, nothing reserved; a kept narration still plays', async () => {
    const v = vendor(said(BODY));
    expect(await narrate(fakeDb().db, POST, BODY, { env: { ...env, ELEVENLABS_API_KEY: ' ' }, fetchImpl: v.fetchImpl, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_AUTH' });
    expect(sendAlarm).toHaveBeenCalledWith('ELEVENLABS_API_KEY is not set, so no narration is made');
    expect(cap.reserveTts).not.toHaveBeenCalled();
    await mkdir(path.dirname(fileOf(OLD)), { recursive: true });
    await writeFile(fileOf(OLD), MP3);
    expect(await narrate(fakeDb([row()]).db, POST, BODY, { env: { ...env, ELEVENLABS_API_KEY: '' }, fetchImpl: v.fetchImpl })).toEqual({ ok: true, audioId: OLD, made: false });
    expect(v.fetchImpl).not.toHaveBeenCalled();
  });

  it('without a voice: TTS_VOICE_GONE and an alarm; with a model id of another shape: TTS_FAILED and an alarm', async () => {
    const f = fakeDb();
    const alarms = new AlarmThrottle();
    expect(await narrate(f.db, POST, BODY, { env: { ...env, VIDEO_VOICE_ID: '' }, alarms })).toEqual({ ok: false, code: 'TTS_VOICE_GONE' });
    expect(sendAlarm).toHaveBeenLastCalledWith('VIDEO_VOICE_ID is not set to a voice id, so no narration is made');
    expect(await narrate(f.db, POST, BODY, { env: { ...env, VIDEO_TTS_MODEL: 'Eleven V3' }, alarms })).toEqual({ ok: false, code: 'TTS_FAILED' });
    expect(sendAlarm).toHaveBeenLastCalledWith('VIDEO_TTS_MODEL is not a model id, so no narration is made');
    expect(f.tx.videoAudio.findUnique).not.toHaveBeenCalled();
    expect(cap.reserveTts).not.toHaveBeenCalled();
  });

  it('makes a purged narration again under a new id, in place of its row', async () => {
    const f = fakeDb([row({ purgedAt: new Date('2026-12-01T00:00:00Z') })]);
    const r = await narrate(f.db, POST, BODY, { env, fetchImpl: vendor(said(BODY)).fetchImpl });
    if (!r.ok) throw new Error(r.code);
    expect(r).toMatchObject({ made: true });
    expect(r.audioId).not.toBe(OLD);
    expect(f.audio.map((a) => [a.id, a.purgedAt])).toEqual([[r.audioId, null]]);
    expect(await audioFiles()).toEqual([`${r.audioId}.mp3`]);
  });

  it('makes a narration whose file was lost again, in place of its row', async () => {
    const f = fakeDb([row()]);
    const r = await narrate(f.db, POST, BODY, { env, fetchImpl: vendor(said(BODY)).fetchImpl });
    expect(r.ok && r.audioId !== OLD && r.made).toBe(true);
    expect(f.audio).toHaveLength(1);
    expect(f.tx.videoAudio.deleteMany).toHaveBeenCalledWith({ where: { id: OLD } });
  });

  it('keeps the other maker’s narration when it landed first, and drops its own file', async () => {
    const f = fakeDb();
    // Not kept when this call looked; kept (with its file) by the time it writes its row.
    f.tx.videoAudio.findUnique.mockResolvedValueOnce(null);
    await mkdir(path.dirname(fileOf(OLD)), { recursive: true });
    await writeFile(fileOf(OLD), MP3);
    f.audio.push(row());
    const r = await narrate(f.db, POST, BODY, { env, fetchImpl: vendor(said(BODY)).fetchImpl });
    expect(r).toEqual({ ok: true, audioId: OLD, made: false });
    expect(await audioFiles()).toEqual([`${OLD}.mp3`]);
    expect(f.tx.videoAudio.create).not.toHaveBeenCalled();
  });

  it('on a unique clash at the insert, answers with the row that won and drops its own file', async () => {
    const f = fakeDb();
    const won = row({ id: 'c0ffee00-0000-4000-8000-000000000001' });
    f.tx.videoAudio.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    f.tx.videoAudio.create.mockImplementationOnce(async () => {
      f.audio.push(won);
      throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    });
    const r = await narrate(f.db, POST, BODY, { env, fetchImpl: vendor(said(BODY)).fetchImpl });
    expect(r).toEqual({ ok: true, audioId: won.id, made: false });
    expect(await audioFiles()).toEqual([]);
  });

  it('passes on any other database error, its file removed', async () => {
    const f = fakeDb();
    f.tx.videoAudio.create.mockRejectedValueOnce(Object.assign(new Error('boom'), { code: 'P1001' }));
    await expect(narrate(f.db, POST, BODY, { env, fetchImpl: vendor(said(BODY)).fetchImpl })).rejects.toThrow('boom');
    expect(await audioFiles()).toEqual([]);
    // ElevenLabs already made it: the characters stay spent (kept by design; keeping the file would need a sweep of its own).
    expect(cap.releaseTts).not.toHaveBeenCalled();
  });

  it('answers DISK when the file cannot be written after the call, keeps the characters (ElevenLabs made it), and leaves no half file', async () => {
    const log = quiet();
    const f = fakeDb();
    for (const code of ['ENOSPC', 'EACCES']) {
      io.fail = Object.assign(new Error(code), { code });
      expect(await narrate(f.db, POST, BODY, { env, fetchImpl: vendor(said(BODY)).fetchImpl })).toEqual({ ok: false, code: 'DISK' });
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining(`the narration file could not be written (${code})`));
    }
    expect(cap.releaseTts).not.toHaveBeenCalled();
    expect(f.audio).toEqual([]);
    expect(await audioFiles()).toEqual([]);
  });

  it('pays nothing while the folder cannot take a file or the disk is under its reserve', async () => {
    const log = quiet();
    const v = vendor(said(BODY), said(BODY));
    // A file where the post's folder should be: the folder cannot be made.
    await writeFile(path.join(dir, POST), 'x');
    expect(await narrate(fakeDb().db, POST, BODY, { env, fetchImpl: v.fetchImpl })).toEqual({ ok: false, code: 'DISK' });
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('the narration folder cannot be written'));
    await rm(path.join(dir, POST), { force: true });
    io.free = 1024 ** 3;
    expect(await narrate(fakeDb().db, POST, BODY, { env, fetchImpl: v.fetchImpl })).toEqual({ ok: false, code: 'DISK' });
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('below the reserve'));
    expect(cap.reserveTts).not.toHaveBeenCalled();
    expect(v.fetchImpl).not.toHaveBeenCalled();
  });

  it('lets a second press of the same narration wait for the first: one call, one payment, one file', async () => {
    const f = fakeDb();
    const v = vendor(said(BODY), said('Teks lain.'));
    const [a, b, other] = await Promise.all([
      narrate(f.db, POST, BODY, { env, fetchImpl: v.fetchImpl }),
      narrate(f.db, POST.toUpperCase(), BODY, { env, fetchImpl: v.fetchImpl }),
      narrate(f.db, POST, 'Teks lain.', { env, fetchImpl: v.fetchImpl }),
    ]);
    if (!a.ok) throw new Error(a.code);
    expect(a.made).toBe(true);
    expect(b).toEqual({ ok: true, audioId: a.audioId, made: false });
    // Another text is another narration: it does not wait.
    expect(other).toMatchObject({ ok: true, made: true });
    expect(v.fetchImpl).toHaveBeenCalledTimes(2);
    expect(cap.reserveTts).toHaveBeenCalledTimes(2);
    expect(f.audio).toHaveLength(2);
    // Once it is made, the next press replays it.
    expect(await narrate(f.db, POST, BODY, { env, fetchImpl: vendor().fetchImpl })).toEqual({ ok: true, audioId: a.audioId, made: false });
  });

  it('answers TTS_FAILED without a call when the cap cannot be read (a queue at its lock, a database away)', async () => {
    const log = quiet();
    cap.reserveTts.mockRejectedValueOnce(Object.assign(new Error('lock timeout'), { code: 'P2010' }));
    const v = vendor(said(BODY));
    expect(await narrate(fakeDb().db, POST, BODY, { env, fetchImpl: v.fetchImpl })).toEqual({ ok: false, code: 'TTS_FAILED' });
    expect(v.fetchImpl).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('tts: the narration cap could not be read (P2010)');
  });

  it("answers with ElevenLabs' refusal even when the characters cannot be given back, and says so", async () => {
    const log = quiet();
    cap.releaseTts.mockRejectedValueOnce(Object.assign(new Error('database away'), { code: 'P1001' }));
    expect(await narrate(fakeDb().db, POST, BODY, { env, fetchImpl: vendor(new Response('{}', { status: 500 })).fetchImpl })).toEqual({ ok: false, code: 'TTS_FAILED' });
    expect(log).toHaveBeenCalledWith(`tts: ${BODY.length} characters of 2026-12 could not be given back (P1001)`);
  });
});

describe('keptNarration, textHash, mp3Ms', () => {
  it('is null without a voice, for a purged row, and for a row whose file is gone', async () => {
    await mkdir(path.dirname(fileOf(OLD)), { recursive: true });
    await writeFile(fileOf(OLD), MP3);
    expect(await keptNarration(fakeDb([row()]).db, POST, BODY, { ...env, VIDEO_VOICE_ID: '' })).toBeNull();
    expect(await keptNarration(fakeDb([row({ purgedAt: new Date() })]).db, POST, BODY, env)).toBeNull();
    expect(await keptNarration(fakeDb([row({ id: 'c0ffee00-0000-4000-8000-000000000002' })]).db, POST, BODY, env)).toBeNull();
    expect(await keptNarration(fakeDb([row()]).db, POST, BODY, env)).toEqual({ id: OLD, alignment: null, durationMs: 4000 });
    // Another voice or model is another narration.
    expect(await keptNarration(fakeDb([row()]).db, POST, BODY, { ...env, VIDEO_TTS_MODEL: 'eleven_v3' })).toBeNull();
    // Timings stored in another shape are read as none.
    expect(await keptNarration(fakeDb([row({ alignment: { characters: 'Hai' } })]).db, POST, BODY, env)).toEqual({ id: OLD, alignment: null, durationMs: 4000 });
  });
  it('hashes the text as sha256 hex, and reads the length of a 128 kb/s MP3', () => {
    expect(textHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(mp3Ms(16_000)).toBe(1000);
    expect(mp3Ms(1)).toBe(1);
  });
});

describe('listen', () => {
  const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
  const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };
  const vertical = framesFromBody(BODY, 30, 'VERTICAL')!;
  const item = (over: Record<string, unknown> = {}) => ({ format: 'VIDEO', status: 'DRAFT', videoAsset: { frames: vertical, durationSec: 30 }, ...over });

  it('makes the narration of a draft or a rejected post for a writer, and goes back to it', async () => {
    for (const status of ['DRAFT', 'REJECTED']) {
      await rm(path.join(dir, POST), { recursive: true, force: true });
      const f = fakeDb([], item({ status }));
      const v = vendor(said(BODY));
      expect(await listen(f.db, marketing, POST.toUpperCase(), { env, fetchImpl: v.fetchImpl })).toEqual({ ok: true, done: 'NARRATION_READY', id: POST });
      expect(v.bodies[0]!.text).toBe(BODY);
    }
  });

  it('speaks the first aspect timeline only: a 16:9 cut has the same words', async () => {
    const wide = framesFromBody(BODY, 30, 'WIDE')!;
    const both = [...vertical, ...wide].map((fr, i) => ({ ...fr, n: i + 1 }));
    const v = vendor(said(BODY));
    expect(await listen(fakeDb([], item({ videoAsset: { frames: both, durationSec: 30 } })).db, marketing, POST, { env, fetchImpl: v.fetchImpl })).toMatchObject({ ok: true });
    expect(v.bodies[0]!.text).toBe(BODY);
  });

  it('refuses a reader, and everyone while the render switch is off', async () => {
    const f = fakeDb([], item());
    expect(await listen(f.db, finance, POST, { env })).toEqual({ ok: false, error: 'NOT_WRITER' });
    expect(await listen(f.db, marketing, POST, { env: { ...env, VIDEO_RENDER_ENABLED: '' } })).toEqual({ ok: false, error: 'NOT_WRITER' });
    expect(f.tx.contentItem.findUnique).not.toHaveBeenCalled();
  });

  it('refuses a post that is not there or not a video, one already submitted, and frames that do not parse', async () => {
    expect(await listen(fakeDb([], item()).db, marketing, '../x', { env })).toEqual({ ok: false, error: 'NO_ITEM' });
    expect(await listen(fakeDb([], null).db, marketing, POST, { env })).toEqual({ ok: false, error: 'NO_ITEM' });
    expect(await listen(fakeDb([], item({ format: 'POSTINGAN' })).db, marketing, POST, { env })).toEqual({ ok: false, error: 'NO_ITEM' });
    expect(await listen(fakeDb([], item({ videoAsset: null })).db, marketing, POST, { env })).toEqual({ ok: false, error: 'NO_ITEM' });
    for (const status of ['PENDING', 'APPROVED', 'REVISI', 'TAYANG']) expect(await listen(fakeDb([], item({ status })).db, marketing, POST, { env })).toEqual({ ok: false, error: 'NOT_DRAFT' });
    expect(await listen(fakeDb([], item({ videoAsset: { frames: null, durationSec: 30 } })).db, marketing, POST, { env })).toEqual({ ok: false, error: 'NO_FRAMES' });
  });

  it('passes on the narration refusal', async () => {
    cap.reserveTts.mockResolvedValueOnce(null);
    expect(await listen(fakeDb([], item()).db, marketing, POST, { env, fetchImpl: vendor().fetchImpl })).toEqual({ ok: false, error: 'TTS_CAP' });
  });
});
