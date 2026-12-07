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
