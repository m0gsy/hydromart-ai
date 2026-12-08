import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { SUBTITLE_MAX } from '@/lib/video/frames';
import { frameShots, MOTION_PICTURES } from '@/lib/video/timeline';

import { frameCount, MAX_SHOTS, parseJob } from './contract.mjs';

// AI-18e: the job the worker takes. render/fixtures/job.json is the web's own (src/lib/video/render.test.ts builds the same
// job), so the two sides agree on it; everything else a job may not be is refused here, one way at a time.
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/job.json', import.meta.url), 'utf8'));
const POST = '22222222-2222-4222-8222-222222222222';
const OTHER = '99999999-9999-4999-8999-999999999999';
const LETTERS = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const job = (over = {}) => ({ ...structuredClone(FIXTURE), ...over });
const frames = (...edit) => FIXTURE.frames.map((f, i) => ({ ...f, ...(edit[i] ?? {}) }));

describe('parseJob', () => {
  it('takes the fixture the web builds, and names its post folder', () => {
    expect(parseJob(job())).toEqual({ ...FIXTURE, post: POST });
    expect(parseJob(job({ width: 1920, height: 1080 }))).not.toBeNull();
    expect(parseJob(job({ width: 1080, height: 1080 }))).not.toBeNull();
    expect(parseJob(job({ tempo: 1.1 }))).not.toBeNull();
    // The web's own float noise past 1.1 (src/lib/video/timeline.ts TEMPO_EPSILON).
    expect(parseJob(job({ tempo: 1.1 + 1e-9 }))).not.toBeNull();
    expect(parseJob(job({ renderId: LETTERS, output: `${POST}/renders/${LETTERS}.mp4` }))).not.toBeNull();
    expect(parseJob(job({ audio: `${POST}/audio/${LETTERS}.mp3` }))).not.toBeNull();
    expect(parseJob(job({ frames: frames({ clip: `${POST}/clips/${LETTERS}.mp4` }) }))).not.toBeNull();
    expect(parseJob(job({ frames: frames({ clip: `${POST}/clips/44444444-4444-4444-8444-444444444444.mov` }) }))).not.toBeNull();
  });

  it('takes the longest job: 60 frames and 610 s, numbered up to 999', () => {
    const longest = Array.from({ length: 60 }, (_, i) => ({ n: i === 59 ? 999 : i + 1, startSec: i * 10, endSec: i === 59 ? 610 : (i + 1) * 10, clip: null, shots: [[0, -1]] }));
    expect(parseJob(job({ lengthSec: 610, frames: longest }))?.frames).toHaveLength(60);
    expect(parseJob(job({ lengthSec: 610, frames: longest.map((f, i) => (i === 59 ? { ...f, n: 1000 } : f)) }))).toBeNull();
  });

  it('refuses a path out of its post folder: traversal, an absolute path, another post, a name that is not the render', () => {
    for (const bad of [
      { audio: `${POST}/audio/../../etc/passwd.mp3` },
      { audio: `/data/video/${POST}/audio/33333333-3333-4333-8333-333333333333.mp3` },
      { audio: `${POST}/clips/33333333-3333-4333-8333-333333333333.mp3` },
      { output: `${POST}/renders/${OTHER}.mp4` },
      { output: `${OTHER}/renders/${FIXTURE.renderId}.mp4` },
      { output: `${POST}/renders/${FIXTURE.renderId}.mov` },
      { frames: frames({ clip: `${OTHER}/clips/44444444-4444-4444-8444-444444444444.mp4` }) },
      { frames: frames({ clip: `${POST}/clips/../audio/44444444-4444-4444-8444-444444444444.mp4` }) },
      { frames: frames({ clip: `${POST}/clips/44444444-4444-4444-8444-444444444444.mp3` }) },
      { frames: frames({ clip: `${POST}/clips/44444444-4444-4444-8444-44444444444.mp4` }) },
      { renderId: LETTERS.toUpperCase(), output: `${POST}/renders/${LETTERS.toUpperCase()}.mp4` },
      { audio: `${POST}/audio/${LETTERS.toUpperCase()}.mp3` },
      { frames: frames({ clip: `${POST}/clips/${LETTERS.toUpperCase()}.mp4` }) },
    ]) {
      expect(parseJob(job(bad)), JSON.stringify(bad)).toBeNull();
    }
  });

  it('refuses frames that are not back to back from 0 to the length, out of order, or shorter than one picture', () => {
    for (const bad of [
      frames({ startSec: 0.1 }),
      frames({}, { startSec: 1.4 }),
      frames({}, { startSec: 1.6 }),
      frames({ endSec: 3.2 }, { startSec: 3.2, endSec: 1.5 }),
      frames({}, {}, { endSec: 5.1 }),
      frames({}, { n: 1 }),
      frames({}, { endSec: 1.51, startSec: 1.5 }, { startSec: 1.51 }),
      [],
      Array.from({ length: 61 }, (_, i) => ({ n: i + 1, startSec: i / 10, endSec: (i + 1) / 10, clip: null, shots: [[0, -1]] })),
    ]) {
      expect(parseJob(job({ frames: bad })), JSON.stringify(bad)).toBeNull();
    }
    expect(parseJob(job({ lengthSec: 5.5 }))).toBeNull();
  });

  it('refuses a size, a rate, a tempo, a length or a token the web never sends, and keys it does not send', () => {
    for (const bad of [
      { width: 720, height: 1280 },
      { width: 1920, height: 1920 },
      { fps: 25 },
      { tempo: 0.9 },
      { tempo: 1.11 },
      { tempo: 1.1 + 1e-5 },
      { tempo: Number.NaN },
      { lengthSec: 0 },
      { lengthSec: 611, frames: frames({}, {}, { endSec: 611 }) },
      { token: 'short' },
      { token: `${FIXTURE.token}?` },
      { extra: true },
    ]) {
      expect(parseJob(job(bad)), JSON.stringify(bad)).toBeNull();
    }
    expect(parseJob(job({ frames: frames({ extra: 1 }) }))).toBeNull();
    // The frame shape before Tahap 1.
    expect(parseJob(job({ frames: FIXTURE.frames.map(({ shots, ...f }) => ({ ...f, animated: shots.length > 3 })) }))).toBeNull();
    const { token, ...noToken } = FIXTURE;
    expect(token).toBeTruthy();
    expect(parseJob(noToken)).toBeNull();
    for (const bad of [null, [], 'job', 1]) expect(parseJob(bad)).toBeNull();
  });
});

describe('parseJob: shots', () => {
  // Frame 2 of the fixture is 51 pictures long.
  const second = (shots) => job({ frames: frames({}, { shots }) });

  it('takes shots from picture 0, rising, inside the frame, a word from -1 to 99, up to 120 of them', () => {
    expect(parseJob(second([[0, -1]]))).not.toBeNull();
    expect(parseJob(second([[0, 0], [1, 99], [50, -1]]))).not.toBeNull();
    expect(parseJob(second(Array.from({ length: 51 }, (_, p) => [p, p % 3])))).not.toBeNull();
    const long = Array.from({ length: MAX_SHOTS }, (_, p) => [p, -1]);
    expect(parseJob(job({ lengthSec: 10, frames: frames({}, {}, { endSec: 10, shots: long }) }))).not.toBeNull();
    expect(parseJob(job({ lengthSec: 10, frames: frames({}, {}, { endSec: 10, shots: [...long, [MAX_SHOTS, -1]] }) }))).toBeNull();
  });

  it('takes the most shots the web can ask of one frame: a moving frame of the longest subtitle, 48 one-letter words', () => {
    const subtitle = Array.from({ length: 48 }, () => 'a').join(' ');
    expect(subtitle.length).toBeLessThanOrEqual(Math.max(...Object.values(SUBTITLE_MAX)));
    // Word j starts on picture 25 + j, after the motion, each on its own picture; the last one ends at picture 74.
    const starts = Array.from(subtitle, (_, i) => (25 + i / 2) / 30);
    const alignment = { characters: Array.from(subtitle), character_start_times_seconds: starts, character_end_times_seconds: starts.map((s) => s + 2 / 30) };
    const [shots] = frameShots([{ subtitle }], [true], alignment, 3, { tempo: 1, starts: [0], lengthSec: 10 });
    expect(shots).toHaveLength(MOTION_PICTURES + 1 + 48 + 1);
    expect(shots.length).toBeLessThanOrEqual(MAX_SHOTS);
    expect(parseJob(job({ lengthSec: 10, frames: frames({}, {}, { endSec: 10, shots }) }))).not.toBeNull();
  });

  it('refuses shots that are missing, do not start at 0, go back, repeat, run past the frame, or are not two whole numbers', () => {
    for (const bad of [
      undefined,
      null,
      [],
      'shots',
      [[1, 0]],
      [[0, 0], [5, 1], [5, 2]],
      [[0, 0], [5, 1], [4, 2]],
      [[0, 0], [51, 1]],
      [[0, 0], [-1, 1]],
      [[0, -2]],
      [[0, 100]],
      [[0, 0.5]],
      [[0.5, 0]],
      [[0, '1']],
      [[0, 0, 0]],
      [[0]],
      [{ p: 0, w: 0 }],
      [[0, Number.NaN]],
    ]) {
      expect(parseJob(second(bad)), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('frameCount', () => {
  it('counts whole pictures from 0, so the segments add up to the video', () => {
    expect(frameCount(0, 1.5)).toBe(45);
    expect(frameCount(1.5, 3.2)).toBe(51);
    expect(frameCount(3.2, 5)).toBe(54);
    expect([frameCount(0, 1.5), frameCount(1.5, 3.2), frameCount(3.2, 5)].reduce((a, b) => a + b)).toBe(150);
    expect(frameCount(0.1, 0.2) + frameCount(0.2, 0.3)).toBe(frameCount(0.1, 0.3));
  });
});
