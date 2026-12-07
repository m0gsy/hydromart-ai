import { describe, expect, it } from 'vitest';

import { type Alignment, alignmentFor, firstTimeline, MAX_TEMPO, narrationText, timeline } from './timeline';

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

  it('refuses no frames at all', () => {
    expect(() => timeline([], null, 1, 10)).toThrow('at least one frame');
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
  });
});
