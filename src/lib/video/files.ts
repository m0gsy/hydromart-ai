// AI-18b: where a video's files live on the volume (VIDEO_DATA_DIR, /data/video in the image), and what every writer of them
// does: paths built from UUIDs only, the 20 GB quota checked under one advisory lock, and writes that land whole (a .tmp
// file renamed once complete). Layout: <contentId>/clips/<clipId>.mp4|.mov, <contentId>/audio/<audioId>.mp3,
// <contentId>/renders/<renderId>.mp4. The render worker refuses any path that does not have this shape.
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

import type { Prisma } from '@/generated/prisma/client';

import { startsLikeVideo } from './clip-rules';

export const videoDir = (env: Record<string, string | undefined> = process.env): string => (env.VIDEO_DATA_DIR ?? '').trim() || '/data/video';

/** Every file of every video together, not yet purged. */
export const QUOTA_BYTES = 20 * 1024 ** 3;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The one shape of a file under the volume, relative to it (render/contract.mjs holds the same rule). */
export const REL_PATH = /^[0-9a-f-]{36}\/(clips|audio|renders)\/[0-9a-f-]{36}\.(mp4|mov|mp3)$/;

export type FileKind = 'clips' | 'audio' | 'renders';

/** `<contentId>/<kind>/<id>.<ext>`, from two database ids; anything else throws (no traversal can be built). */
export function relPath(contentId: string, kind: FileKind, id: string, ext: 'mp4' | 'mov' | 'mp3'): string {
  const rel = `${contentId}/${kind}/${id}.${ext}`;
  if (!ID.test(contentId) || !ID.test(id) || !REL_PATH.test(rel)) throw new Error('video file path refused');
  return rel;
}
export const absPath = (rel: string, env: Record<string, string | undefined> = process.env): string => path.join(videoDir(env), rel);
export const tmpOf = (abs: string): string => `${abs}.tmp`;

/** Bytes held by video files not yet purged: a clip still uploading counts the size it declared, so parallel uploads cannot overshoot. */
export async function usedBytes(tx: Prisma.TransactionClient): Promise<number> {
  const [r] = await tx.$queryRaw<{ used: bigint | number | null }[]>`
    SELECT (SELECT COALESCE(SUM(CASE WHEN status = 'UPLOADING' THEN declared_bytes ELSE bytes END), 0) FROM video_clips WHERE purged_at IS NULL)
         + (SELECT COALESCE(SUM(bytes), 0) FROM video_audio WHERE purged_at IS NULL)
         + (SELECT COALESCE(SUM(bytes), 0) FROM video_renders WHERE purged_at IS NULL) AS used`;
  return Number(r?.used ?? 0);
}

/**
 * Free bytes the disk must keep after an upload, for the database and everything else on the server: the quota is a count
 * of rows, not of the disk. ponytail: one fixed floor; a setting when a server needs another.
 */
export const DISK_RESERVE_BYTES = 2 * 1024 ** 3;

/** Bytes free for this process on the disk under `dir`, or null when it cannot be read (the write then decides). */
export async function diskFree(dir: string): Promise<number | null> {
  try {
    const s = await statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

/** True for the error a write gets when the disk is full. */
export const isNoSpace = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === 'ENOSPC';

/** Takes the quota's lock for the rest of the transaction; true when `extra` more bytes still fit under the 20 GB. */
export async function quotaFits(tx: Prisma.TransactionClient, extra: number): Promise<boolean> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('video-quota'))`;
  return (await usedBytes(tx)) + extra <= QUOTA_BYTES;
}

/** Writes the whole file under .tmp, then renames it: a reader never sees half a file. */
export async function writeAtomic(abs: string, data: Uint8Array): Promise<void> {
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(tmpOf(abs), data);
  await rename(tmpOf(abs), abs);
}

/** The empty .tmp an upload starts from (its folder made on the way); refuses to reuse one. */
export async function startUpload(abs: string): Promise<void> {
  await mkdir(path.dirname(abs), { recursive: true });
  await (await open(tmpOf(abs), 'wx')).close();
}

/**
 * Writes `chunk` at `offset` of the .tmp, cuts the file there and syncs it to the disk before the row may count it: a chunk
 * sent again after a lost answer overwrites what it wrote before instead of adding to it. The database row's byte count is
 * the truth; a .tmp shorter than that count lost bytes (a crash, a restore) and fails with code ESHORT, so the upload ends
 * instead of growing a hole. `live` throws once the caller's transaction is over, so a write that ran past it cuts nothing.
 */
export async function writeChunk(abs: string, offset: number, chunk: Uint8Array, live: () => void = () => undefined): Promise<void> {
  const fh = await open(tmpOf(abs), 'r+');
  try {
    if ((await fh.stat()).size < offset) throw Object.assign(new Error('the upload file is shorter than its row says'), { code: 'ESHORT' });
    let done = 0;
    while (done < chunk.byteLength) {
      live();
      done += (await fh.write(chunk, done, chunk.byteLength - done, offset + done)).bytesWritten;
    }
    live();
    await fh.truncate(offset + chunk.byteLength);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

/** True for a write whose .tmp is gone (ENOENT) or shorter than the row (ESHORT): the upload cannot go on. */
export const isLostFile = (e: unknown): boolean => ['ENOENT', 'ESHORT'].includes(String((e as { code?: unknown } | null)?.code));

/** True when the .tmp is an ISO media file (MP4 or QuickTime): the box type 'ftyp' at byte 4. */
export async function hasFtyp(abs: string): Promise<boolean> {
  const fh = await open(tmpOf(abs), 'r');
  try {
    const b = Buffer.alloc(8);
    const { bytesRead } = await fh.read(b, 0, 8, 0);
    return startsLikeVideo(b.subarray(0, bytesRead));
  } finally {
    await fh.close();
  }
}

/** The finished upload takes its final name. */
export const finishUpload = (abs: string): Promise<void> => rename(tmpOf(abs), abs);

/**
 * For a clip still UPLOADING: a file under its final name means the last chunk was renamed but its transaction never
 * committed (a crash, a lost connection). It goes back to .tmp, so that chunk can be sent again. Nothing to do otherwise.
 */
export async function reopenUpload(abs: string): Promise<void> {
  try {
    await rename(abs, tmpOf(abs));
  } catch (e) {
    if ((e as { code?: unknown }).code !== 'ENOENT') throw e;
  }
}

/**
 * Removes the file and its .tmp; a file already gone is fine. The .tmp goes first: a rename of it running at the same time
 * (a chunk that outlived its transaction) then has nothing to move, or has moved it already to the name removed second.
 */
export async function removeFile(abs: string): Promise<void> {
  await rm(tmpOf(abs), { force: true });
  await rm(abs, { force: true });
}

export type Range = { start: number; end: number };

/**
 * The one byte range a player asks for (`Range: bytes=a-b`, `a-`, or `-n`), clamped to the file. 'none' when there is no
 * header, or one this server ignores (another unit, several ranges, a malformed value): the whole file is sent. 'bad' when
 * the range lies outside the file (416).
 */
export function parseRange(header: string | null, size: number): Range | 'none' | 'bad' {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header ?? '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'none';
  if (size <= 0) return 'bad';
  if (m[1] === '') {
    const n = Number(m[2]);
    return n > 0 ? { start: Math.max(0, size - n), end: size - 1 } : 'bad';
  }
  const start = Number(m[1]);
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  return start < size && start <= end ? { start, end } : 'bad';
}

/**
 * A file answered as a player expects: 206 with Content-Range for a range, 200 whole otherwise, 416 outside the file.
 * Always with the type it was stored as and nosniff, so no browser reads a clip as a page.
 */
export function fileResponse(abs: string, size: number, type: string, rangeHeader: string | null, extra: Record<string, string> = {}): Response {
  const headers: Record<string, string> = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', ...extra };
  const r = parseRange(rangeHeader, size);
  if (r === 'bad') return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
  const { start, end } = r === 'none' ? { start: 0, end: size - 1 } : r;
  const body = size === 0 ? null : (Readable.toWeb(createReadStream(abs, { start, end })) as ReadableStream<Uint8Array>);
  return new Response(body, {
    status: r === 'none' ? 200 : 206,
    headers: { ...headers, 'content-length': String(size === 0 ? 0 : end - start + 1), ...(r === 'none' ? {} : { 'content-range': `bytes ${start}-${end}/${size}` }) },
  });
}
