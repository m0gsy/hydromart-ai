// AI-18b: a real depot clip behind a frame of a video post. A clip arrives in chunks of at most 8 MiB (src/lib/video/files.ts),
// each written where the row says the upload stands, so a dropped phone connection resumes instead of starting over. Only a
// VIDEO post in DRAFT or REJECTED takes clips, only a writer (mayWriteClaim) sends them, and only a READY clip of the same
// post goes on a frame. The uploader ticks that the clip was filmed at a Hydromart depot, shows no customer's face, and that
// the staff in it agreed (their consent is kept by the depot head); who ticked and when stays on the row.
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { mayWriteClaim } from '@/lib/claims/rules';

import { CHUNK_BYTES, cleanName, CLIP_TYPES, MAX_CLIP_BYTES } from './clip-rules';
import { renderEnabled } from './config';
import { absPath, finishUpload, hasFtyp, quotaFits, relPath, removeFile, startUpload, writeChunk } from './files';
import { parseFrames } from './frames';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ClipCode =
  | 'NOT_FOUND'
  | 'WRONG_STATE'
  | 'BAD_TYPE'
  | 'BAD_SIZE'
  | 'BAD_NAME'
  | 'NO_ATTEST'
  | 'QUOTA'
  | 'BAD_OFFSET'
  | 'OFFSET'
  | 'BAD_CHUNK'
  | 'OVERRUN'
  | 'NOT_VIDEO'
  | 'DONE';

/** What the uploader reads when a call is refused. */
export const CLIP_ERROR: Record<ClipCode, string> = {
  NOT_FOUND: 'Klip atau naskah video tidak ditemukan.',
  WRONG_STATE: 'Klip hanya bisa diunggah ke naskah video yang masih draf atau ditolak.',
  BAD_TYPE: 'Klip harus berkas video MP4 atau MOV dari ponsel.',
  BAD_SIZE: 'Klip paling besar 200 MB.',
  BAD_NAME: 'Nama berkas klip tidak terbaca.',
  NO_ATTEST: 'Centang dulu pernyataan bahwa klip direkam di depot Hydromart, tanpa wajah pelanggan, dan staf yang tampil sudah setuju.',
  QUOTA: 'Ruang video penuh (20 GB). Hapus klip lama atau tunggu pembersihan.',
  BAD_OFFSET: 'Potongan unggahan tidak terbaca. Coba unggah lagi.',
  OFFSET: 'Unggahan dilanjutkan dari bagian yang sudah tersimpan.',
  BAD_CHUNK: 'Potongan unggahan paling besar 8 MB. Coba unggah lagi.',
  OVERRUN: 'Berkas lebih besar dari yang disebutkan di awal. Unggah ulang klipnya.',
  NOT_VIDEO: 'Berkas ini bukan video MP4 atau MOV. Unggah ulang klipnya.',
  DONE: 'Klip ini sudah selesai diunggah.',
};

export type ClipFail = { ok: false; status: number; code: ClipCode; bytes?: number };
const fail = (status: number, code: ClipCode, bytes?: number): ClipFail => ({ ok: false, status, code, ...(bytes === undefined ? {} : { bytes }) });

type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

/** The post a clip call may touch: a VIDEO post, held against a status change until the transaction ends. */
async function editable(tx: Tx, contentId: string): Promise<ClipFail | null> {
  const [row] = await tx.$queryRaw<{ format: string; status: string }[]>`SELECT format::text, status::text FROM content_items WHERE id = ${contentId}::uuid FOR SHARE`;
  if (!row || row.format !== 'VIDEO') return fail(404, 'NOT_FOUND');
  if (row.status !== 'DRAFT' && row.status !== 'REJECTED') return fail(409, 'WRONG_STATE');
  return null;
}

/** POST: a new upload. Checks the tick, the type and the size, holds the quota for the whole declared size, and opens an empty .tmp. */
export async function beginClip(db: PrismaClient, who: Who, contentId: string, input: { name?: unknown; size?: unknown; type?: unknown; attest?: unknown }, now: Date = new Date()): Promise<{ ok: true; id: string } | ClipFail> {
  if (!UUID.test(contentId)) return fail(404, 'NOT_FOUND');
  if (input.attest !== true) return fail(400, 'NO_ATTEST');
  const ext = typeof input.type === 'string' ? CLIP_TYPES[input.type] : undefined;
  if (!ext) return fail(415, 'BAD_TYPE');
  const size = input.size;
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > MAX_CLIP_BYTES) return fail(413, 'BAD_SIZE');
  const name = cleanName(input.name);
  if (!name) return fail(400, 'BAD_NAME');
  const id = randomUUID();
  const abs = absPath(relPath(contentId.toLowerCase(), 'clips', id, ext));
  try {
    return await db.$transaction(async (tx) => {
      const stop = await editable(tx, contentId);
      if (stop) return stop;
      if (!(await quotaFits(tx, size))) return fail(507, 'QUOTA');
      await tx.videoClip.create({ data: { id, contentId, ext, declaredBytes: BigInt(size), originalName: name, attestedBy: who.sub, attestedAt: now } });
      await startUpload(abs);
      return { ok: true as const, id };
    });
  } catch (e) {
    await removeFile(abs).catch(() => undefined);
    throw e;
  }
}

/** The row of one clip of one post, locked for the rest of the transaction. */
async function lockClip(tx: Tx, contentId: string, clipId: string) {
  const [row] = await tx.$queryRaw<{ ext: 'mp4' | 'mov'; status: string; declared_bytes: bigint; bytes: bigint; purged_at: Date | null }[]>`
    SELECT ext, status::text, declared_bytes, bytes, purged_at FROM video_clips WHERE id = ${clipId}::uuid AND content_id = ${contentId}::uuid FOR UPDATE`;
  return row && !row.purged_at ? { ext: row.ext, status: row.status, declared: Number(row.declared_bytes), bytes: Number(row.bytes) } : null;
}

/**
 * PUT ?offset=N: one chunk. N must be where the upload stands (else 409 with that place, and the person's browser resumes
 * there). More bytes than declared end the upload (row and file go). The chunk that completes the file must start like an
 * MP4 or QuickTime file ('ftyp' at byte 4), else the upload ends the same way; then the file is renamed and the clip READY.
 */
export async function appendChunk(db: PrismaClient, contentId: string, clipId: string, offsetRaw: string | null, chunk: Uint8Array): Promise<{ ok: true; status: 'UPLOADING' | 'READY'; bytes: number } | ClipFail> {
  if (!UUID.test(contentId) || !UUID.test(clipId)) return fail(404, 'NOT_FOUND');
  if (!offsetRaw || !/^\d{1,10}$/.test(offsetRaw)) return fail(400, 'BAD_OFFSET');
  const offset = Number(offsetRaw);
  if (chunk.byteLength < 1 || chunk.byteLength > CHUNK_BYTES) return fail(413, 'BAD_CHUNK');
  let abs = '';
  const r = await db.$transaction(
    async (tx) => {
      const stop = await editable(tx, contentId);
      if (stop) return stop;
      const clip = await lockClip(tx, contentId, clipId);
      if (!clip) return fail(404, 'NOT_FOUND');
      abs = absPath(relPath(contentId.toLowerCase(), 'clips', clipId.toLowerCase(), clip.ext));
      if (clip.status === 'READY') return fail(409, 'DONE', clip.bytes);
      if (offset !== clip.bytes) return fail(409, 'OFFSET', clip.bytes);
      const end = offset + chunk.byteLength;
      if (end > clip.declared) {
        await tx.videoClip.delete({ where: { id: clipId } });
        return { ...fail(400, 'OVERRUN'), drop: true };
      }
      await writeChunk(abs, offset, chunk);
      if (end < clip.declared) {
        await tx.videoClip.update({ where: { id: clipId }, data: { bytes: BigInt(end) } });
        return { ok: true as const, status: 'UPLOADING' as const, bytes: end };
      }
      if (!(await hasFtyp(abs))) {
        await tx.videoClip.delete({ where: { id: clipId } });
        return { ...fail(415, 'NOT_VIDEO'), drop: true };
      }
      await tx.videoClip.update({ where: { id: clipId }, data: { bytes: BigInt(end), status: 'READY' } });
      return { ok: true as const, status: 'READY' as const, bytes: end };
    },
    { timeout: 60_000 },
  );
  if ('drop' in r) {
    await removeFile(abs);
    return fail(r.status, r.code);
  }
  if (r.ok && r.status === 'READY') {
    // After the commit: a clip is READY only once its file has its final name. If the rename fails the row goes too, and the
    // person uploads again; a READY row never points at a missing file because of this step.
    try {
      await finishUpload(abs);
    } catch (e) {
      await db.videoClip.delete({ where: { id: clipId } }).catch(() => undefined);
      await removeFile(abs).catch(() => undefined);
      throw e;
    }
  }
  return r;
}

/** GET status: where an upload stands, for a browser that reloaded to resume from. */
export async function clipStatus(db: PrismaClient, contentId: string, clipId: string): Promise<{ ok: true; status: string; bytes: number; declaredBytes: number } | ClipFail> {
  if (!UUID.test(contentId) || !UUID.test(clipId)) return fail(404, 'NOT_FOUND');
  const c = await db.videoClip.findFirst({ where: { id: clipId, contentId, purgedAt: null }, select: { status: true, bytes: true, declaredBytes: true } });
  return c ? { ok: true, status: c.status, bytes: Number(c.bytes), declaredBytes: Number(c.declaredBytes) } : fail(404, 'NOT_FOUND');
}

export type AttachResult = { ok: true; done: 'CLIP_ATTACHED' | 'CLIP_REMOVED'; id: string } | { ok: false; error: 'NOT_ALLOWED' | 'NO_ITEM' | 'WRONG_STATE' | 'NO_FRAME' | 'CLIP_NOT_READY' };

export const ATTACH_DONE: Record<string, string> = { CLIP_ATTACHED: 'Klip dipasang di frame.', CLIP_REMOVED: 'Klip dilepas dari frame. Frame memakai desain kit.' };
export const ATTACH_ERROR: Record<string, string> = {
  NOT_ALLOWED: 'Peran Anda tidak boleh memasang klip.',
  NO_ITEM: 'Naskah video tidak ditemukan.',
  WRONG_STATE: 'Klip hanya bisa dipasang selama naskah masih draf atau ditolak.',
  NO_FRAME: 'Frame itu tidak ada lagi. Muat ulang halaman.',
  CLIP_NOT_READY: 'Klip itu belum selesai diunggah, sudah dibersihkan, atau milik naskah lain.',
};

/**
 * Puts a READY clip of this post on frame `n`, or takes it off (null). The person becomes the post's last editor, so they
 * cannot also approve it (content_items_second_person). Only the frames JSON changes; the video lock allows it in DRAFT/REJECTED.
 */
export async function attachClip(db: PrismaClient, who: Who, access: TeamAccess, contentId: string, n: number, clipId: string | null): Promise<AttachResult> {
  if (!mayWriteClaim(access) || !renderEnabled()) return { ok: false, error: 'NOT_ALLOWED' };
  if (!UUID.test(contentId) || (clipId !== null && !UUID.test(clipId))) return { ok: false, error: 'NO_ITEM' };
  if (!Number.isInteger(n) || n < 1) return { ok: false, error: 'NO_FRAME' };
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${contentId}::uuid FOR UPDATE`;
    const item = await tx.contentItem.findUnique({ where: { id: contentId }, select: { format: true, status: true, videoAsset: { select: { frames: true, durationSec: true } } } });
    if (!item || item.format !== 'VIDEO' || !item.videoAsset) return { ok: false, error: 'NO_ITEM' } as const;
    if (item.status !== 'DRAFT' && item.status !== 'REJECTED') return { ok: false, error: 'WRONG_STATE' } as const;
    const frames = parseFrames(item.videoAsset.frames, item.videoAsset.durationSec);
    const at = frames ? frames.findIndex((f) => f.n === n) : -1;
    if (!frames || at < 0) return { ok: false, error: 'NO_FRAME' } as const;
    const id = clipId?.toLowerCase() ?? null;
    if (id && !(await tx.videoClip.findFirst({ where: { id, contentId, status: 'READY', purgedAt: null }, select: { id: true } }))) return { ok: false, error: 'CLIP_NOT_READY' } as const;
    const f = { ...frames[at]! };
    delete f.clipId;
    frames[at] = id ? { ...f, clipId: id } : f;
    await tx.$executeRaw`UPDATE video_assets SET frames = ${JSON.stringify(frames)}::jsonb WHERE content_id = ${contentId}::uuid`;
    await tx.contentItem.update({ where: { id: contentId }, data: { lastEditedBy: who.sub } });
    return { ok: true, done: id ? 'CLIP_ATTACHED' : 'CLIP_REMOVED', id: contentId } as const;
  });
}
