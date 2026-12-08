import { describe, expect, it } from 'vitest';

import { type Alignment, alignmentFor, firstTimeline, frameShots, MAX_TEMPO, narrationText, subtitleParts, timeline } from './timeline';

// AI-18c: the frame timings from the narration's character timings (plan section 2.1). Boundaries are compared in whole
// frames of 30 fps, as the video cuts them.
const OPEN = 'Selamat datang di depot Hydromart.';
const MIDDLE = 'Air diisi di depan Anda.';
const CLOSE = 'Datang hari ini.';
const frames = (...subtitles: string[]) => subtitles.map((subtitle) => ({ subtitle }));
const THREE = frames(OPEN, MIDDLE, CLOSE);
const at30 = (secs: number[]) => secs.map((s) => Math.round(s * 30));

/**
 * Timings where frame k's first character is spoken at `starts[k]`, its characters (and the space after it) spread evenly
 * up to the next frame's start, and the last character ends at `end`.
 */
function speech(fs: readonly { subtitle: string }[], starts: number[], end: number): Alignment {
  const a: Alignment = { characters: [], character_start_times_seconds: [], character_end_times_seconds: [] };
  fs.forEach((f, k) => {
    const chars = Array.from(k < fs.length - 1 ? `${f.subtitle} ` : f.subtitle);
    const from = starts[k]!;
    const step = ((starts[k + 1] ?? end) - from) / chars.length;
    chars.forEach((c, i) => {
      a.characters.push(c);
      a.character_start_times_seconds.push(from + i * step);
      a.character_end_times_seconds.push(from + (i + 1) * step);
    });
  });
  return a;
}

describe('narrationText and firstTimeline', () => {
  it('joins the subtitles of one timeline with one space, which gives the body back', () => {
    expect(narrationText(THREE)).toBe(`${OPEN} ${MIDDLE} ${CLOSE}`);
  });
  it('takes the frames of the first aspect only', () => {
    const fs = [
      { n: 1, aspect: 'VERTICAL' as const },
      { n: 2, aspect: 'VERTICAL' as const },
      { n: 3, aspect: 'WIDE' as const },
    ];
    expect(firstTimeline(fs).map((f) => f.n)).toEqual([1, 2]);
    expect(firstTimeline([])).toEqual([]);
  });
});

describe('timeline', () => {
  it('fits: each frame comes in 0.15 s before its first word, the first at 0, and the end holds 2 s after the last word', () => {
    const t = timeline(THREE, speech(THREE, [0.2, 3.15, 6.15], 9), 9.4, 10);
    expect(t).toEqual({ ok: true, tempo: 1, starts: [0, 3, 6], lengthSec: 11 });
  });

  it('a speech up to 0.5 s past the plan is not sped up', () => {
    const t = timeline(THREE, speech(THREE, [0.2, 3.15, 6.15], 10.5), 10.6, 10);
    expect(t.ok && t.tempo).toBe(1);
  });

  it('speeds a speech that ends past the plan up to end 0.5 s after it, and every time with it (tempo 1.05)', () => {
    const t = timeline(THREE, speech(THREE, [0.2, 4.35, 8.55], 11.025), 11.2, 10);
    if (!t.ok) throw new Error('refused');
    expect(t.tempo).toBeCloseTo(1.05, 10);
    expect(at30(t.starts)).toEqual([0, 120, 240]);
    expect(Math.round(t.lengthSec * 30)).toBe(375);
  });

  it('refuses a speech that would need more than 1.10 (tempo 1.11)', () => {
    expect(MAX_TEMPO).toBe(1.1);
    expect(timeline(THREE, speech(THREE, [0.2, 4.35, 8.55], 11.655), 11.8, 10)).toEqual({ ok: false, code: 'NARRATION_TOO_LONG' });
    // Without timings, the length of the audio is the length of the speech.
    expect(timeline(THREE, null, 11.655, 10)).toEqual({ ok: false, code: 'NARRATION_TOO_LONG' });
  });

  it('without timings, a character is spoken at its share of the audio', () => {
    // 76 characters over 8 s: frame 2 starts at character 35, frame 3 at character 60.
    const t = timeline(THREE, null, 8, 10);
    if (!t.ok) throw new Error('refused');
    expect(t.tempo).toBe(1);
    expect(at30(t.starts)).toEqual([0, 106, 185]);
    expect(t.lengthSec).toBe(10);
  });

  it('uses the share of the audio too when the timings belong to another text', () => {
    const other = speech(frames(OPEN, MIDDLE, 'Datang besok.'), [0.2, 3.15, 6.15], 9);
    expect(timeline(THREE, other, 8, 10)).toEqual(timeline(THREE, null, 8, 10));
  });

  it('keeps a frame with a tiny subtitle 0.4 s on screen, and the one before the first too', () => {
    const fs = frames('Selamat datang.', 'Ya.', CLOSE);
    const t = timeline(fs, speech(fs, [0.2, 1.52, 1.62], 3), 3.2, 10);
    if (!t.ok) throw new Error('refused');
    expect(at30(t.starts)).toEqual([0, 41, 53]);
    const early = timeline(fs, speech(fs, [0, 0.1, 1.62], 3), 3.2, 10);
    expect(early.ok && at30(early.starts)).toEqual([0, 12, 44]);
  });

  it('ends no sooner than 0.4 s after the last frame starts, past the 2 s hold when the frames ran on', () => {
    // Ten tiny frames spoken within 0.5 s: each pushed 0.4 s after the one before, the last at 3.6 s.
    const fs = frames(...Array.from({ length: 10 }, () => 'Ya.'));
    const t = timeline(fs, speech(fs, Array.from({ length: 10 }, (_, k) => k / 100), 0.5), 0.6, 10);
    if (!t.ok) throw new Error('refused');
    expect(at30(t.starts)).toEqual([0, 12, 24, 36, 48, 60, 72, 84, 96, 108]);
    expect(t.lengthSec).toBe(4);
  });

  it('cuts a 16:9 timeline of the same words at its own subtitles, from the same timings', () => {
    const vertical = THREE;
    const wide = frames(`${OPEN} ${MIDDLE}`, CLOSE);
    expect(narrationText(wide)).toBe(narrationText(vertical));
    const timings = speech(vertical, [0.2, 3.15, 6.15], 9);
    const v = timeline(vertical, timings, 9.4, 10);
    const w = timeline(wide, timings, 9.4, 10);
    expect(v.ok && v.starts).toEqual([0, 3, 6]);
    expect(w).toEqual({ ok: true, tempo: 1, starts: [0, 6], lengthSec: 11 });
  });

  it('takes a speech of exactly 1.10, also when the division comes out a hair above it', () => {
    const exact = timeline(THREE, null, 11.55, 10);
    expect(exact.ok && exact.tempo).toBeCloseTo(1.1, 12);
    // 1.1 x 60.1 / 60.1 is 1.1000000000000003 in floating point.
    expect((1.1 * 60.1) / 60.1).toBeGreaterThan(MAX_TEMPO);
    expect(timeline(THREE, null, 1.1 * 60.1, 59.6).ok).toBe(true);
  });

  it('counts an emoji in an earlier frame as one character when it finds where the next frame starts', () => {
    const fs = frames(`Air ${String.fromCodePoint(0x1f4a7)} segar.`, CLOSE);
    const t = timeline(fs, speech(fs, [0.2, 3.15], 6), 6.2, 10);
    // Counted in UTF-16 units the emoji is two, and frame 2 would start on its second character (at 95).
    expect(t.ok && at30(t.starts)).toEqual([0, 90]);
  });

  it('times a single frame: it starts at 0 and the video ends 2 s after the last word', () => {
    const one = frames(OPEN);
    expect(timeline(one, speech(one, [0.2], 2.5), 2.6, 10)).toEqual({ ok: true, tempo: 1, starts: [0], lengthSec: 4.5 });
  });

  it('keeps the 0.4 s steps and the 2 s hold for an audio of no length', () => {
    expect(timeline(THREE, null, 0, 10)).toEqual({ ok: true, tempo: 1, starts: [0, 0.4, 0.8], lengthSec: 2 });
  });

  it('starts frames in order even when the timings go back in time', () => {
    const a = speech(THREE, [0.2, 3.15, 6.15], 9);
    const third = Array.from(`${OPEN} ${MIDDLE} `).length;
    a.character_start_times_seconds[third] = 1;
    const t = timeline(THREE, a, 9.4, 10);
    expect(t.ok && at30(t.starts)).toEqual([0, 90, 102]);
  });

  it('gives an empty subtitle (parseFrames refuses one) a real time, never NaN', () => {
    const fs = frames('Hai', '');
    const t = timeline(fs, speech(frames('Hai '), [0], 1), 1.1, 10);
    expect(t.ok && t.starts.every(Number.isFinite) && Number.isFinite(t.lengthSec)).toBe(true);
    const blank = timeline(frames('', ''), null, 1, 10);
    expect(blank.ok && [...blank.starts, blank.lengthSec].every(Number.isFinite)).toBe(true);
  });

  it('refuses no frames at all, and a length of audio or video that is not a length', () => {
    expect(() => timeline([], null, 1, 10)).toThrow('at least one frame');
    for (const [audio, video] of [
      [Number.NaN, 10],
      [-1, 10],
      [Number.POSITIVE_INFINITY, 10],
      [8, 0],
      [8, -1],
      [8, Number.NaN],
      [8, Number.POSITIVE_INFINITY],
    ]) {
      expect(() => timeline(THREE, null, audio!, video!), `${audio} ${video}`).toThrow('length of its audio and of its video');
    }
  });
});

describe('alignmentFor', () => {
  it('keeps timings of exactly this text, counted in characters (an emoji is one)', () => {
    const text = `Air ${String.fromCodePoint(0x1f4a7)} segar.`;
    const a = speech(frames(text), [0], 2);
    expect(a.characters).toHaveLength(Array.from(text).length);
    expect(alignmentFor(text, a)).toBe(a);
  });
  it('drops timings of another text, of another length, or none', () => {
    const a = speech(frames(OPEN), [0], 2);
    expect(alignmentFor(MIDDLE, a)).toBeNull();
    expect(alignmentFor(OPEN, { ...a, character_end_times_seconds: a.character_end_times_seconds.slice(1) })).toBeNull();
    expect(alignmentFor(OPEN, { ...a, characters: [...a.characters.slice(0, -1), 'x'] })).toBeNull();
    expect(alignmentFor(OPEN, null)).toBeNull();
    expect(alignmentFor('', { characters: [], character_start_times_seconds: [], character_end_times_seconds: [] })).toBeNull();
  });
});

describe('subtitleParts', () => {
  it('splits a subtitle into its words and the spaces between them, an emoji staying with its word', () => {
    const smile = String.fromCodePoint(0x1f642);
    expect(subtitleParts(`Halo  dunia ${smile}!`)).toEqual([
      { text: 'Halo', word: true },
      { text: '  ', word: false },
      { text: 'dunia', word: true },
      { text: ' ', word: false },
      { text: `${smile}!`, word: true },
    ]);
    expect(subtitleParts('Satu')).toEqual([{ text: 'Satu', word: true }]);
  });
});

describe('frameShots', () => {
  /** Timings given per character as [start, end] in seconds. */
  const timed = (text: string, times: [number, number][]): Alignment => ({
    characters: Array.from(text),
    character_start_times_seconds: times.map(([s]) => s),
    character_end_times_seconds: times.map(([, e]) => e),
  });
  const each = (from: number, n: number, step: number): [number, number][] => Array.from({ length: n }, (_, i) => [from + i * step, from + (i + 1) * step]);
  // "Satu" 0.30 to 0.50, a space, "dua" 0.60 to 0.90, a pause to 1.50, "Tiga" 1.50 to 1.90.
  const TWO = frames('Satu dua', 'Tiga');
  const SPOKEN = timed('Satu dua Tiga', [...each(0.3, 4, 0.05), [0.5, 0.6], ...each(0.6, 3, 0.1), [0.9, 1.5], ...each(1.5, 4, 0.1)]);
  const shotsOf = (durationSec: number, animated = [false, true]) => {
    const t = timeline(TWO, SPOKEN, 1.9, durationSec);
    if (!t.ok) throw new Error('no timeline');
    return { t, shots: frameShots(TWO, animated, SPOKEN, 1.9, t) };
  };

  it('lights each word from the picture its first character is spoken until the next word starts, the last one until it ends', () => {
    const { t, shots } = shotsOf(5);
    expect(at30(t.starts)).toEqual([0, 41]);
    // Frame 1 (still): nothing lit before "Satu", "Satu" at 0.30 s, "dua" at 0.60 s, out at 0.90 s.
    expect(shots[0]).toEqual([
      [0, -1],
      [9, 0],
      [18, 1],
      [27, -1],
    ]);
  });

  it('shoots every picture of a moving frame up to 800 ms with the word lit at each, and nothing past it that does not change', () => {
    const { shots } = shotsOf(5);
    // Frame 2 starts at picture 41: "Tiga" from 1.50 s (picture 45, its 4th) to 1.90 s (57, its 16th), all within the motion.
    expect(shots[1]).toEqual(Array.from({ length: 25 }, (_, p) => [p, p >= 4 && p < 16 ? 0 : -1]));
    // The same frame still: only where the word changes.
    expect(shotsOf(5, [false, false]).shots[1]).toEqual([
      [0, -1],
      [4, 0],
      [16, -1],
    ]);
  });

  it('counts the words on the sped-up clock of the video (tempo 1.0556)', () => {
    const { t, shots } = shotsOf(1.3);
    expect(t.tempo).toBeCloseTo(1.9 / 1.8, 9);
    expect(shots[0]).toEqual([
      [0, -1],
      [9, 0],
      [17, 1],
      [26, -1],
    ]);
  });

  it('lights the later of two words that start on the same picture, and one that started before its frame from picture 0', () => {
    const text = 'a b c';
    const a = timed(text, [[0.3, 0.31], [0.31, 0.315], [0.315, 0.32], [0.32, 0.5], [0.5, 0.6]]);
    expect(frameShots(frames(text), [false], a, 0.6, { tempo: 1, starts: [0], lengthSec: 3 })[0]).toEqual([
      [0, -1],
      [9, 1],
      [15, 2],
      [18, -1],
    ]);
    // A frame that comes in after its first words were spoken (the 0.4 s floor pushed it) lights the word of that moment from
    // its first picture: "b" (spoken from picture 9, the frame starts at 12), then "c" at 15, out at 18.
    expect(frameShots(frames(text), [false], a, 0.6, { tempo: 1, starts: [0.4], lengthSec: 3 })[0]).toEqual([
      [0, 1],
      [3, 2],
      [6, -1],
    ]);
  });

  it('finds the words of a later frame on their own characters after an emoji and a double space in an earlier one', () => {
    const smile = String.fromCodePoint(0x1f642);
    const two = frames(`Halo  ${smile} dunia`, 'Satu dua');
    // One character every 0.1 s: "Halo" from 0, the emoji (one character) at 0.6, "dunia" at 0.8, the joining space at
    // 1.3, "Satu" at 1.4, "dua" at 1.9 to 2.2.
    const text = narrationText(two);
    const a = timed(text, each(0, Array.from(text).length, 0.1));
    const [first, second] = frameShots(two, [false, false], a, 2.2, { tempo: 1, starts: [0, 1.2], lengthSec: 3 });
    // Frame 1 (pictures 0 to 35): "dunia" is still being said when frame 2 comes in, so it stays lit to the end.
    expect(first).toEqual([
      [0, 0],
      [18, 1],
      [24, 2],
    ]);
    // Frame 2 starts at picture 36: "Satu" at 42 (its 6th), "dua" at 57 (21st), out at 66 (30th).
    expect(second).toEqual([
      [0, -1],
      [6, 0],
      [21, 1],
      [30, -1],
    ]);
  });

  it('keeps every shot inside its frame, the first at picture 0 and the pictures rising, for any frame', () => {
    const t = timeline(THREE, speech(THREE, [0.2, 2.0, 3.6], 4.6), 4.6, 6);
    if (!t.ok) throw new Error('no timeline');
    const all = frameShots(THREE, [true, false, true], speech(THREE, [0.2, 2.0, 3.6], 4.6), 4.6, t);
    all.forEach((shots, k) => {
      const count = Math.round((t.starts[k + 1] ?? t.lengthSec) * 30) - Math.round(t.starts[k]! * 30);
      expect(shots[0]![0]).toBe(0);
      expect(shots.every(([p], i) => p < count && (i === 0 || p > shots[i - 1]![0]))).toBe(true);
      expect(shots.every(([, w]) => w >= -1 && w < subtitleParts(THREE[k]!.subtitle).filter((x) => x.word).length)).toBe(true);
    });
    // Every word of the middle (still) frame is lit once, in order; its last word is still being said when the next frame
    // comes in, so it stays lit to the frame's end.
    expect(all[1]!.map(([, w]) => w)).toEqual([-1, 0, 1, 2, 3, 4]);
  });
});
