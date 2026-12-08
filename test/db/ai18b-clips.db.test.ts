import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { createContent, createNextContentVersion, decideContent, requestContentRevision, updateContent } from '@/lib/content/service';
import { addDays, wibDate } from '@/lib/read/format';
import { appendChunk, attachClip, beginClip, cancelClip, clipStatus, MAX_OPEN_UPLOADS } from '@/lib/video/clips';
import { QUOTA_BYTES } from '@/lib/video/files';
import { framesFromBody, MOTION_CLOSE, parseFrames } from '@/lib/video/frames';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-18b on real Postgres, as the app's role, with the files in a temporary VIDEO_DATA_DIR: the new tables' shapes, the
// chunked upload (offset, resume, overrun, the MP4 check, the 20 GB quota and the per-person cap under its lock, a crash
// between the rename and the commit, a lost or short file, cancelling), the consent record the database keeps unchanged (a
// row starts as an empty upload; a finished or purged one stays on record), attaching a clip to a frame (READY clips of the
// same post only, the attacher becomes the last editor, the uploader of a clip on the frames never approves), the frames
// rebuilt by an edit, and the clips left behind by a next version. The posts are KABAR_HYDROMART with no digit, the one
// kind that needs no cited claim to be submitted (content_cites_approved). Every PENDING row is reached through the real
// path (a DRAFT, then an update). CI is the proof.
const WRITER = randomUUID();
const EDITOR = randomUUID();
const OTHER = randomUUID();
const FILMER = randomUUID();
const BOSS = randomUUID();
const marketing = { kind: 'ok' as const, read: true, manage: false, stop: false, role: 'MARKETING' };
const finance = { kind: 'ok' as const, read: true, manage: false, stop: false, role: 'FINANCE' };
const direksi = { kind: 'ok' as const, read: true, manage: true, stop: true, role: 'DIREKTUR' };
const who = (sub: string, role = 'MARKETING') => ({ sub, role });
const DAY = addDays(wibDate(Date.now()), 5);
const BODY = 'Selamat datang di depot Hydromart. Air diisi di depan Anda. Datang hari ini.';
const SCREEN = { headline: 'Depot Hydromart' };
const ENV = ['VIDEO_ENABLED', 'VIDEO_RENDER_ENABLED', 'VIDEO_DATA_DIR'] as const;

/** Bytes that start like an MP4 file ('ftyp' at byte 4). */
const mp4 = (n: number, fill = 7) => {
  const b = Buffer.alloc(n, fill);
  Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]).copy(b);
  return b;
};

describeDb('AI-18b: depot clips on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  let dir = '';
  const on = () => {
    process.env.VIDEO_ENABLED = 'true';
    process.env.VIDEO_RENDER_ENABLED = 'true';
    process.env.VIDEO_DATA_DIR = dir;
  };
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ai18b-db-'));
    on();
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => {
    for (const key of ENV) delete process.env[key];
    await db?.drop();
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    on();
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['video_clips', 'video_audio', 'video_renders', 'tts_usage', 'video_assets', 'content_claims', 'content_items']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  /** A VIDEO draft written by WRITER, with a storyboard of three frames (the opening has its on-screen headline). */
  const video = async (over: Record<string, unknown> = {}, frames: unknown = framesFromBody(BODY, 30, 'VERTICAL', SCREEN)) => {
    const id = randomUUID();
    await app.contentItem.create({
      data: {
        id, scheduledOn: DAY, channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Video depot', body: BODY, author: 'PERSON', createdBy: WRITER, lastEditedBy: WRITER, ...over,
        videoAsset: { create: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan satu: depot dari luar.', onScreenText: '', ...(frames ? { frames } : {}) } },
      } as never,
    });
    return id;
  };
  const submit = (id: string) => app.contentItem.update({ where: { id }, data: { status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR } });
  const framesOf = async (id: string) => (await app.videoAsset.findUniqueOrThrow({ where: { contentId: id }, select: { frames: true } })).frames as { n: number; name: string; clipId?: string; screen?: unknown }[] | null;
  const clipFile = (content: string, clip: string, ext = 'mp4') => path.join(dir, content, 'clips', `${clip}.${ext}`);
  const begin = (content: string, size: number, over: Record<string, unknown> = {}, sub = WRITER) => beginClip(app, who(sub), content, { name: 'VID_0001.mp4', size, type: 'video/mp4', attest: true, modified: 1_765_000_000_000, ...over });
  const put = (content: string, clip: string, offset: number | string, data: Uint8Array, sub = WRITER) => appendChunk(app, who(sub), content, clip, String(offset), data);
  /** A READY clip of `content` uploaded by `sub`, sent as one chunk. */
  const readyClip = async (content: string, size = 32, sub = WRITER) => {
    const b = (await begin(content, size, {}, sub)) as { ok: true; id: string };
    expect(await put(content, b.id, 0, mp4(size), sub)).toEqual({ ok: true, status: 'READY', bytes: size });
    return b.id;
  };

  it('holds the shape of a clip row, and every clip starts as an empty upload', async () => {
    const content = await video();
    const add = (over: Record<string, unknown> = {}) => app.videoClip.create({ data: { contentId: content, ext: 'mp4', declaredBytes: 10n, originalName: 'a.mp4', attestedBy: WRITER, attestedAt: new Date(), ...over } as never });
    await expect(add({ ext: 'avi' })).rejects.toThrow();
    await expect(add({ declaredBytes: 0n })).rejects.toThrow();
    await expect(add({ declaredBytes: 209_715_201n })).rejects.toThrow();
    await expect(add({ originalName: '' })).rejects.toThrow();
    await expect(add({ originalName: 'x'.repeat(121) })).rejects.toThrow();
    await expect(add({ sourceModifiedMs: -1n })).rejects.toThrow();
    for (const over of [{ bytes: 4n }, { status: 'READY', bytes: 10n }, { purgedAt: new Date() }]) {
      await expect(add(over), JSON.stringify(Object.keys(over))).rejects.toThrow(/starts as an empty upload/);
    }
    await add({ ext: 'mov', declaredBytes: 209_715_200n });
    const id = (await add()).id;
    const change = (data: Record<string, unknown>) => app.videoClip.update({ where: { id }, data: data as never });
    await expect(change({ bytes: 11n })).rejects.toThrow(); // never more than declared
    await expect(change({ status: 'READY', bytes: 5n })).rejects.toThrow(); // READY means the whole declared file is there
    await change({ status: 'READY', bytes: 10n });
    expect(await app.videoClip.count()).toBe(2);
  });

  it('keeps the consent record and the file unchanged: only the upload moves on, a finished clip stays finished, a purge is final', async () => {
    const content = await video();
    const id = (await app.videoClip.create({ data: { contentId: content, ext: 'mp4', declaredBytes: 10n, originalName: 'a.mp4', sourceModifiedMs: 5n, attestedBy: WRITER, attestedAt: new Date('2026-12-07T03:00:00Z') } })).id;
    const change = (data: Record<string, unknown>) => app.videoClip.update({ where: { id }, data: data as never });
    await change({ bytes: 4n });
    for (const data of [{ attestedBy: OTHER }, { attestedAt: new Date() }, { originalName: 'b.mp4' }, { ext: 'mov' }, { declaredBytes: 11n }, { sourceModifiedMs: 6n }, { contentId: await video() }, { createdAt: new Date(0) }]) {
      await expect(change(data), JSON.stringify(Object.keys(data))).rejects.toThrow(/keeps who vouched/);
    }
    await expect(change({ bytes: 3n })).rejects.toThrow(/only grows/);
    await change({ bytes: 10n, status: 'READY' });
    await expect(change({ status: 'UPLOADING' })).rejects.toThrow(/stays finished/);
    await change({ purgedAt: new Date() }); // a finished clip can still be purged: the sweeper frees its file, the row stays
    await expect(change({ purgedAt: null })).rejects.toThrow(/stays purged/);
  });

  it('keeps a finished or purged clip on record: only an unfinished upload is deleted, and a post removed takes its clips', async () => {
    const content = await video();
    const make = async () => (await app.videoClip.create({ data: { contentId: content, ext: 'mp4', declaredBytes: 10n, originalName: 'a.mp4', attestedBy: WRITER, attestedAt: new Date() } })).id;
    const ready = await make();
    await app.videoClip.update({ where: { id: ready }, data: { bytes: 10n, status: 'READY' } });
    const purged = await make();
    await app.videoClip.update({ where: { id: purged }, data: { purgedAt: new Date() } });
    const open = await make();
    for (const id of [ready, purged]) await expect(app.videoClip.delete({ where: { id } })).rejects.toThrow(/stays on record/);
    await app.videoClip.delete({ where: { id: open } });
    // Removing the post (never done by the app) takes its clips with it.
    await db.superuser.contentItem.delete({ where: { id: content } });
    expect(await app.videoClip.count()).toBe(0);
  });

  it('holds the shape of narration and render rows: one MP3 per text, voice and model; one render running on the box, one waiting per aspect', async () => {
    const a = await video();
    const b = await video();
    const audio = (over: Record<string, unknown> = {}) => app.videoAudio.create({ data: { contentId: a, textHash: 'a'.repeat(64), model: 'eleven_multilingual_v2', voiceId: 'v1', chars: 10, bytes: 100n, durationMs: 900, ...over } as never });
    await expect(audio({ textHash: 'A'.repeat(64) })).rejects.toThrow();
    await expect(audio({ chars: 0 })).rejects.toThrow();
    await audio();
    await expect(audio()).rejects.toThrow();
    await audio({ voiceId: 'v2' });

    const render = (content: string, over: Record<string, unknown> = {}) => app.videoRender.create({ data: { contentId: content, aspect: 'VERTICAL', frames: [], framesMd5: '0'.repeat(32), requestedBy: WRITER, ...over } as never });
    await expect(render(a, { frames: {} })).rejects.toThrow();
    await expect(render(a, { framesMd5: 'x'.repeat(32) })).rejects.toThrow();
    await expect(render(a, { status: 'FAILED' })).rejects.toThrow(); // FAILED needs its code
    await expect(render(a, { errorCode: 'TTS_DOWN' })).rejects.toThrow(); // and only FAILED has one
    await expect(render(a, { errorCode: 'lower', status: 'FAILED' })).rejects.toThrow();
    await expect(render(a, { status: 'DONE' })).rejects.toThrow(); // DONE needs its size, length and end
    await expect(render(a, { pageTokenHash: Buffer.alloc(31) })).rejects.toThrow();
    await render(a, { status: 'FAILED', errorCode: 'TTS_DOWN' });
    await render(a, { status: 'DONE', bytes: 10n, durationMs: 1000, finishedAt: new Date(), pageTokenHash: Buffer.alloc(32) });
    await render(a);
    await expect(render(a)).rejects.toThrow(); // one waiting per post and aspect
    await render(a, { aspect: 'WIDE', status: 'RUNNING' });
    await expect(render(b, { status: 'RUNNING' })).rejects.toThrow(); // one running on the box
    await render(b);
  });

  it('seeds the narration cap at 30,000 characters a month, one row, and holds the month key', async () => {
    expect(await app.ttsCap.findMany()).toEqual([expect.objectContaining({ id: 1, monthlyChars: 30000, warnAtPercent: 80 })]);
    await expect(app.ttsCap.create({ data: { id: 2, monthlyChars: 1, changedBy: BOSS } })).rejects.toThrow();
    await expect(app.ttsCap.update({ where: { id: 1 }, data: { monthlyChars: 1_000_001 } })).rejects.toThrow();
    await expect(app.ttsCap.update({ where: { id: 1 }, data: { warnAtPercent: 0 } })).rejects.toThrow();
    await expect(app.ttsUsage.create({ data: { monthKey: '2026-13' } })).rejects.toThrow();
    await expect(app.ttsUsage.create({ data: { monthKey: '2026-12', chars: -1 } })).rejects.toThrow();
    await app.ttsUsage.create({ data: { monthKey: '2026-12' } });
  });

  it('starts an upload: the tick, the type, the size and the name come first, then an UPLOADING row and an empty .tmp', async () => {
    const content = await video();
    expect(await begin(content, 10, { attest: 'true' })).toMatchObject({ status: 400, code: 'NO_ATTEST' });
    expect(await begin(content, 10, { type: 'video/x-msvideo' })).toMatchObject({ status: 415, code: 'BAD_TYPE' });
    expect(await begin(content, 209_715_201)).toMatchObject({ status: 413, code: 'BAD_SIZE' });
    expect(await begin(content, 1.5)).toMatchObject({ status: 413, code: 'BAD_SIZE' });
    expect(await begin(content, 10, { name: '   ' })).toMatchObject({ status: 400, code: 'BAD_NAME' });
    expect(await app.videoClip.count()).toBe(0);
    const r = (await beginClip(app, who(WRITER), content, { name: 'C:\\DCIM\\klip depot.mov', size: 10, type: 'video/quicktime', attest: true, modified: 1_765_000_000_123 }, new Date('2026-12-07T03:00:00Z'))) as { ok: true; id: string };
    expect(r.ok).toBe(true);
    expect(await app.videoClip.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ contentId: content, ext: 'mov', status: 'UPLOADING', declaredBytes: 10n, bytes: 0n, originalName: 'klip depot.mov', sourceModifiedMs: 1_765_000_000_123n, attestedBy: WRITER, attestedAt: new Date('2026-12-07T03:00:00Z') });
    expect((await stat(`${clipFile(content, r.id, 'mov')}.tmp`)).size).toBe(0);
    // A time the browser could not read is kept as unknown.
    const odd = (await begin(content, 10, { modified: 'x' })) as { id: string };
    expect((await app.videoClip.findUniqueOrThrow({ where: { id: odd.id } })).sourceModifiedMs).toBeNull();
  });

  it('takes chunks only where the upload stands, resumes from there, and makes the clip READY on the last one', async () => {
    const content = await video();
    const { id } = (await begin(content, 20)) as { ok: true; id: string };
    const file = mp4(20, 9);
    expect(await put(content, id, 4, file.subarray(0, 12))).toEqual({ ok: false, status: 409, code: 'OFFSET', bytes: 0 });
    expect(await put(content, id, 0, file.subarray(0, 12))).toEqual({ ok: true, status: 'UPLOADING', bytes: 12 });
    // The phone lost the answer and sends the same chunk again: refused with where to go on from.
    expect(await put(content, id, 0, file.subarray(0, 12))).toEqual({ ok: false, status: 409, code: 'OFFSET', bytes: 12 });
    expect(await clipStatus(app, who(WRITER), content, id)).toEqual({ ok: true, status: 'UPLOADING', bytes: 12, declaredBytes: 20 });
    expect(await put(content, id, 12, file.subarray(12))).toEqual({ ok: true, status: 'READY', bytes: 20 });
    expect(await readFile(clipFile(content, id))).toEqual(file);
    await expect(stat(`${clipFile(content, id)}.tmp`)).rejects.toThrow();
    expect(await put(content, id, 20, Buffer.from('x'))).toEqual({ ok: false, status: 409, code: 'DONE', bytes: 20 });
    expect(await appendChunk(app, who(WRITER), content, id, 'abc', Buffer.from('x'))).toMatchObject({ status: 400, code: 'BAD_OFFSET' });
    expect(await appendChunk(app, who(WRITER), content, id, null, Buffer.from('x'))).toMatchObject({ status: 400, code: 'BAD_OFFSET' });
    expect(await put(await video(), id, 0, Buffer.from('x'))).toMatchObject({ status: 404, code: 'NOT_FOUND' }); // another post's address
  });

  it('lets only the person who started an upload send its chunks and ask where it stands', async () => {
    const content = await video();
    const { id } = (await begin(content, 20)) as { ok: true; id: string };
    expect(await put(content, id, 0, mp4(20), OTHER)).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
    expect(await clipStatus(app, who(OTHER), content, id)).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
    expect((await app.videoClip.findUniqueOrThrow({ where: { id } })).bytes).toBe(0n);
    // Not even the post's state is told to someone else.
    await submit(content);
    expect(await put(content, id, 0, mp4(20), OTHER)).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
    expect(await put(content, id, 0, mp4(20))).toMatchObject({ status: 409, code: 'WRONG_STATE' });
  });

  it('lets one of two chunks sent at once for the same place through, and two clips upload side by side', async () => {
    const content = await video();
    const { id } = (await begin(content, 40)) as { ok: true; id: string };
    const both = await Promise.all([put(content, id, 0, mp4(20)), put(content, id, 0, mp4(20))]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => !r.ok)).toEqual([{ ok: false, status: 409, code: 'OFFSET', bytes: 20 }]);
    expect((await stat(`${clipFile(content, id)}.tmp`)).size).toBe(20);
    const a = (await begin(content, 16)) as { id: string };
    const b = (await begin(content, 16)) as { id: string };
    expect(await Promise.all([put(content, a.id, 0, mp4(16)), put(content, b.id, 0, mp4(16))])).toEqual([
      { ok: true, status: 'READY', bytes: 16 },
      { ok: true, status: 'READY', bytes: 16 },
    ]);
  });

  it('ends an upload that sends more than it declared, or whose file is not an MP4 or QuickTime video (first or last chunk): row and file go', async () => {
    const content = await video();
    const over = (await begin(content, 10)) as { ok: true; id: string };
    expect(await put(content, over.id, 0, mp4(11))).toEqual({ ok: false, status: 400, code: 'OVERRUN' });
    const html = (await begin(content, 40)) as { ok: true; id: string };
    expect(await put(content, html.id, 0, Buffer.from('<html><script>'))).toEqual({ ok: false, status: 415, code: 'NOT_VIDEO' });
    // A file shorter than the 8 bytes a first chunk is checked on is checked when it completes.
    const tiny = (await begin(content, 5)) as { ok: true; id: string };
    expect(await put(content, tiny.id, 0, Buffer.from('abcde'))).toEqual({ ok: false, status: 415, code: 'NOT_VIDEO' });
    expect(await app.videoClip.count()).toBe(0);
    for (const id of [over.id, html.id, tiny.id]) {
      await expect(stat(clipFile(content, id))).rejects.toThrow();
      await expect(stat(`${clipFile(content, id)}.tmp`)).rejects.toThrow();
    }
  });

  it('finishes an upload whose last chunk was renamed but never committed, when that chunk comes again', async () => {
    const content = await video();
    const { id } = (await begin(content, 20)) as { ok: true; id: string };
    const file = mp4(20, 5);
    await put(content, id, 0, file.subarray(0, 12));
    // What a crash between the rename and the commit leaves: the whole file under its final name, the row at 12 bytes.
    await writeFile(clipFile(content, id), file);
    await rm(`${clipFile(content, id)}.tmp`);
    expect(await put(content, id, 12, file.subarray(12))).toEqual({ ok: true, status: 'READY', bytes: 20 });
    expect(await readFile(clipFile(content, id))).toEqual(file);
    await expect(stat(`${clipFile(content, id)}.tmp`)).rejects.toThrow();
  });

  it('keeps the count of a chunk whose write failed, so it can be sent again; ends an upload whose file is gone', async () => {
    const content = await video();
    const { id } = (await begin(content, 20)) as { ok: true; id: string };
    const file = mp4(20, 3);
    await put(content, id, 0, file.subarray(0, 12));
    // The .tmp cannot be written (a directory in its place): the call fails and the row still says 12.
    await rm(`${clipFile(content, id)}.tmp`);
    await mkdir(`${clipFile(content, id)}.tmp`);
    await expect(put(content, id, 12, file.subarray(12))).rejects.toThrow();
    expect((await app.videoClip.findUniqueOrThrow({ where: { id } })).bytes).toBe(12n);
    await rm(`${clipFile(content, id)}.tmp`, { recursive: true });
    await writeFile(`${clipFile(content, id)}.tmp`, file.subarray(0, 12));
    expect(await put(content, id, 12, file.subarray(12))).toEqual({ ok: true, status: 'READY', bytes: 20 });
    // A file lost from the volume: the upload ends (the browser starts it again).
    const lost = (await begin(content, 20)) as { id: string };
    await put(content, lost.id, 0, file.subarray(0, 12));
    await rm(`${clipFile(content, lost.id)}.tmp`);
    expect(await put(content, lost.id, 12, file.subarray(12))).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
    expect(await app.videoClip.findUnique({ where: { id: lost.id } })).toBeNull();
    // A file shorter than the row counts (restored from an older copy): the upload ends too, row and file.
    const short = (await begin(content, 20)) as { id: string };
    await put(content, short.id, 0, file.subarray(0, 12));
    await writeFile(`${clipFile(content, short.id)}.tmp`, file.subarray(0, 4));
    expect(await put(content, short.id, 12, file.subarray(12))).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
    expect(await app.videoClip.findUnique({ where: { id: short.id } })).toBeNull();
    await expect(stat(`${clipFile(content, short.id)}.tmp`)).rejects.toThrow();
  });

  it("cancels the person's own unfinished upload in any state of the post: row and file go, and its room and place are free again", async () => {
    const content = await video();
    for (let i = 0; i < MAX_OPEN_UPLOADS; i += 1) expect(await begin(content, 10)).toMatchObject({ ok: true });
    expect(await begin(content, 10)).toMatchObject({ code: 'TOO_MANY' });
    const open = await app.videoClip.findFirstOrThrow({ where: { attestedBy: WRITER, status: 'UPLOADING' } });
    await put(content, open.id, 0, mp4(10).subarray(0, 8));
    expect(await cancelClip(app, who(OTHER), marketing, content, open.id)).toEqual({ ok: false, error: 'NOT_CANCELLABLE' });
    expect(await cancelClip(app, who(WRITER), finance, content, open.id)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    await submit(content);
    expect(await cancelClip(app, who(WRITER), marketing, content, open.id.toUpperCase())).toEqual({ ok: true, done: 'UPLOAD_CANCELLED', id: content });
    expect(await app.videoClip.findUnique({ where: { id: open.id } })).toBeNull();
    await expect(stat(`${clipFile(content, open.id)}.tmp`)).rejects.toThrow();
    expect(await cancelClip(app, who(WRITER), marketing, content, open.id)).toEqual({ ok: false, error: 'NOT_CANCELLABLE' });
    // The place is free again (on a draft), and a finished clip cannot be cancelled.
    const draft = await video();
    expect(await begin(draft, 10)).toMatchObject({ ok: true });
    const ready = await readyClip(draft, 16, OTHER);
    expect(await cancelClip(app, who(OTHER), marketing, draft, ready)).toEqual({ ok: false, error: 'NOT_CANCELLABLE' });
    expect((await stat(clipFile(draft, ready))).size).toBe(16);
  });

  it('treats a purged clip as gone', async () => {
    const content = await video();
    const { id } = (await begin(content, 20)) as { ok: true; id: string };
    await db.superuser.$executeRaw`UPDATE video_clips SET purged_at = now() WHERE id = ${id}::uuid`;
    expect(await put(content, id, 0, mp4(20))).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
    expect(await clipStatus(app, who(WRITER), content, id)).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
  });

  it('takes clips only for a VIDEO post in DRAFT or REJECTED', async () => {
    const post = randomUUID();
    await app.contentItem.create({ data: { id: post, scheduledOn: DAY, channel: 'INSTAGRAM', topic: 'KABAR_HYDROMART', title: 'Postingan', body: BODY, author: 'PERSON', createdBy: WRITER, lastEditedBy: WRITER } });
    expect(await begin(post, 10)).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    const content = await video();
    const { id } = (await begin(content, 20)) as { ok: true; id: string };
    await submit(content);
    expect(await begin(content, 10)).toMatchObject({ status: 409, code: 'WRONG_STATE' });
    expect(await put(content, id, 0, mp4(20))).toMatchObject({ status: 409, code: 'WRONG_STATE' });
    expect(await begin(randomUUID(), 10)).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('holds 20 GB in all, counting an unfinished upload at its declared size, and two uploads at once cannot both take the last room', async () => {
    const content = await video();
    await app.videoRender.create({ data: { contentId: content, aspect: 'VERTICAL', frames: [], framesMd5: '0'.repeat(32), requestedBy: WRITER, status: 'DONE', bytes: BigInt(QUOTA_BYTES - 100), durationMs: 1000, finishedAt: new Date() } });
    expect(await begin(content, 101)).toMatchObject({ status: 507, code: 'QUOTA' });
    const both = await Promise.all([begin(content, 60), begin(content, 60)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => !r.ok)).toEqual([expect.objectContaining({ status: 507, code: 'QUOTA' })]);
    expect(await begin(content, 40)).toMatchObject({ ok: true }); // 60 declared and waiting + 40 = exactly 20 GB
    expect(await begin(content, 1)).toMatchObject({ code: 'QUOTA' });
    // A refused upload leaves no file behind.
    expect((await readdir(path.join(dir, content, 'clips'))).filter((n) => n.endsWith('.tmp'))).toHaveLength(2);
    // A purged file no longer counts.
    await db.superuser.$executeRaw`UPDATE video_renders SET purged_at = now()`;
    expect(await begin(content, 1)).toMatchObject({ ok: true });
  });

  it(`lets one person hold at most ${MAX_OPEN_UPLOADS} unfinished uploads, counted under the lock; others are not held back`, async () => {
    const content = await video();
    for (let i = 0; i < MAX_OPEN_UPLOADS - 2; i += 1) expect(await begin(content, 10)).toMatchObject({ ok: true });
    const both = await Promise.all([begin(content, 10), begin(content, 10), begin(content, 10)]);
    expect(both.filter((r) => r.ok)).toHaveLength(2);
    expect(both.filter((r) => !r.ok)).toEqual([expect.objectContaining({ status: 429, code: 'TOO_MANY' })]);
    expect(await begin(content, 10, {}, OTHER)).toMatchObject({ ok: true });
    // A finished upload frees its place.
    const open = await app.videoClip.findFirstOrThrow({ where: { attestedBy: WRITER, status: 'UPLOADING' } });
    await put(content, open.id, 0, mp4(10));
    expect(await begin(content, 10)).toMatchObject({ ok: true });
  });

  it('puts a READY clip of the same post on a frame, and the person who did it becomes the last editor', async () => {
    const content = await video();
    const ready = await readyClip(content);
    const uploading = ((await begin(content, 50)) as { id: string }).id;
    const elsewhere = await readyClip(await video());
    const attach = (n: number, clip: string | null, sub = OTHER, access: typeof marketing = marketing) => attachClip(app, who(sub), access, content, n, clip);
    expect(await attach(2, uploading)).toEqual({ ok: false, error: 'CLIP_NOT_READY' });
    expect(await attach(2, elsewhere)).toEqual({ ok: false, error: 'CLIP_NOT_READY' });
    expect(await attach(9, ready)).toEqual({ ok: false, error: 'NO_FRAME' });
    expect(await attach(2, ready, OTHER, finance)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect((await app.contentItem.findUniqueOrThrow({ where: { id: content } })).lastEditedBy).toBe(WRITER);
    expect(await attach(2, ready.toUpperCase())).toEqual({ ok: true, done: 'CLIP_ATTACHED', id: content });
    const frames = (await framesOf(content))!;
    expect(frames.map((f) => f.clipId ?? null)).toEqual([null, ready, null]);
    expect(parseFrames(frames, 30)).not.toBeNull();
    expect((await app.contentItem.findUniqueOrThrow({ where: { id: content } })).lastEditedBy).toBe(OTHER);
    expect(await attach(2, null)).toEqual({ ok: true, done: 'CLIP_REMOVED', id: content });
    expect((await framesOf(content))!.some((f) => f.clipId)).toBe(false);
    // The one who put the clip on cannot approve the post afterwards.
    await attach(1, ready);
    await submit(content);
    expect(await attach(1, null)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await decideContent(app, who(OTHER, 'DIREKTUR'), direksi, content, 'APPROVED', '', '')).toEqual({ ok: false, error: 'SAME_PERSON' });
  });

  it('never lets the person who uploaded a clip on the frames approve the video, in the service and in the database', async () => {
    const content = await video();
    const filmed = await readyClip(content, 32, FILMER);
    await attachClip(app, who(OTHER), marketing, content, 3, filmed);
    await submit(content);
    expect(await decideContent(app, who(FILMER, 'DIREKTUR'), direksi, content, 'APPROVED', '', '')).toEqual({ ok: false, error: 'CLIP_UPLOADER' });
    const approve = (by: string) => app.contentItem.update({ where: { id: content }, data: { status: 'APPROVED', decidedBy: by, decidedAt: new Date() } });
    await expect(approve(FILMER)).rejects.toThrow(/uploaded a clip/);
    expect((await approve(BOSS)).status).toBe('APPROVED');
  });

  it('lets the uploader of a clip that was taken off the frames approve the video', async () => {
    const content = await video();
    const filmed = await readyClip(content, 32, FILMER);
    await attachClip(app, who(OTHER), marketing, content, 3, filmed);
    await attachClip(app, who(OTHER), marketing, content, 3, null);
    await submit(content);
    // Past the clip check (the empty version given here is then STALE), and the database lets the approval through.
    expect(await decideContent(app, who(FILMER, 'DIREKTUR'), direksi, content, 'APPROVED', '', '')).toEqual({ ok: false, error: 'STALE' });
    expect((await app.contentItem.update({ where: { id: content }, data: { status: 'APPROVED', decidedBy: FILMER, decidedAt: new Date() } })).status).toBe('APPROVED');
  });

  it('refuses to attach while the render switch is off, and on a post without a storyboard', async () => {
    const content = await video();
    const ready = await readyClip(content);
    process.env.VIDEO_RENDER_ENABLED = '';
    expect(await attachClip(app, who(OTHER), marketing, content, 1, ready)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    on();
    const bare = await video({}, null);
    expect(await attachClip(app, who(OTHER), marketing, bare, 1, null)).toEqual({ ok: false, error: 'NO_FRAME' });
  });

  it('rebuilds the frames when the script changes: a clip stays on a frame that came out the same, the opening keeps its headline', async () => {
    const content = await video();
    const ready = await readyClip(content);
    await attachClip(app, who(WRITER), marketing, content, 1, ready);
    const input = (body: string, video: Record<string, unknown> = {}) => ({ scheduledOn: DAY, channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Judul baru', body, visualBrief: '', claimIds: [], video: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan satu: depot dari luar.', onScreenText: '', ...video } });
    // A new title only: nothing is rebuilt.
    expect(await updateContent(app, who(WRITER), marketing, content, input(BODY))).toEqual({ ok: true, done: 'SAVED', id: content });
    expect((await framesOf(content))![0]!.clipId).toBe(ready);
    // A new shot list rebuilds the same frames from the same words: the clip stays.
    await updateContent(app, who(WRITER), marketing, content, input(BODY, { shotList: 'Adegan satu: depot dari dalam.' }));
    expect((await framesOf(content))!.map((f) => f.clipId ?? null)).toEqual([ready, null, null]);
    // Another aspect: other frames, no clip.
    await updateContent(app, who(WRITER), marketing, content, input(BODY, { aspect: 'WIDE' }));
    expect((await framesOf(content))!.some((f) => f.clipId)).toBe(false);
    await attachClip(app, who(WRITER), marketing, content, 1, ready);
    const words = 'Halo semua. Depot buka pukul 07.00 setiap hari. Air isi ulang diuji. Sampai jumpa di depot.';
    await updateContent(app, who(WRITER), marketing, content, input(words));
    const rebuilt = (await framesOf(content))!;
    expect(rebuilt.map((f) => f.name)).toEqual(['Pembuka', 'Isi', 'Isi', 'Penutup']);
    expect(rebuilt[0]!.screen).toEqual(SCREEN);
    expect(rebuilt.some((f) => f.clipId)).toBe(false);
    expect(parseFrames(rebuilt, 30)).not.toBeNull();
    // A changed length alone rebuilds too.
    await updateContent(app, who(WRITER), marketing, content, input(words, { durationSec: 20 }));
    expect(parseFrames(await framesOf(content), 20)).not.toBeNull();
    // More sentences than a storyboard holds (60 frames): no frames, as before AI-18b.
    await updateContent(app, who(WRITER), marketing, content, input('Ya. '.repeat(61).trim(), { durationSec: 20 }));
    expect(await framesOf(content)).toBeNull();
  });

  it('builds the storyboard of a video a person wrote at once, and of a post that had none on its next save (owner, 8 Dec)', async () => {
    const input = (body: string, video: Record<string, unknown> = {}) => ({ scheduledOn: DAY, channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Video depot', body, visualBrief: '', claimIds: [], video: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan satu: depot dari luar.', onScreenText: '', ...video } });
    const made = (await createContent(app, who(WRITER), marketing, input(BODY))) as { ok: true; id: string };
    expect(made).toMatchObject({ ok: true, done: 'CREATED' });
    expect(await framesOf(made.id)).toEqual(framesFromBody(BODY, 30, 'VERTICAL'));
    expect(parseFrames(await framesOf(made.id), 30)).not.toBeNull();
    // A post saved without frames (by a person before this) gets them on a save that changes nothing else.
    const bare = await video({}, null);
    expect(await updateContent(app, who(WRITER), marketing, bare, input(BODY))).toEqual({ ok: true, done: 'SAVED', id: bare });
    expect(await framesOf(bare)).toEqual(framesFromBody(BODY, 30, 'VERTICAL'));
    // Words that do not fit leave none, at creation and on a save.
    const long = 'Ya. '.repeat(61).trim();
    const none = (await createContent(app, who(WRITER), marketing, input(long, { durationSec: 20 }))) as { ok: true; id: string };
    expect(await framesOf(none.id)).toBeNull();
    await updateContent(app, who(WRITER), marketing, none.id, input(long, { durationSec: 20 }));
    expect(await framesOf(none.id)).toBeNull();
  });

  it('rebuilds, on a save that changes nothing, stored frames whose closing frame is not the last', async () => {
    const early = [
      { n: 1, name: 'Pembuka', startSec: 0, endSec: 10, subtitle: 'Halo.', motion: [], aspect: 'VERTICAL' },
      { n: 2, name: 'Penutup', startSec: 10, endSec: 20, subtitle: 'Jadwalkan konsultasi', motion: MOTION_CLOSE, aspect: 'VERTICAL', closing: true },
      { n: 3, name: 'Penutup', startSec: 20, endSec: 30, subtitle: 'di depothydromart.id.', motion: [], aspect: 'VERTICAL' },
    ];
    const content = await video({}, early);
    expect(parseFrames(await framesOf(content), 30)).not.toBeNull();
    const input = { scheduledOn: DAY, channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Video depot', body: BODY, visualBrief: '', claimIds: [], video: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan satu: depot dari luar.', onScreenText: '' } };
    await updateContent(app, who(WRITER), marketing, content, input);
    const frames = (await framesOf(content))!;
    expect(frames).toEqual(framesFromBody(BODY, 30, 'VERTICAL'));
    // Each aspect is its own timeline: a storyboard closing last in each of two aspects is left as it is.
    const two = [...early.slice(0, 2).map((f) => ({ ...f, endSec: f.n === 2 ? 30 : 10 })), ...early.slice(0, 2).map((f) => ({ ...f, n: f.n + 2, aspect: 'WIDE', endSec: f.n === 2 ? 30 : 10 }))];
    const both = await video({}, two);
    expect(parseFrames(await framesOf(both), 30)).not.toBeNull();
    await updateContent(app, who(WRITER), marketing, both, input);
    expect(await framesOf(both)).toEqual(two);
  });

  it('rebuilds frames it cannot read without their opening headline', async () => {
    const content = await video({}, [{ n: 1, name: 'Rusak', startSec: 0, endSec: 99, subtitle: 'x', motion: [], aspect: 'VERTICAL', screen: SCREEN }]);
    const input = { scheduledOn: DAY, channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Video depot', body: 'Satu kalimat. Dua kalimat.', visualBrief: '', claimIds: [], video: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan satu: depot dari luar.', onScreenText: '' } };
    await updateContent(app, who(WRITER), marketing, content, input);
    const frames = (await framesOf(content))!;
    expect(frames.map((f) => f.name)).toEqual(['Pembuka', 'Penutup']);
    expect(frames[0]!.screen).toBeUndefined();
  });

  it('leaves the clips with their version: the next version of a REVISI video has the frames without them', async () => {
    const content = await video();
    const ready = await readyClip(content);
    await attachClip(app, who(OTHER), marketing, content, 3, ready);
    await submit(content);
    expect(await requestContentRevision(app, who(BOSS, 'DIREKTUR'), direksi, content, 'Ganti klip penutup.', '')).toMatchObject({ ok: true, done: 'REVISION' });
    const next = (await createNextContentVersion(app, who(WRITER), marketing, content)) as { ok: true; id: string };
    expect(next.ok).toBe(true);
    const copied = (await framesOf(next.id))!;
    expect(copied.map((f) => f.name)).toEqual(['Pembuka', 'Isi', 'Penutup']);
    expect(copied.some((f) => f.clipId)).toBe(false);
    expect((await framesOf(content))![2]!.clipId).toBe(ready); // the old version keeps its record
    expect(await app.videoClip.findMany({ select: { contentId: true } })).toEqual([{ contentId: content }]);
  });
});
