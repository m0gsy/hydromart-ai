// AI-18e: the render worker (plan sections 2 and 4, V4). One job at a time over node:http on the private network only:
// POST /render with `Bearer RENDER_TOKEN` (compared in constant time) takes a job the web built (contract.mjs), shoots each
// frame of the web's token-only page /render/<render>/<n> with Chromium, builds the MP4 with ffmpeg on the shared volume and
// answers how big and how long it is. 409 while a job runs. A job ends itself at 12 minutes, killing Chromium and ffmpeg (the
// web waits 13, its reaper 15). It holds no database credential and no vendor key: its one secret is RENDER_TOKEN, and
// Chromium may load nothing but PAGE_ORIGIN. Scratch lives on the volume under _work/<render>/ (tmpfs would count against the
// container's memory) and goes at the end of every job; the MP4 is written beside it and renamed into place whole.
import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { FPS, frameCount, parseJob } from './contract.mjs';
import { concatList, finalArgs, probeArgs, segmentArgs, shotTimes } from './graph.mjs';

/** A job's own limit; the web gives up at 13 minutes and reaps at 15. */
export const JOB_MS = 12 * 60_000;
/** After the limit, how long a job may take to put itself away; past it the process exits and Docker starts it again. */
const GRACE_MS = 30_000;
/** A job is a few KiB (60 frames at most). */
const MAX_JOB_BYTES = 64 * 1024;
/** A clip may run 60 s (plan section 3, CLIP_BAD); a phone's "1:00" is often a few frames over. */
const CLIP_MAX_SEC = 60.5;
const CLIP_MIN_SIDE = 480;
const PAGE_MS = 60_000;

/** A failure the web knows by its code (src/lib/video/render.ts WORKER_CODES). `why` is for the log, never the token. */
export class Refusal extends Error {
  constructor(code, why) {
    super(why);
    this.code = code;
  }
}

const digest = (text) => createHash('sha256').update(text, 'utf8').digest();
const pad = (n) => `${n}`.padStart(3, '0');
const isFile = (file) => stat(file).then((s) => s.isFile(), () => false);
const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/** A bare http origin (no path, query, fragment or user), or null. */
export function bareOrigin(raw) {
  try {
    const u = new URL(`${raw ?? ''}`.trim());
    return u.protocol === 'http:' && u.pathname === '/' && !u.search && !u.hash && !u.username && !u.password ? u.origin : null;
  } catch {
    return null;
  }
}

/** Runs ffmpeg or ffprobe; its standard output (up to 1 MiB) when it exits 0, else a RENDER_FAILED with its last error lines. */
export function runTool(cmd, args, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { signal, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => {
      if (out.length < 1 << 20) out += c;
    });
    child.stderr.on('data', (c) => {
      err = `${err}${c}`.slice(-2000);
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Refusal('RENDER_FAILED', `${cmd} exited ${code}: ${err.trim().split('\n').slice(-3).join(' | ')}`))));
  });
}

/** Chromium for the shots (plan section 4, V4); puppeteer-core is loaded only here, so the tests need none. */
export async function launchChromium({ chromium, width, height }) {
  const { default: puppeteer } = await import('puppeteer-core');
  return puppeteer.launch({
    executablePath: chromium,
    headless: true,
    // No sandbox: no user namespaces under cap_drop ALL, and the page is the web's own internal page.
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none'],
    defaultViewport: { width, height, deviceScaleFactor: 1 },
  });
}

/** A clip ffmpeg can use: on the volume (else CLIP_MISSING), readable, at most 60 s, its short side at least 480 px (else CLIP_BAD). */
async function checkClip(file, signal, run) {
  if (!(await isFile(file))) throw new Refusal('CLIP_MISSING', 'a clip is not on the volume');
  let info;
  try {
    info = JSON.parse(await run('ffprobe', probeArgs(file), signal));
  } catch (e) {
    if (signal.aborted) throw e;
    throw new Refusal('CLIP_BAD', 'a clip cannot be read');
  }
  const video = info?.streams?.find((s) => s.codec_type === 'video');
  const seconds = Number(info?.format?.duration);
  if (!video || !(Math.min(video.width, video.height) >= CLIP_MIN_SIDE)) throw new Refusal('CLIP_BAD', 'a clip has no picture of 480 px or more');
  if (!(seconds > 0 && seconds <= CLIP_MAX_SEC)) throw new Refusal('CLIP_BAD', `a clip runs ${seconds} s`);
}

/**
 * Every shot of the job, frame by frame, with one Chromium that is closed before ffmpeg starts (the two never hold memory at
 * once). Each frame's page must answer 200 (a render that is no longer running answers 404); the fonts are loaded before each
 * shot; a frame with a clip is shot without a background. Returns, per frame, the PNG or the pattern of its sequence.
 */
async function shootFrames(job, work, { pageOrigin, chromium, signal, launch }) {
  const browser = await launch({ chromium, width: job.width, height: job.height });
  const kill = () => browser.process()?.kill('SIGKILL');
  signal.addEventListener('abort', kill, { once: true });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    // Nothing but the web's own page and its assets: any other origin is refused before it is asked.
    page.on('request', (r) => void (originOf(r.url()) === pageOrigin ? r.continue() : r.abort()).catch(() => undefined));
    const shots = [];
    for (const [k, f] of job.frames.entries()) {
      for (const [i, t] of shotTimes(f.animated).entries()) {
        signal.throwIfAborted();
        const url = new URL(`/render/${job.renderId}/${f.n}`, pageOrigin);
        url.searchParams.set('k', job.token);
        if (t !== null) url.searchParams.set('t', `${t}`);
        url.searchParams.set('clip', f.clip ? '1' : '0');
        const res = await page.goto(url.href, { waitUntil: 'load', timeout: PAGE_MS });
        if (res?.status() !== 200) throw new Refusal('RENDER_FAILED', `the page of frame ${f.n} answered ${res?.status() ?? 'nothing'}`);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.screenshot({ path: path.join(work, `f${pad(k)}-${pad(i)}.png`), type: 'png', omitBackground: f.clip !== null });
      }
      shots.push(path.join(work, f.animated ? `f${pad(k)}-%03d.png` : `f${pad(k)}-000.png`));
    }
    return shots;
  } finally {
    signal.removeEventListener('abort', kill);
    await browser.close().catch(kill);
  }
}

/** How long the MP4 runs, from ffprobe; RENDER_FAILED unless it holds H.264 picture and AAC sound. */
async function probeVideo(file, signal, run) {
  const info = JSON.parse(await run('ffprobe', probeArgs(file), signal));
  const codecs = (info?.streams ?? []).map((s) => `${s.codec_type}:${s.codec_name}`);
  if (!codecs.includes('video:h264') || !codecs.includes('audio:aac')) throw new Refusal('RENDER_FAILED', `the video holds ${codecs.join(', ')}`);
  return Number(info.format?.duration);
}

/**
 * Makes the MP4 of `job` (parsed by contract.mjs) under `dataDir` and returns its size and length. The narration and every
 * clip are checked first, then the shots, one segment per frame, the join with the narration, ffprobe (the length within one
 * frame of the job's), and the rename into place. The scratch folder goes however it ends.
 */
export async function makeVideo(job, { dataDir, pageOrigin, chromium, signal, launch = launchChromium, run = runTool }) {
  const abs = (rel) => path.join(dataDir, rel);
  const work = path.join(dataDir, '_work', job.renderId);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  try {
    if (!(await isFile(abs(job.audio)))) throw new Refusal('RENDER_FAILED', 'the narration is not on the volume');
    for (const clip of new Set(job.frames.flatMap((f) => (f.clip ? [f.clip] : [])))) await checkClip(abs(clip), signal, run);
    const shots = await shootFrames(job, work, { pageOrigin, chromium, signal, launch });
    const segments = [];
    for (const [k, f] of job.frames.entries()) {
      const out = path.join(work, `seg-${pad(k)}.mp4`);
      const count = frameCount(f.startSec, f.endSec);
      await run('ffmpeg', segmentArgs({ width: job.width, height: job.height, count, first: k === 0, last: k === job.frames.length - 1, shot: shots[k], animated: f.animated, clip: f.clip ? abs(f.clip) : null, out }), signal);
      segments.push(out);
    }
    const list = path.join(work, 'list.txt');
    await writeFile(list, concatList(segments));
    const tmp = path.join(work, `${job.renderId}.mp4.tmp`);
    await run('ffmpeg', finalArgs({ list, audio: abs(job.audio), tempo: job.tempo, lengthSec: job.lengthSec, out: tmp }), signal);
    const seconds = await probeVideo(tmp, signal, run);
    if (!(Math.abs(seconds - job.lengthSec) <= 1 / FPS + 1e-6)) throw new Refusal('RENDER_FAILED', `the video runs ${seconds} s, the job ${job.lengthSec} s`);
    const output = abs(job.output);
    await mkdir(path.dirname(output), { recursive: true });
    await rename(tmp, output);
    return { bytes: (await stat(output)).size, durationMs: Math.round(seconds * 1000) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Reads a request body as JSON, up to `max` bytes; null when it is longer (read no further) or not JSON. */
async function readJson(req, max) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) return null;
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

const answer = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

/**
 * The worker's HTTP server. `run(job, signal)` makes the video (makeVideo); the signal goes at `jobMs`, when the answer is
 * RENDER_FAILED at once. A job that has not put itself away `graceMs` later makes the process exit (Docker restarts it), so a
 * stuck Chromium or ffmpeg never keeps the worker busy for good.
 */
export function renderServer({ token, run, jobMs = JOB_MS, graceMs = GRACE_MS, exit = (code) => process.exit(code), log = console }) {
  const want = digest(`Bearer ${token}`);
  let busy = false;
  async function handle(req, res) {
    if (req.method === 'GET' && req.url === '/health') return answer(res, 200, { ok: true, busy });
    if (req.method !== 'POST' || req.url !== '/render') return answer(res, 404, { ok: false });
    if (!timingSafeEqual(digest(`${req.headers.authorization ?? ''}`), want)) return answer(res, 401, { ok: false, code: 'RENDER_FAILED' });
    if (busy) return answer(res, 409, { ok: false, code: 'BUSY' });
    busy = true;
    try {
      const job = parseJob(await readJson(req, MAX_JOB_BYTES));
      if (!job) return answer(res, 400, { ok: false, code: 'RENDER_FAILED' });
      const started = Date.now();
      const ac = new AbortController();
      const work = Promise.resolve()
        .then(() => run(job, ac.signal))
        .then(
          (v) => ({ ok: true, bytes: v.bytes, durationMs: v.durationMs }),
          (e) => ({ ok: false, code: e instanceof Refusal ? e.code : 'RENDER_FAILED', why: e instanceof Refusal ? e.message : (e?.name ?? 'error') }),
        );
      let timer;
      const late = new Promise((r) => {
        timer = setTimeout(() => {
          ac.abort();
          r({ ok: false, code: 'RENDER_FAILED', why: 'the job ran out of time' });
        }, jobMs);
      });
      const result = await Promise.race([work, late]);
      clearTimeout(timer);
      const took = `${Math.round((Date.now() - started) / 100) / 10} s`;
      if (result.ok) log.info(`render ${job.renderId}: done in ${took}, ${result.bytes} bytes`);
      else log.error(`render ${job.renderId}: ${result.code} after ${took} (${result.why})`);
      answer(res, result.ok ? 200 : 422, result.ok ? { ok: true, bytes: result.bytes, durationMs: result.durationMs } : { ok: false, code: result.code });
      // The next job waits until this one has put itself away; one stuck past the grace ends the process.
      const stuck = setTimeout(() => {
        log.error(`render ${job.renderId}: still not put away ${graceMs} ms after its end; exiting so Docker starts the worker again`);
        exit(1);
      }, graceMs);
      await work;
      clearTimeout(stuck);
    } finally {
      busy = false;
    }
  }
  return createServer((req, res) => {
    handle(req, res).catch((e) => {
      log.error(`render: ${e?.name ?? 'error'} while answering`);
      if (!res.headersSent) answer(res, 500, { ok: false, code: 'RENDER_FAILED' });
    });
  });
}

/** The worker as the image runs it: RENDER_TOKEN, PAGE_ORIGIN (the web on the private network), VIDEO_DATA_DIR, CHROMIUM_PATH. */
export function start(env = process.env) {
  const token = `${env.RENDER_TOKEN ?? ''}`.trim();
  const pageOrigin = bareOrigin(env.PAGE_ORIGIN);
  if (token.length < 32 || !pageOrigin || !env.CHROMIUM_PATH) {
    console.error('render: RENDER_TOKEN (32 characters or more), PAGE_ORIGIN (a bare http origin) and CHROMIUM_PATH must be set');
    process.exit(1);
  }
  const dataDir = env.VIDEO_DATA_DIR || '/data/video';
  const port = Number(env.PORT) || 3100;
  const server = renderServer({ token, run: (job, signal) => makeVideo(job, { dataDir, pageOrigin, chromium: env.CHROMIUM_PATH, signal }) });
  server.listen(port, '0.0.0.0', () => console.info(`render: listening on ${port}`));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
