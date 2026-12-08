// AI-18e (CI only): the worker's own makeVideo with the real ffmpeg and ffprobe, Chromium's shots stood in by plain PNGs, on
// what the render end to end leaves out: the wide and the square size, a narration sped up (atempo), an animated opening
// shorter than its motion, fading in (cut after 12 of its 25 shots: its pictures are counted, while which shots they are is
// graph.test.mjs's, the stand-in's shots being alike), a .mov clip shorter than its frame (its last picture held), a clip
// of one picture, and 10-bit HEVC clips as phones film them, a 4K one stored on its side (the rotation in its metadata must
// stand it up) and the largest the worker takes (4096 x 2304), the costliest to fit in a vertical video, all under the
// worker's memory limit (CI runs it with the staging worker's 1024m and no swap), and a clip that must grow by 6 % over its
// frame (Tahap 1). Four clips must be refused as CLIP_BAD,
// the refusal naming the size measured, and make nothing: 8K, 4096 x 3072 (past the 4096 x 2304 box), and two that code
// 8K and crop themselves to 1280 x 720, the size plain ffprobe gives: an H.264 in a .mov and an HEVC. Each video is checked
// as render-check.mjs checks the end to end's, then the pictures that show the hold and the rotation are read. Names every
// difference, then exits 1.
// Usage: node graph-check.mjs make <dir>   (the inputs; with no memory limit, since x265 needs more than the worker)
//        node graph-check.mjs run <dir> [server.mjs]
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { lumaAt, read, verdict } from './render-check.mjs';

const POST = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const uuid = (n) => `bbbbbbbb-bbbb-4bbb-8bbb-${`${n}`.padStart(12, '0')}`;
const CLIP = {
  short: `${POST}/clips/${uuid(1)}.mov`,
  still: `${POST}/clips/${uuid(2)}.mp4`,
  side: `${POST}/clips/${uuid(3)}.mp4`,
  wide4k: `${POST}/clips/${uuid(4)}.mp4`,
  huge: `${POST}/clips/${uuid(5)}.mp4`,
  box: `${POST}/clips/${uuid(6)}.mp4`,
  cropped: `${POST}/clips/${uuid(7)}.mov`,
  cropped265: `${POST}/clips/${uuid(8)}.mp4`,
  edge: `${POST}/clips/${uuid(9)}.mp4`,
};
const SIZES = ['1920x1080', '1080x1920', '1080x1080'];
const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];

/**
 * Frames as [seconds, clip, animated]; `looks` are [at, crop, least, most, what] luma bounds read off the video (the kit's
 * teal is about 120, so a bound that leaves it out shows the clip); a job with `refused` must end with that code, its message
 * naming the size in `says`, and make nothing.
 */
const JOBS = [
  {
    name: 'wide',
    size: '1920x1080',
    tempo: 1.04,
    frames: [
      [0.4, null, true],
      [1.5, CLIP.short, false],
      [1, CLIP.still, true],
    ],
    looks: [
      [1.7, null, 200, 255, "the 0.9 s clip's last (white) picture held to its frame's end"],
      [2.2, null, 50, 90, 'the clip of one (dark grey) picture held'],
    ],
  },
  {
    name: 'tall',
    size: '1080x1920',
    tempo: 1,
    frames: [
      [1.5, CLIP.side, false],
      [1.5, CLIP.wide4k, false],
      [1, null, false],
    ],
    looks: [
      [0.75, 'iw:ih/4:0:0', 0, 40, 'the phone clip stood up: black across the top'],
      [0.75, 'iw:ih/4:0:ih*3/4', 200, 255, 'the phone clip stood up: white across the bottom'],
    ],
  },
  { name: 'square', size: '1080x1080', tempo: 1, frames: [[1.5, CLIP.wide4k, true]], looks: [] },
  {
    // Tahap 1: a clip grows from 100 % to 106 % over its frame. Its 24 px white border around a dark grey inside shows on the
    // left edge as the frame starts and has gone past it (about 32 px a side at 106 % of 1080) as it ends; a clip left at 100 %
    // keeps it white.
    name: 'zoom',
    size: '1080x1920',
    tempo: 1,
    frames: [
      [0.5, null, false],
      [2, CLIP.edge, false],
      [0.5, null, false],
    ],
    looks: [
      [0.55, '12:400:0:760', 200, 255, "the clip's white border at its frame's start"],
      [2.45, '12:400:0:760', 50, 90, "the clip grown past its border at its frame's end: its dark grey inside on the edge"],
    ],
  },
  { name: '8K', size: '1080x1080', tempo: 1, frames: [[1, CLIP.huge, false]], looks: [], refused: 'CLIP_BAD', says: '7680x4320' },
  { name: 'past the box', size: '1080x1920', tempo: 1, frames: [[1, CLIP.box, false]], looks: [], refused: 'CLIP_BAD', says: '4096x3072' },
  { name: 'cropped 8K', size: '1920x1080', tempo: 1, frames: [[1, CLIP.cropped, false]], looks: [], refused: 'CLIP_BAD', says: '8192x4320' },
  { name: 'cropped 8K HEVC', size: '1080x1920', tempo: 1, frames: [[1, CLIP.cropped265, false]], looks: [], refused: 'CLIP_BAD', says: '7680x4320' },
];

const ff = (args) => execFileSync('ffmpeg', [...QUIET, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
/** A file's streams; `coded`, at the size their decoder allocates (as the worker measures a clip: probeArgs). */
const probe = (file, coded = false) =>
  JSON.parse(execFileSync('ffprobe', ['-v', 'error', ...(coded ? ['-flags2', '+ignorecrop'] : []), '-print_format', 'json', '-show_streams', file], { encoding: 'utf8' }));
const sizeOf = (s) => `${s?.width}x${s?.height}`;
const lengthOf = (j) => j.frames.reduce((s, [sec]) => s + sec, 0);

/** The inputs under `dir`: the stand-in shots, the clips and one narration per job. */
async function make(dir) {
  // Clips as a phone films them: an H.264 stand-in would measure the worker's memory at half a 10-bit HEVC clip's.
  if (!execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).includes(' libx265 ')) throw new Error('this ffmpeg has no libx265 to film the phone clips');
  await mkdir(path.join(dir, 'png'), { recursive: true });
  for (const sub of ['clips', 'audio']) await mkdir(path.join(dir, POST, sub), { recursive: true });
  for (const s of SIZES) {
    ff(['-f', 'lavfi', '-i', `color=c=0x2a9d8f:s=${s}`, '-frames:v', '1', path.join(dir, 'png', `kit-${s}.png`)]);
    // Shot without a background over a clip: clear but for a small box in the middle, off the parts the checks read.
    ff(['-f', 'lavfi', '-i', `color=c=black@0:s=${s},format=rgba,drawbox=x=iw/2-20:y=ih/2-20:w=40:h=40:color=0x2a9d8f:t=fill`, '-frames:v', '1', path.join(dir, 'png', `clear-${s}.png`)]);
  }
  const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
  ff(['-f', 'lavfi', '-i', 'color=c=white:s=1280x720:r=25:d=0.9', ...h264, '-f', 'mov', path.join(dir, CLIP.short)]);
  ff(['-f', 'lavfi', '-i', 'color=c=0x404040:s=1920x1080:r=30', '-frames:v', '1', ...h264, path.join(dir, CLIP.still)]);
  ff(['-f', 'lavfi', '-i', 'color=c=white:s=1080x1920:r=30:d=2.5,drawbox=x=24:y=24:w=1032:h=1872:color=0x404040:t=fill', ...h264, path.join(dir, CLIP.edge)]);
  // As a phone films: HEVC at 10 bit (twice the memory of 8 bit per picture).
  const phone = ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p10le'];
  // A phone held upright stores a landscape picture and the turn in its metadata: left half white, right half black, which
  // stood up puts black across the top of the frame and white across the bottom; left lying, both in every row.
  const lying = path.join(dir, 'lying.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=black:s=3840x2160:r=30:d=2,drawbox=x=0:y=0:w=1920:h=2160:color=white:t=fill', ...phone, lying]);
  ff(['-display_rotation:v:0', '90', '-i', lying, '-c', 'copy', path.join(dir, CLIP.side)]);
  const turn = probe(path.join(dir, CLIP.side)).streams[0]?.side_data_list?.find((d) => d.side_data_type === 'Display Matrix')?.rotation;
  if (Math.abs(turn) !== 90) throw new Error(`the phone clip carries no turn of 90 degrees (${turn})`);
  // The most picture the worker takes, landscape: in a vertical video it is cut to under a third of its width.
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=4096x2304:r=30:d=2', ...phone, path.join(dir, CLIP.wide4k)]);
  for (const c of [CLIP.side, CLIP.wide4k]) {
    const s = probe(path.join(dir, c)).streams[0];
    if (s?.codec_name !== 'hevc' || s?.pix_fmt !== 'yuv420p10le') throw new Error(`a phone clip that is not 10-bit HEVC: ${s?.codec_name} ${s?.pix_fmt}`);
  }
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=7680x4320:r=30', '-frames:v', '1', ...phone, path.join(dir, CLIP.huge)]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=4096x3072:r=30', '-frames:v', '1', ...phone, path.join(dir, CLIP.box)]);
  // Clips that code 8K and crop themselves to 1280 x 720 in their own bitstream: the size every plain probe gives, the
  // decoder allocating 8K all the same. An H.264 (its SPS cropping) put in a .mov that says 1280 x 720 too, and an HEVC
  // (its conformance window).
  const coded = path.join(dir, 'coded8k.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=8192x4320:r=30', '-frames:v', '1', ...h264, '-x264-params', 'crop-rect=0,0,6912,3600', coded]);
  ff(['-i', coded, '-c', 'copy', '-f', 'mov', path.join(dir, CLIP.cropped)]);
  ff(['-i', path.join(dir, CLIP.huge), '-c', 'copy', '-bsf:v', 'hevc_metadata=crop_right=6400:crop_bottom=3600', path.join(dir, CLIP.cropped265)]);
  for (const [clip, codes] of [
    [CLIP.cropped, '8192x4320'],
    [CLIP.cropped265, '7680x4320'],
  ]) {
    const [shown, allocated] = [false, true].map((c) => sizeOf(probe(path.join(dir, clip), c).streams[0]));
    if (shown !== '1280x720' || allocated !== codes) throw new Error(`${clip} shows ${shown} and codes ${allocated}, not 1280x720 and ${codes}`);
  }
  for (const [k, j] of JOBS.entries()) {
    ff(['-f', 'lavfi', '-i', `sine=frequency=440:duration=${lengthOf(j) * j.tempo + 0.5}`, '-c:a', 'libmp3lame', '-b:a', '128k', path.join(dir, POST, 'audio', `${uuid(10 + k)}.mp3`)]);
  }
  const clips = Object.values(CLIP).map((c) => probe(path.join(dir, c), true).streams[0]).map((s) => `${s.codec_name} ${s.pix_fmt} ${sizeOf(s)}`);
  console.log(`graph check: inputs made; clips as coded ${clips.join(', ')}; the phone clip turned ${turn}`);
}

/** Chromium stood in: every shot is the plain PNG of the job's size, clear when the frame has a clip. */
const standIn =
  (dir) =>
  async ({ width, height }) => {
    const page = {
      setBypassServiceWorker: async () => undefined,
      setRequestInterception: async () => undefined,
      on: () => undefined,
      goto: async () => ({ status: () => 200 }),
      waitForFunction: async () => undefined,
      evaluate: async () => undefined,
      screenshot: ({ path: to, omitBackground }) => copyFile(path.join(dir, 'png', `${omitBackground ? 'clear' : 'kit'}-${width}x${height}.png`), to),
    };
    return { process: () => null, newPage: async () => page, close: async () => undefined };
  };

/** The container's highest memory use so far, in MiB (cgroup v2), or null where it cannot be read. */
const peakMiB = async () => {
  try {
    return Math.round(Number(await readFile('/sys/fs/cgroup/memory.peak', 'utf8')) / 1024 ** 2);
  } catch {
    return null;
  }
};

async function run(dir, server) {
  const serverUrl = pathToFileURL(server).href;
  const { makeVideo } = await import(serverUrl);
  const { parseJob } = await import(new URL('./contract.mjs', serverUrl).href);
  const wrong = [];
  for (const [k, j] of JOBS.entries()) {
    const [width, height] = j.size.split('x').map(Number);
    const lengthSec = lengthOf(j);
    const renderId = uuid(20 + k);
    let at = 0;
    const frames = j.frames.map(([sec, clip, animated], i) => {
      // A moving frame is shot on each picture of its motion that it has (25 at most); a still one once.
      const shots = Array.from({ length: animated ? Math.min(25, Math.round(sec * 30)) : 1 }, (_, p) => [p, -1]);
      const f = { n: i + 1, startSec: at, endSec: at + sec, clip, shots };
      at += sec;
      return f;
    });
    const job = parseJob({ renderId, width, height, fps: 30, token: 'g'.repeat(43), audio: `${POST}/audio/${uuid(10 + k)}.mp3`, tempo: j.tempo, lengthSec, output: `${POST}/renders/${renderId}.mp4`, frames });
    if (!job) {
      wrong.push(`${j.name}: a job on the contract`);
      continue;
    }
    const started = Date.now();
    const file = path.join(dir, job.output);
    let made;
    try {
      made = await makeVideo(job, { dataDir: dir, pageOrigin: 'http://aiweb:3000', chromium: 'stand-in', signal: new AbortController().signal, launch: standIn(dir) });
    } catch (e) {
      const ok = j.refused && e?.code === j.refused && `${e?.message}`.includes(`(${j.says})`) && !(await stat(file).catch(() => null));
      if (!ok) wrong.push(`${j.name}: ${j.refused ? `${j.refused} naming ${j.says}, and no file` : 'the video made'}, not ${e?.code ?? e?.name}: ${e?.message}`);
      console.log(`graph check: ${j.name} ended ${e?.code ?? e?.name} after ${(Date.now() - started) / 1000} s (${e?.message}), memory peak ${await peakMiB()} MiB`);
      continue;
    }
    if (j.refused) {
      wrong.push(`${j.name}: ${j.refused}, not a video`);
      continue;
    }
    const seen = read(file, [0.75, lengthSec - 0.75]);
    const extra = {};
    for (const [t, crop, least, most, what] of j.looks) {
      const y = lumaAt(file, t, crop);
      extra[`${t}${crop ? ` ${crop}` : ''}`] = y;
      if (!(y !== null && y >= least && y <= most)) wrong.push(`${j.name}: ${what}: mean luma at ${t} s from ${least} to ${most}, not ${y}`);
    }
    for (const why of verdict(seen, { width, height, pictures: Math.round(lengthSec * 30), seconds: lengthSec, bytes: made.bytes })) wrong.push(`${j.name}: ${why}`);
    console.log(`graph check: ${j.name} made in ${(Date.now() - started) / 1000} s, memory peak ${await peakMiB()} MiB: ${JSON.stringify({ ...seen, meanVolume: `${seen.meanVolume}`, extra })}`);
  }
  return wrong;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, dir, server = '/render/server.mjs'] = process.argv.slice(2);
  if (mode === 'make' && dir) {
    await make(dir);
  } else if (mode === 'run' && dir) {
    const wrong = await run(dir, server);
    for (const why of wrong) console.error(`graph check: wants ${why}`);
    if (wrong.length > 0) process.exitCode = 1;
  } else {
    console.error('usage: node graph-check.mjs make <dir> | run <dir> [server.mjs]');
    process.exitCode = 1;
  }
}
