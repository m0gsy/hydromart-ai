import { describe, expect, it } from 'vitest';

import { claimProblem } from '@/lib/claims/rules';
import { parseFrames } from '@/lib/video/frames';
import { textHash } from '@/lib/video/narration';
import { renderJob } from '@/lib/video/render';
import { alignmentFor, narrationText, timeline } from '@/lib/video/timeline';

import { frameCount, parseJob } from '../../render/contract.mjs';
import { alignmentOf, framesOf, seedSql, SPEECH_SEC, STPW, textOf } from './render-seed.mjs';

// AI-18e: the rows the render end to end seeds, held to the app's own rules, so a change on either side fails here and not
// as a FAILED render in CI: the frames parse, the hash is the one the web looks the narration up by, the timings belong to
// the text, the timeline is 3 s of speech plus the 2 s hold, and the job the web builds from it passes the worker's contract
// with the clip frame and the closing frame moving, every word lit in turn, and three segments of 150 pictures in all.
const ID = {
  post: 'aaaaaaaa-0000-4000-8000-000000000001',
  clip: 'aaaaaaaa-0000-4000-8000-000000000002',
  audio: 'aaaaaaaa-0000-4000-8000-000000000003',
  claim: 'aaaaaaaa-0000-4000-8000-000000000004',
  writer: 'aaaaaaaa-0000-4000-8000-000000000005',
  approver: 'aaaaaaaa-0000-4000-8000-000000000006',
};
const RENDER = 'aaaaaaaa-0000-4000-8000-000000000007';
const SEED = { ...ID, day: '2026-12-12', from: '2026-12-07', clipBytes: 1234, audioBytes: 48_000, voice: 'civoice', model: 'eleven_multilingual_v2' };

describe('the render end to end seed', () => {
  const frames = parseFrames(framesOf(ID.clip), 600);
  const text = textOf(framesOf(ID.clip));

  it('writes frames the app parses, and the narration under the hash and timings the web looks for', () => {
    expect(frames).not.toBeNull();
    expect(text).toBe(narrationText(frames));
    expect(alignmentFor(text, alignmentOf(text))).not.toBeNull();
    expect(alignmentOf(text).character_end_times_seconds.at(-1)).toBe(SPEECH_SEC);
    const sql = seedSql(SEED);
    expect(sql).toContain(`'${textHash(text)}'`);
    expect(sql).toContain(`${Array.from(text).length}, 48000, 3000,`);
    expect(sql.split('\n')).toHaveLength(8);
  });

  it('times a 5 s video of three frames, which the worker takes with the clip frame moving', () => {
    const t = timeline(frames, alignmentOf(text), SPEECH_SEC, Math.max(...frames.map((f) => f.endSec)));
    expect(t).toMatchObject({ ok: true, tempo: 1, lengthSec: 5 });
    const clips = new Map([[ID.clip, `${ID.post}/clips/${ID.clip}.mp4`]]);
    const job = renderJob({ renderId: RENDER, contentId: ID.post, aspect: 'VERTICAL', token: 'a'.repeat(43), audioId: ID.audio, frames, clips, alignment: alignmentOf(text), audioSec: SPEECH_SEC, tempo: t.tempo, starts: t.starts, lengthSec: t.lengthSec });
    const parsed = parseJob(JSON.parse(JSON.stringify(job)));
    expect(parsed).not.toBeNull();
    // The clip frame and the closing frame move (their first 25 pictures all shot); each word of every frame is lit in turn.
    const moving = (f) => f.shots.length >= 25 && f.shots.slice(0, 25).every(([p], i) => p === i);
    expect(parsed.frames.map((f) => [f.clip !== null, moving(f)])).toEqual([
      [true, true],
      [false, false],
      [false, true],
    ]);
    // The still frame from picture 37 (1.233 s): "Air" lit at pictures 41 to 45, "depan" at 57 to 63, the times
    // render-check.mjs reads the lit word's side at in CI (1.45 s, 1.95 s).
    expect([Math.round(parsed.frames[1].startSec * 30), parsed.frames[1].shots]).toEqual([37, [[0, -1], [4, 0], [9, 1], [16, 2], [20, 3], [27, 4]]]);
    expect(parsed.frames.reduce((sum, f) => sum + frameCount(f.startSec, f.endSec), 0)).toBe(150);
  });

  it('seeds an STPW claim the company-fact rules take, as the database CHECK does', () => {
    expect(claimProblem({ text: STPW, category: 'LAINNYA', sourceKind: 'DOKUMEN', sourceRef: 'Dokumen resmi', sourceSha256: null, validFrom: SEED.from, validTo: null, figureKey: 'perusahaan.stpw', prospectusVersionId: null })).toBeNull();
    expect(seedSql(SEED)).toContain(`'${STPW}', 'LAINNYA', 'DOKUMEN', 'Dokumen resmi', '${SEED.from}', '${ID.writer}', 'perusahaan.stpw'`);
  });

  it('refuses a value that could break the SQL', () => {
    expect(() => seedSql({ ...SEED, post: "x'); DROP TABLE claims; --" })).toThrow();
    expect(() => seedSql({ ...SEED, day: '2026-12-12; --' })).toThrow();
    expect(() => seedSql({ ...SEED, clipBytes: Number.NaN })).toThrow();
    expect(() => seedSql({ ...SEED, voice: "v'" })).toThrow();
  });
});
