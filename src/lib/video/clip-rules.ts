// AI-18b: the limits of a depot clip, shared by the server and the uploader in the browser. Pure: no file, no database.

/** 200 MiB: the largest phone clip, as the database holds it (video_clips_shape). */
export const MAX_CLIP_BYTES = 209_715_200;
/** One upload call carries at most 8 MiB, so no request runs near the server's 300 s limit even on a phone's uplink. */
export const CHUNK_BYTES = 8 * 1024 * 1024;
/** A clip longer than this is refused when the video is made; the browser warns before uploading it. */
export const MAX_CLIP_SEC = 60;
/** The two clip types a phone records; the extension on disk follows the type. */
export const CLIP_TYPES: Readonly<Record<string, 'mp4' | 'mov'>> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' };

/** The tick the uploader must give, word for word (the video render plan, section 1). */
export const ATTEST_TEXT = 'Klip ini direkam di depot Hydromart, tanpa wajah pelanggan, dan staf yang tampil sudah setuju (persetujuan disimpan kepala depot).';

/**
 * The file name as shown back to the person: the last part of the path, without control or text-direction characters (no
 * name can pose as another), at most 120 characters (code points, as the database counts them).
 */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const bare = (raw.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, '').trim();
  const name = [...bare].slice(0, 120).join('').trim();
  return name.length >= 1 ? name : null;
}
