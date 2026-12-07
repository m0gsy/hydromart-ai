import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { addDays, wibDate } from '@/lib/read/format';
import { framesFromBody } from '@/lib/video/frames';
import { keptNarration, listen, narrate, textHash } from '@/lib/video/narration';
import { releaseTts, reserveTts, setTtsCap, ttsMonth } from '@/lib/video/tts-cap';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-18c on real Postgres, as the app's role, with the files in a temporary VIDEO_DATA_DIR and a stand-in for ElevenLabs:
// the monthly narration cap under its advisory lock (parallel reservations never pass it, a release gives back to its own
// month, reservations and releases at once lose nothing, no cap row refuses, the month turns in WIB, the warning and the
// stop are marked once), the cap editor, and the kept narration (one row per text, model and voice, replayed without a
// call; a failed call gives the characters back; a purged one is made again in place; a second press in one instance waits
// for the first and pays once; two instances at once both pay and keep one row and one file). CI is the proof.
const WRITER = randomUUID();
const BOSS = randomUUID();
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const DAY = addDays(wibDate(Date.now()), 5);
const BODY = 'Selamat datang di depot Hydromart. Air diisi di depan Anda. Datang hari ini.';
const MP3 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 9, 1, 2, 3, 4, 5, 6]);
const DEC = new Date('2026-12-31T16:59:59Z'); // 23:59:59 WIB, 31 Dec

const timesOf = (text: string) => {
  const characters = Array.from(text);
  return { characters, character_start_times_seconds: characters.map((_, i) => i / 10), character_end_times_seconds: characters.map((_, i) => (i + 1) / 10) };
};
/** ElevenLabs as a stand-in: every call answers `status` (200 = the MP3 and timings of the text sent). */
function vendor(status = 200) {
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const text = (JSON.parse(String(init?.body)) as { text: string }).text;
    return status === 200 ? Response.json({ audio_base64: MP3.toString('base64'), alignment: timesOf(text) }) : new Response('{}', { status });
  });
  return fetchImpl as unknown as typeof fetch & typeof fetchImpl;
}

describeDb('AI-18c: narration on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  let dir = '';
  let env: Record<string, string>;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ai18c-db-'));
    env = { VIDEO_ENABLED: 'true', VIDEO_RENDER_ENABLED: 'true', VIDEO_DATA_DIR: dir, ELEVENLABS_API_KEY: 'sk_test', VIDEO_VOICE_ID: 'Zan123', VIDEO_TTS_MODEL: '' };
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.drop();
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined); // the alarms' own log lines
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['video_audio', 'tts_usage', 'video_assets', 'content_claims', 'content_items', 'tts_caps']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      await tx.$executeRawUnsafe(`INSERT INTO tts_caps (id, monthly_chars, changed_by) VALUES (1, 30000, '00000000-0000-4000-8000-000000000000')`);
    });
  });

  const setCap = (chars: number) => db.superuser.$executeRawUnsafe(`UPDATE tts_caps SET monthly_chars = ${chars} WHERE id = 1`);
  const usage = async (month = '2026-12') => db.superuser.ttsUsage.findUnique({ where: { monthKey: month } });
  /** A VIDEO draft by WRITER with a storyboard of the body's three sentences. */
  const video = async () => {
    const id = randomUUID();
    await app.contentItem.create({
      data: {
        id, scheduledOn: DAY, channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Video depot', body: BODY, author: 'PERSON', createdBy: WRITER, lastEditedBy: WRITER,
        videoAsset: { create: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan satu: depot dari luar.', onScreenText: '', frames: framesFromBody(BODY, 30, 'VERTICAL') } },
      } as never,
    });
    return id;
  };
  const files = async (post: string) => (await readdir(path.join(dir, post, 'audio')).catch(() => [] as string[])).sort();

  it('lets parallel reservations take turns under the lock: never past the cap, the warning and the stop marked once', async () => {
    await setCap(1000);
    const got = await Promise.all(Array.from({ length: 10 }, () => reserveTts(app, 150, DEC)));
    expect(got.filter(Boolean)).toHaveLength(6);
    const u = await usage();
    expect(u!.chars).toBe(900);
    expect(u!.warnedAt).not.toBeNull();
    expect(u!.stoppedAt).not.toBeNull();
    // What still fits goes through after the stop mark.
    expect(await reserveTts(app, 100, DEC)).toEqual({ month: '2026-12', chars: 100 });
    expect(await reserveTts(app, 1, DEC)).toBeNull();
    expect((await usage())!.chars).toBe(1000);
  });

  it('gives a release back to the month it was counted in, never below zero', async () => {
    const hold = await reserveTts(app, 120, DEC);
    expect(await reserveTts(app, 30, new Date(DEC.getTime() + 1000))).toEqual({ month: '2027-01', chars: 30 });
    await releaseTts(app, hold!);
    expect((await usage('2026-12'))!.chars).toBe(0);
    expect((await usage('2027-01'))!.chars).toBe(30);
    await releaseTts(app, hold!);
    expect((await usage('2026-12'))!.chars).toBe(0);
  });

  it('never loses a reservation or a release that land at the same time', async () => {
    await setCap(10_000);
    const held = [];
    for (let i = 0; i < 10; i += 1) held.push((await reserveTts(app, 100, DEC))!);
    expect((await usage())!.chars).toBe(1000);
    const more = await Promise.all([...Array.from({ length: 10 }, () => reserveTts(app, 100, DEC)), ...held.map((h) => releaseTts(app, h))]);
    expect(more.slice(0, 10).every(Boolean)).toBe(true);
    expect((await usage())!.chars).toBe(1000);
  });

  it('refuses every reservation without the cap row (fail closed), and with a cap of 0 (switched off, so no stop alarm)', async () => {
    await db.superuser.$executeRawUnsafe('DELETE FROM tts_caps');
    expect(await reserveTts(app, 1, DEC)).toBeNull();
    expect(await ttsMonth(app, DEC)).toEqual({ used: 0, cap: null });
    await db.superuser.$executeRawUnsafe(`INSERT INTO tts_caps (id, monthly_chars, changed_by) VALUES (1, 0, '00000000-0000-4000-8000-000000000000')`);
    expect(await reserveTts(app, 1, DEC)).toBeNull();
    expect(await usage()).toMatchObject({ chars: 0, stoppedAt: null });
  });

  it('saves the cap as the app role, with who changed it, and reads it back', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
    expect(await setTtsCap(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, '45.000')).toEqual({ ok: true, done: 'TTS_CAP_SAVED', id: '' });
    expect(await db.superuser.ttsCap.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({ monthlyChars: 45_000, changedBy: BOSS });
    expect(await ttsMonth(app, DEC)).toEqual({ used: 0, cap: 45_000 });
    vi.unstubAllEnvs();
  });

  it('keeps one narration per text, model and voice: made once, then replayed without a call or a character', async () => {
    const post = await video();
    const fetchImpl = vendor();
    const first = await listen(app, marketing, post, { env, fetchImpl });
    expect(first).toEqual({ ok: true, done: 'NARRATION_READY', id: post });
    const again = await narrate(app, post, BODY, { env, fetchImpl });
    expect(again).toMatchObject({ ok: true, made: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const rows = await db.superuser.videoAudio.findMany({ where: { contentId: post } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ textHash: textHash(BODY), model: 'eleven_multilingual_v2', voiceId: 'Zan123', chars: BODY.length, bytes: BigInt(MP3.length), purgedAt: null });
    expect(await files(post)).toEqual([`${rows[0]!.id}.mp3`]);
    expect(await keptNarration(app, post, BODY, env)).toEqual({ id: rows[0]!.id, alignment: timesOf(BODY), durationMs: rows[0]!.durationMs });
    expect((await ttsMonth(app)).used).toBe(BODY.length);
  });

  it('gives the characters back when ElevenLabs makes nothing, and keeps no row or file', async () => {
    const post = await video();
    expect(await narrate(app, post, BODY, { env, fetchImpl: vendor(500) })).toEqual({ ok: false, code: 'TTS_FAILED' });
    expect((await ttsMonth(app)).used).toBe(0);
    expect(await db.superuser.videoAudio.count()).toBe(0);
    expect(await files(post)).toEqual([]);
  });

  it('makes a purged narration again in place of its row, under a new id', async () => {
    const post = await video();
    const made = await narrate(app, post, BODY, { env, fetchImpl: vendor() });
    if (!made.ok) throw new Error(made.code);
    await db.superuser.videoAudio.update({ where: { id: made.audioId }, data: { purgedAt: new Date() } });
    await rm(path.join(dir, post, 'audio', `${made.audioId}.mp3`));
    expect(await keptNarration(app, post, BODY, env)).toBeNull();
    const remade = await narrate(app, post, BODY, { env, fetchImpl: vendor() });
    if (!remade.ok) throw new Error(remade.code);
    expect(remade.made).toBe(true);
    expect(remade.audioId).not.toBe(made.audioId);
    const rows = await db.superuser.videoAudio.findMany({ where: { contentId: post } });
    expect(rows.map((r) => [r.id, r.purgedAt])).toEqual([[remade.audioId, null]]);
    expect(await files(post)).toEqual([`${remade.audioId}.mp3`]);
  });

  it('lets a second press in the same instance wait for the first: one call, one payment, one row, one file', async () => {
    const post = await video();
    const fetchImpl = vendor();
    const [a, b] = await Promise.all([narrate(app, post, BODY, { env, fetchImpl }), narrate(app, post, BODY, { env, fetchImpl })]);
    if (!a.ok || !b.ok) throw new Error('refused');
    expect(b).toEqual({ ok: true, audioId: a.audioId, made: false });
    expect(a.made).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await db.superuser.videoAudio.count({ where: { contentId: post } })).toBe(1);
    expect(await files(post)).toEqual([`${a.audioId}.mp3`]);
    expect((await ttsMonth(app)).used).toBe(BODY.length);
  });

  it('keeps one row and one file when two web instances make the same narration at once (both calls are paid)', async () => {
    const post = await video();
    vi.resetModules();
    const other = await import('@/lib/video/narration');
    expect(other.narrate).not.toBe(narrate);
    const [a, b] = await Promise.all([narrate(app, post, BODY, { env, fetchImpl: vendor() }), other.narrate(app, post, BODY, { env, fetchImpl: vendor() })]);
    if (!a.ok || !b.ok) throw new Error('refused');
    expect(a.audioId).toBe(b.audioId);
    expect([a.made, b.made].sort()).toEqual([false, true]);
    expect(await db.superuser.videoAudio.count({ where: { contentId: post } })).toBe(1);
    expect(await files(post)).toEqual([`${a.audioId}.mp3`]);
    expect((await ttsMonth(app)).used).toBe(2 * BODY.length);
  });

  it('lets the narration go with its post', async () => {
    const post = await video();
    expect(await narrate(app, post, BODY, { env, fetchImpl: vendor() })).toMatchObject({ ok: true });
    // Removing the post (never done by the app) takes its narration rows with it; the files are V5's sweep.
    await db.superuser.contentItem.delete({ where: { id: post } });
    expect(await db.superuser.videoAudio.count()).toBe(0);
  });
});
