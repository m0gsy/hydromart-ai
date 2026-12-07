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

/** True when the bytes start like an ISO media file (MP4 or QuickTime): the box type 'ftyp' at byte 4. */
export const startsLikeVideo = (b: Uint8Array): boolean => b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70;

/**
 * Characters that show nothing or turn text around, so a name could pose as another: controls, the soft hyphen, zero-width
 * marks and joiners, line and paragraph separators, direction marks, embeddings, overrides and isolates, the byte order mark.
 * Built from code points, so this source holds no invisible character.
 */
const INVISIBLE = new RegExp(
  `[${[[0x00, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x2069], [0xfeff, 0xfeff]].map(([a, b]) => `${String.fromCodePoint(a!)}-${String.fromCodePoint(b!)}`).join('')}]`,
  'gu',
);

/** The file name as shown back to the person: the last part of the path, without INVISIBLE, at most 120 characters (code points, as the database counts them). */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const bare = (raw.split(/[\\/]/).pop() ?? '').replace(INVISIBLE, '').trim();
  const name = [...bare].slice(0, 120).join('').trim();
  return name.length >= 1 ? name : null;
}
