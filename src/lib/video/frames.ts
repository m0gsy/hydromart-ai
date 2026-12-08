// AI-AK7b: a video as structured frames (the storyboard of the Desain Akrab, PDF page 18), and the one validator every
// writer and reader uses. Pure: no database. A row made before this has `frames = null` and readers show the old text.
import { ASPECTS } from './config';

/** What the frame shows besides its subtitle (PDF page 18): a headline, numbered steps, a line under them. Optional: stored rows without it stay valid. */
export type Screen = { headline?: string; steps?: string[]; note?: string };
export type Frame = {
  n: number;
  name: string;
  startSec: number;
  endSec: number;
  subtitle: string;
  motion: string[];
  aspect: (typeof ASPECTS)[number];
  screen?: Screen;
  /** The closing frame: logo, address, button, WhatsApp and the legal line, drawn by the kit's closing frame. */
  closing?: true;
  /** AI-18b: the id of the depot clip (video_clips) shown behind this frame; without it the kit design fills the frame. */
  clipId?: string;
};

/** A clip id as the database writes it (lower case): the render worker builds file paths from it. */
const CLIP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// AI-AK7b: the motion notes of the template's frames. They only guide the reading order (PDF page 18) and hold no figure.
export const MOTION_OPEN = ['Garis gelombang biru dan hijau masuk dari kiri, ease-out', 'Subtitle muncul utuh, tanpa efek ketik'];
export const MOTION_BODY = ['Subtitle tetap di tempat selama frame'];
export const MOTION_CLOSE = ['Tombol Jadwalkan konsultasi naik dan muncul, lalu diam sampai akhir', 'Nama badan usaha dan nomor STPW tampil sejak awal frame'];

/**
 * A subtitle is at most 2 lines (PDF page 18). `LINE` is how many characters one line holds at the kit's size; the PDF's
 * own sample subtitles (76 and 82 characters) wrap to 2 lines at these widths. ponytail: a character count, not a font measure.
 */
export const LINE: Record<Frame['aspect'], number> = { VERTICAL: 44, SQUARE: 44, WIDE: 48 };
export const SUBTITLE_MAX: Record<Frame['aspect'], number> = { VERTICAL: LINE.VERTICAL * 2, SQUARE: LINE.SQUARE * 2, WIDE: LINE.WIDE * 2 };
const MAX_FRAMES = 60;

const parseScreen = (v: unknown): Screen | null | undefined => {
  if (v === undefined) return undefined;
  const s = v as { headline?: unknown; steps?: unknown; note?: unknown } | null;
  if (!s || typeof s !== 'object' || Array.isArray(s) || Object.keys(s).some((k) => !['headline', 'steps', 'note'].includes(k))) return null;
  if (s.headline !== undefined && !(typeof s.headline === 'string' && s.headline.length >= 1 && s.headline.length <= 80)) return null;
  if (s.note !== undefined && !(typeof s.note === 'string' && s.note.length >= 1 && s.note.length <= 80)) return null;
  if (s.steps !== undefined && !(Array.isArray(s.steps) && s.steps.length >= 1 && s.steps.length <= 8 && s.steps.every((t) => typeof t === 'string' && t.length >= 1 && t.length <= 40))) return null;
  return s as Screen;
};

/** The lines of a frame's on-screen part, for the checks that read text. */
export const screenLines = (f: Pick<Frame, 'screen'>): string[] => [f.screen?.headline, ...(f.screen?.steps ?? []), f.screen?.note].filter((t): t is string => Boolean(t));

/** How many lines the words fill when wrapped greedily at `width` characters (a word longer than a line counts as one line of its own). */
export function lineCount(text: string, width: number): number {
  let lines = 1;
  let used = 0;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (used === 0) used = w.length;
    else if (used + 1 + w.length <= width) used += 1 + w.length;
    else {
      lines += 1;
      used = w.length;
    }
  }
  return lines;
}

const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length >= 1 && v.length <= max;
const isSec = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max && Math.abs(v * 10 - Math.round(v * 10)) < 1e-6;

/**
 * The frames of a video of `durationSec`, or null when the value is not a valid storyboard: `n` from 1 in order; each
 * `0 <= startSec < endSec <= durationSec`, in tenths of a second; within one aspect the frames run on from 0 with no gap
 * or overlap (the 16:9 cut of a video is its own timeline); a subtitle fills at most 2 lines.
 */
export function parseFrames(value: unknown, durationSec: number): Frame[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_FRAMES) return null;
  const next: Partial<Record<Frame['aspect'], number>> = {};
  const out: Frame[] = [];
  for (const [i, raw] of value.entries()) {
    const f = raw as Partial<Frame> | null;
    if (!f || typeof f !== 'object' || f.n !== i + 1 || !isStr(f.name, 40) || !f.aspect || !ASPECTS.includes(f.aspect)) return null;
    if (!isSec(f.startSec, durationSec) || !isSec(f.endSec, durationSec) || f.startSec >= f.endSec) return null;
    if (Math.abs(f.startSec - (next[f.aspect] ?? 0)) > 1e-6) return null;
    if (!isStr(f.subtitle, SUBTITLE_MAX[f.aspect])) return null;
    if (!Array.isArray(f.motion) || f.motion.length > 6 || !f.motion.every((m) => isStr(m, 200))) return null;
    const screen = parseScreen(f.screen);
    if (screen === null || (f.closing !== undefined && f.closing !== true)) return null;
    if (f.clipId !== undefined && !(typeof f.clipId === 'string' && CLIP_ID.test(f.clipId))) return null;
    next[f.aspect] = f.endSec;
    out.push({
      n: f.n,
      name: f.name,
      startSec: f.startSec,
      endSec: f.endSec,
      subtitle: f.subtitle,
      motion: f.motion,
      aspect: f.aspect,
      ...(screen ? { screen } : {}),
      ...(f.closing ? { closing: true as const } : {}),
      ...(f.clipId ? { clipId: f.clipId } : {}),
    });
  }
  return out;
}

/**
 * The words cut into pieces of at most 2 lines of the aspect, in order. AI-18b: and at most SUBTITLE_MAX characters, the
 * limit parseFrames holds: two full lines plus the space between them are one character more, and such a piece made the
 * whole storyboard invalid.
 */
export function chunkSubtitle(text: string, aspect: Frame['aspect'] = 'VERTICAL'): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const tryit = cur ? `${cur} ${w}` : w;
    if (cur && (lineCount(tryit, LINE[aspect]) > 2 || tryit.length > SUBTITLE_MAX[aspect])) {
      out.push(cur);
      cur = w;
    } else cur = tryit;
  }
  if (cur) out.push(cur);
  return out;
}

export type Segment = { name: string; text: string; motion: string[]; screen?: Screen; closing?: true };

/**
 * The template's frames: each segment (opening, one per claim, closing) is cut into subtitle-sized frames, and the whole
 * duration is shared out by length, in tenths of a second, every frame at least a tenth. Null when the result is not valid.
 */
export function templateFrames(segments: readonly Segment[], durationSec: number, aspect: Frame['aspect'] = 'VERTICAL'): Frame[] | null {
  const pieces = segments.flatMap((s) => chunkSubtitle(s.text, aspect).map((subtitle) => ({ s, subtitle })));
  const total = Math.round(durationSec * 10);
  const sum = pieces.reduce((a, p) => a + p.subtitle.length, 0);
  if (pieces.length === 0 || pieces.length > MAX_FRAMES || pieces.length > total) return null;
  let cum = 0;
  let prev = 0;
  const frames = pieces.map((p, i): Frame => {
    cum += p.subtitle.length;
    const first = i === 0 || pieces[i - 1]!.s !== p.s;
    const last = i === pieces.length - 1 || pieces[i + 1]!.s !== p.s;
    // A closing sentence longer than one subtitle closes on its LAST piece, with the closing motion notes: the kit's closing
    // frame ends the video and holds, after the pieces before it (the closing mark on the first piece put them after it).
    const notes = p.s.closing ? last : first;
    // Each frame ends at its share of the total, but leaves a tenth for every frame still to come.
    const end = i === pieces.length - 1 ? total : Math.min(Math.max(Math.round((total * cum) / sum), prev + 1), total - (pieces.length - 1 - i));
    const f: Frame = { n: i + 1, name: p.s.name, startSec: prev / 10, endSec: end / 10, subtitle: p.subtitle, motion: notes ? p.s.motion : [], aspect, ...(first && p.s.screen ? { screen: p.s.screen } : {}), ...(last && p.s.closing ? { closing: true as const } : {}) };
    prev = end;
    return f;
  });
  return parseFrames(frames, durationSec);
}

/** AI-18b: the clip ids on stored frames, read from any shape (an unreadable storyboard still names its clips). */
export const clipIdsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap((f: unknown) => {
        const c = f && typeof f === 'object' ? (f as { clipId?: unknown }).clipId : undefined;
        return typeof c === 'string' && CLIP_ID.test(c) ? [c] : [];
      })
    : [];

/**
 * AI-18b: the clips of `old` carried onto the frames of `next` that are the same frame (number, name, timing, aspect and
 * subtitle): an edit that rebuilds the storyboard without changing a frame keeps that frame's clip.
 */
export const keepClips = (next: Frame[], old: readonly Frame[] | null): Frame[] =>
  next.map((f) => {
    const o = old?.find((x) => x.n === f.n);
    return o?.clipId && o.name === f.name && o.startSec === f.startSec && o.endSec === f.endSec && o.aspect === f.aspect && o.subtitle === f.subtitle ? { ...f, clipId: o.clipId } : f;
  });

/** AI-18b: stored frames without their clips (a next version is filmed again). Anything else is returned as it is. */
export const withoutClips = (value: unknown): unknown =>
  Array.isArray(value) ? value.map((f: unknown) => (f && typeof f === 'object' && !Array.isArray(f) ? Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'clipId')) : f)) : value;

/**
 * AI-18b: the frames of an edited script, so an edit rebuilds the storyboard instead of dropping it. The body is cut into
 * sentences after . ! or ?; one sentence is the closing frame alone; two are Pembuka and Penutup; more are Pembuka, one Isi
 * per middle sentence and Penutup (closing), with the template's motion notes. The opening keeps `screen`, the on-screen
 * part of the old first frame. No clip is carried. Null when the words do not fit the duration.
 */
export function framesFromBody(body: string, durationSec: number, aspect: Frame['aspect'], screen?: Screen): Frame[] | null {
  const sentences = body.trim().split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length === 0) return null;
  const close = (text: string): Segment => ({ name: 'Penutup', text, motion: MOTION_CLOSE, closing: true });
  const segments: Segment[] =
    sentences.length === 1
      ? [close(sentences[0]!)]
      : [
          { name: 'Pembuka', text: sentences[0]!, motion: MOTION_OPEN, ...(screen ? { screen } : {}) },
          ...sentences.slice(1, -1).map((text): Segment => ({ name: 'Isi', text, motion: MOTION_BODY })),
          close(sentences[sentences.length - 1]!),
        ];
  return templateFrames(segments, durationSec, aspect);
}

/** The text of the frames that the wording and number checks read: the subtitles and what is on screen (names and motion notes are labels, not claims). */
export const framesText = (frames: readonly Frame[]): string => frames.flatMap((f) => [f.subtitle, ...screenLines(f)]).join(String.fromCharCode(10));
