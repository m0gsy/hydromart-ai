// AI-AK7b: a video as structured frames (the storyboard of the Desain Akrab, PDF page 18), and the one validator every
// writer and reader uses. Pure: no database. A row made before this has `frames = null` and readers show the old text.
import { ASPECTS } from './config';

export type Frame = { n: number; name: string; startSec: number; endSec: number; subtitle: string; motion: string[]; aspect: (typeof ASPECTS)[number] };

/**
 * A subtitle is at most 2 lines (PDF page 18). `LINE` is how many characters one line holds at the kit's size; the PDF's
 * own sample subtitles (76 and 82 characters) wrap to 2 lines at these widths. ponytail: a character count, not a font measure.
 */
export const LINE: Record<Frame['aspect'], number> = { VERTICAL: 44, SQUARE: 44, WIDE: 48 };
export const SUBTITLE_MAX: Record<Frame['aspect'], number> = { VERTICAL: LINE.VERTICAL * 2, SQUARE: LINE.SQUARE * 2, WIDE: LINE.WIDE * 2 };
const MAX_FRAMES = 60;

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
    next[f.aspect] = f.endSec;
    out.push({ n: f.n, name: f.name, startSec: f.startSec, endSec: f.endSec, subtitle: f.subtitle, motion: f.motion, aspect: f.aspect });
  }
  return out;
}

/** The words cut into pieces of at most 2 lines of the aspect, in order. */
export function chunkSubtitle(text: string, aspect: Frame['aspect'] = 'VERTICAL'): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const tryit = cur ? `${cur} ${w}` : w;
    if (cur && lineCount(tryit, LINE[aspect]) > 2) {
      out.push(cur);
      cur = w;
    } else cur = tryit;
  }
  if (cur) out.push(cur);
  return out;
}

export type Segment = { name: string; text: string; motion: string[] };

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
    // Each frame ends at its share of the total, but leaves a tenth for every frame still to come.
    const end = i === pieces.length - 1 ? total : Math.min(Math.max(Math.round((total * cum) / sum), prev + 1), total - (pieces.length - 1 - i));
    const f: Frame = { n: i + 1, name: p.s.name, startSec: prev / 10, endSec: end / 10, subtitle: p.subtitle, motion: i === 0 || pieces[i - 1]!.s !== p.s ? p.s.motion : [], aspect };
    prev = end;
    return f;
  });
  return parseFrames(frames, durationSec);
}

/** The text of the frames that the wording and number checks read: the subtitles (names and motion notes are labels, not claims). */
export const framesText = (frames: readonly Frame[]): string => frames.map((f) => f.subtitle).join('\n');
