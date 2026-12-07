// AI-18b: a real depot clip behind a frame of a video post. A clip arrives in chunks of at most 8 MiB (src/lib/video/files.ts),
// each written where the row says the upload stands, so a dropped phone connection resumes instead of starting over. Only a
// VIDEO post in DRAFT or REJECTED takes clips, only a writer (mayWriteClaim) sends them, and only a READY clip of the same
// post goes on a frame. The uploader ticks that the clip was filmed at a Hydromart depot, shows no customer's face, and that
// the staff in it agreed (their consent is kept by the depot head); who ticked and when stays on the row, which the
// database keeps unchanged (video_clips_frozen), and only that person sends the upload's chunks. They also never approve
// a video that shows their clip (decideContent, video_clip_attester_not_approver).
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { mayWriteClaim } from '@/lib/claims/rules';

import { CHUNK_BYTES, cleanName, CLIP_TYPES, MAX_CLIP_BYTES, startsLikeVideo } from './clip-rules';
import { renderEnabled } from './config';
import { absPath, diskFree, DISK_RESERVE_BYTES, finishUpload, hasFtyp, isNoSpace, quotaFits, relPath, removeFile, reopenUpload, startUpload, videoDir, writeChunk } from './files';
import { parseFrames } from './frames';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Unfinished uploads one person may hold at once (each holds its declared size of the quota): enough for a storyboard's
 * frames uploaded side by side, and a cap on how much of the 20 GB one session can hold without sending anything.
 */
export const MAX_OPEN_UPLOADS = 6;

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
  | 'DONE'
  | 'DISK'
  | 'TOO_MANY';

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
  DISK: 'Penyimpanan server hampir penuh, jadi klip belum bisa diunggah. Kabari admin.',
  TOO_MANY: `Ada ${MAX_OPEN_UPLOADS} unggahan Anda yang belum selesai. Lanjutkan salah satunya dengan memilih berkas yang sama di frame-nya, atau tunggu sampai unggahan yang terputus dibersihkan sehari setelah dimulai.`,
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

/**
 * POST: a new upload. Checks the tick, the type and the size, the disk's free room, holds the quota for the whole declared
 * size, keeps the person under MAX_OPEN_UPLOADS, and opens an empty .tmp. `modified` is the file's own last-modified time
 * (File.lastModified), so the browser resumes only the same file.
 */
export async function beginClip(db: PrismaClient, who: Who, contentId: string, input: { name?: unknown; size?: unknown; type?: unknown; attest?: unknown; modified?: unknown }, now: Date = new Date()): Promise<{ ok: true; id: string } | ClipFail> {
  if (!UUID.test(contentId)) return fail(404, 'NOT_FOUND');
  if (input.attest !== true) return fail(400, 'NO_ATTEST');
  const ext = typeof input.type === 'string' ? CLIP_TYPES[input.type] : undefined;
  if (!ext) return fail(415, 'BAD_TYPE');
  const size = input.size;
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > MAX_CLIP_BYTES) return fail(413, 'BAD_SIZE');
  const name = cleanName(input.name);
  if (!name) return fail(400, 'BAD_NAME');
  const m = input.modified;
  const modified = typeof m === 'number' && Number.isSafeInteger(m) && m >= 0 ? BigInt(m) : null;
  const free = await diskFree(videoDir());
  if (free !== null && free - size < DISK_RESERVE_BYTES) return fail(507, 'DISK');
  const id = randomUUID();
  const abs = absPath(relPath(contentId.toLowerCase(), 'clips', id, ext));
  try {
    return await db.$transaction(async (tx) => {
      const stop = await editable(tx, contentId);
      if (stop) return stop;
      if (!(await quotaFits(tx, size))) return fail(507, 'QUOTA');
      // Counted under the quota's lock, so two uploads started at once cannot both take the last place.
      if ((await tx.videoClip.count({ where: { attestedBy: who.sub, status: 'UPLOADING', purgedAt: null } })) >= MAX_OPEN_UPLOADS) return fail(429, 'TOO_MANY');
      await tx.videoClip.create({ data: { id, contentId, ext, declaredBytes: BigInt(size), originalName: name, attestedBy: who.sub, attestedAt: now, sourceModifiedMs: modified } });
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
  const [row] = await tx.$queryRaw<{ ext: 'mp4' | 'mov'; status: string; declared_bytes: bigint; bytes: bigint; attested_by: string; purged_at: Date | null }[]>`
    SELECT ext, status::text, declared_bytes, bytes, attested_by::text, purged_at FROM video_clips WHERE id = ${clipId}::uuid AND content_id = ${contentId}::uuid FOR UPDATE`;
  return row && !row.purged_at ? { ext: row.ext, status: row.status, declared: Number(row.declared_bytes), bytes: Number(row.bytes), attestedBy: row.attested_by } : null;
}

/**
 * PUT ?offset=N: one chunk, from the person who started the upload. N must be where the upload stands (else 409 with that
 * place, and the person's browser resumes there). More bytes than declared, or a first chunk that does not start like an MP4
 * or QuickTime file, end the upload (row and file go); the chunk that completes the file is checked the same way. The file
 * then takes its final name inside the transaction, before the row says READY: a READY row always has its file, and if the
 * commit fails the next try of that chunk takes the file back (reopenUpload). A file that is gone ends the upload too.
 */
export async function appendChunk(db: PrismaClient, who: Who, contentId: string, clipId: string, offsetRaw: string | null, chunk: Uint8Array): Promise<{ ok: true; status: 'UPLOADING' | 'READY'; bytes: number } | ClipFail> {
  if (!UUID.test(contentId) || !UUID.test(clipId)) return fail(404, 'NOT_FOUND');
  if (!offsetRaw || !/^\d{1,10}$/.test(offsetRaw)) return fail(400, 'BAD_OFFSET');
  const offset = Number(offsetRaw);
  if (chunk.byteLength < 1 || chunk.byteLength > CHUNK_BYTES) return fail(413, 'BAD_CHUNK');
  let abs = '';
  let drop = false;
  let r: { ok: true; status: 'UPLOADING' | 'READY'; bytes: number } | ClipFail;
  try {
    r = await db.$transaction(
      async (tx) => {
        const stop = await editable(tx, contentId);
        if (stop) return stop;
        const clip = await lockClip(tx, contentId, clipId);
        if (!clip || clip.attestedBy !== who.sub) return fail(404, 'NOT_FOUND');
        abs = absPath(relPath(contentId.toLowerCase(), 'clips', clipId.toLowerCase(), clip.ext));
        if (clip.status === 'READY') return fail(409, 'DONE', clip.bytes);
        if (offset !== clip.bytes) return fail(409, 'OFFSET', clip.bytes);
        const end = offset + chunk.byteLength;
        const endUpload = async (refusal: ClipFail): Promise<ClipFail> => {
          await tx.videoClip.delete({ where: { id: clipId } });
          drop = true;
          return refusal;
        };
        if (end > clip.declared) return endUpload(fail(400, 'OVERRUN'));
        if (offset === 0 && chunk.byteLength >= 8 && !startsLikeVideo(chunk)) return endUpload(fail(415, 'NOT_VIDEO'));
        try {
          await reopenUpload(abs);
          await writeChunk(abs, offset, chunk);
        } catch (e) {
          if ((e as { code?: unknown }).code === 'ENOENT') return endUpload(fail(404, 'NOT_FOUND'));
          throw e;
        }
        if (end < clip.declared) {
          await tx.videoClip.update({ where: { id: clipId }, data: { bytes: BigInt(end) } });
          return { ok: true as const, status: 'UPLOADING' as const, bytes: end };
        }
        if (!(await hasFtyp(abs))) return endUpload(fail(415, 'NOT_VIDEO'));
        await finishUpload(abs);
        await tx.videoClip.update({ where: { id: clipId }, data: { bytes: BigInt(end), status: 'READY' } });
        return { ok: true as const, status: 'READY' as const, bytes: end };
      },
      { timeout: 60_000 },
    );
  } catch (e) {
    if (isNoSpace(e)) return fail(507, 'DISK');
    throw e;
  }
  // Only once the row is gone for good: a rolled-back delete keeps both.
  if (drop) await removeFile(abs).catch(() => undefined);
  return r;
}

/** GET status: where the person's own upload stands, for a browser that reloaded to resume from. */
export async function clipStatus(db: PrismaClient, who: Who, contentId: string, clipId: string): Promise<{ ok: true; status: string; bytes: number; declaredBytes: number } | ClipFail> {
  if (!UUID.test(contentId) || !UUID.test(clipId)) return fail(404, 'NOT_FOUND');
  const c = await db.videoClip.findFirst({ where: { id: clipId, contentId, attestedBy: who.sub, purgedAt: null }, select: { status: true, bytes: true, declaredBytes: true } });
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
