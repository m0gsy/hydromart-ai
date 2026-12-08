// AI-18c: when each frame of one aspect timeline starts in the finished video, read from the narration's character timings
// (plan section 2.1). Pure: no database, no file, no clock. Times come out in seconds on whole frames of 30 fps.
import type { Frame } from './frames';

export const FPS = 30;
/** A frame's picture comes in this long before its first word, so the eye is there before the voice. */
const LEAD_SEC = 0.15;
/** The shortest a frame stays on screen, however short its subtitle: 0.4 s. */
const MIN_FRAMES = 12;
/** How far the speech may run past the planned length before it is sped up. */
const SLACK_SEC = 0.5;
/** The most the speech is sped up (ffmpeg atempo); past it the script is too long for its duration. */
export const MAX_TEMPO = 1.1;
/** Room for float noise in the tempo: a speech of exactly 1.10 is not refused because a division came out a hair above it. */
const TEMPO_EPSILON = 1e-9;
/** The closing frame stays this long after the last word. */
const HOLD_SEC = 2;

/** ElevenLabs' character timings (with-timestamps): one entry per character of the text sent. */
export type Alignment = { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };

export type Timeline =
  | {
      ok: true;
      /** ffmpeg atempo: 1 when the speech fits the planned length. */
      tempo: number;
      /** When each frame starts, in their order; frame k ends where frame k + 1 starts. */
      starts: number[];
      /** The whole video: the last word, then the 2 s hold. The last frame ends here. */
      lengthSec: number;
    }
  | { ok: false; code: 'NARRATION_TOO_LONG' };

/** What is spoken over one aspect timeline: its subtitles joined by one space, which is the post's body. */
export const narrationText = (frames: readonly Pick<Frame, 'subtitle'>[]): string => frames.map((f) => f.subtitle).join(' ');

/** The frames of the post's first aspect timeline (a 16:9 cut of the same words is a timeline of its own). */
export const firstTimeline = <F extends Pick<Frame, 'aspect'>>(frames: readonly F[]): F[] => frames.filter((f) => f.aspect === frames[0]?.aspect);

/** The timings when they belong to exactly this text (one entry per character), else null. */
export function alignmentFor(text: string, a: Alignment | null): Alignment | null {
  const n = Array.from(text).length;
  return a && n > 0 && a.characters.length === n && a.character_start_times_seconds.length === n && a.character_end_times_seconds.length === n && a.characters.join('') === text ? a : null;
}

/**
 * The timeline of `frames` (one aspect) over speech `audioSec` long, planned at `durationSec`. Each frame starts LEAD_SEC
 * before its first character is spoken (the first at 0), at least MIN_FRAMES after the one before. Speech that ends more
 * than SLACK_SEC past the plan is sped up to end there, up to MAX_TEMPO. Without timings that belong to this text, a
 * character's time is its share of the whole audio.
 */
export function timeline(frames: readonly Pick<Frame, 'subtitle'>[], alignment: Alignment | null, audioSec: number, durationSec: number): Timeline {
  if (frames.length === 0) throw new Error('a timeline needs at least one frame');
  if (!Number.isFinite(audioSec) || audioSec < 0 || !Number.isFinite(durationSec) || durationSec <= 0) throw new Error('a timeline needs the length of its audio and of its video');
  const text = narrationText(frames);
  const total = Array.from(text).length;
  const a = alignmentFor(text, alignment);
  // An empty subtitle (parseFrames refuses one) starts where the text ends, never past it.
  const startOf = (i: number) => (a ? a.character_start_times_seconds[Math.min(i, total - 1)]! : (Math.min(i, total) / Math.max(total, 1)) * audioSec);
  const end = a ? a.character_end_times_seconds[total - 1]! : audioSec;
  const tempo = end <= durationSec + SLACK_SEC ? 1 : end / (durationSec + SLACK_SEC);
  if (tempo > MAX_TEMPO + TEMPO_EPSILON) return { ok: false, code: 'NARRATION_TOO_LONG' };
  // In whole frames, so every boundary lands on a frame of the video.
  const at: number[] = [];
  let char = 0;
  for (const f of frames) {
    const prev = at.at(-1);
    at.push(prev === undefined ? 0 : Math.max(Math.round(((startOf(char) - LEAD_SEC) / tempo) * FPS), prev + MIN_FRAMES));
    char += Array.from(f.subtitle).length + 1;
  }
  const length = Math.max(Math.round((end / tempo + HOLD_SEC) * FPS), at.at(-1)! + MIN_FRAMES);
  return { ok: true, tempo, starts: at.map((n) => n / FPS), lengthSec: length / FPS };
}

/**
 * A subtitle as it is drawn: its words and the spaces between them, in order. The render page lights word `w` of these, and
 * frameShots times word `w` of these: one split for both, so the word lit is the word spoken.
 */
export const subtitleParts = (text: string): { text: string; word: boolean }[] =>
  text
    .split(/(\s+)/)
    .filter(Boolean)
    .map((p) => ({ text: p, word: !/^\s/.test(p) }));

/** An animated frame (the opening and the closing) moves from picture 0 to picture 24 (800 ms), each one shot. */
export const MOTION_PICTURES = 24;

/** One shot of a frame: picture `p` of it (from 0), with word `w` of its subtitle lit (-1: none). */
export type Shot = [p: number, w: number];

/**
 * Where each frame's picture changes (Tahap 1, owner 8 Dec 2026): every picture of an animated frame's motion, and each
 * picture where the word lit changes. Word `w` is lit from the picture its first character is spoken until the next word
 * starts; the last word of a frame until its last character ends, then none. The times are the narration's own (the
 * timings ElevenLabs gave, sped up by `tempo`), counted on the same whole pictures as the timeline's; without timings that
 * belong to this text a character's time is its share of the audio, as in timeline. A shot that would draw what the shot
 * before it drew is left out. Pure.
 */
export function frameShots(frames: readonly Pick<Frame, 'subtitle'>[], animated: readonly boolean[], alignment: Alignment | null, audioSec: number, t: { tempo: number; starts: readonly number[]; lengthSec: number }): Shot[][] {
  const text = narrationText(frames);
  const total = Math.max(Array.from(text).length, 1);
  const a = alignmentFor(text, alignment);
  const startOf = (i: number) => (a ? a.character_start_times_seconds[i]! : (i / total) * audioSec);
  const endOf = (i: number) => (a ? a.character_end_times_seconds[i]! : ((i + 1) / total) * audioSec);
  const picture = (sec: number) => Math.round((sec / t.tempo) * FPS);
  let char = 0;
  return frames.map((f, k) => {
    const from = Math.round(t.starts[k]! * FPS);
    const count = Math.round((t.starts[k + 1] ?? t.lengthSec) * FPS) - from;
    const words: [number, number][] = [];
    let at = char;
    for (const part of subtitleParts(f.subtitle)) {
      const n = Array.from(part.text).length;
      if (part.word) words.push([picture(startOf(at)) - from, picture(endOf(at + n - 1)) - from]);
      at += n;
    }
    char += Array.from(f.subtitle).length + 1;
    const last = words.at(-1);
    const off = last ? Math.max(last[1], last[0] + 1) : 0;
    const lit = (p: number) => {
      let w = -1;
      for (const [i, [s]] of words.entries()) if (s <= p) w = i;
      return w === words.length - 1 && p >= off ? -1 : w;
    };
    const moving = animated[k] === true;
    const changes = [0, ...(moving ? Array.from({ length: MOTION_PICTURES }, (_, i) => i + 1) : []), ...words.map(([s]) => s), off];
    const pictures = [...new Set(changes)].filter((p) => p >= 0 && p < count).sort((x, y) => x - y);
    const shots: Shot[] = [];
    for (const p of pictures) {
      const w = lit(p);
      // Past the motion only the word lit changes the picture.
      if (shots.length > 0 && !(moving && p <= MOTION_PICTURES) && shots.at(-1)![1] === w) continue;
      shots.push([p, w]);
    }
    return shots;
  });
}
