// AI-18e: the render worker (plan sections 2 and 4, V4). One job at a time over node:http on the private network only:
// POST /render with `Bearer RENDER_TOKEN` (compared in constant time) takes a job the web built (contract.mjs), shoots each
// frame of the web's token-only page /render/<render>/<n> with Chromium, builds the MP4 with ffmpeg on the shared volume and
// answers how big and how long it is. 409 while a job runs. A job ends itself at 12 minutes, killing Chromium and ffmpeg (the
// web waits 13, its reaper 15). It holds no database credential and no vendor key: its one secret is RENDER_TOKEN, and
// Chromium may load nothing but PAGE_ORIGIN. Scratch lives on the volume under _work/<render>/ (tmpfs would count against the
// container's memory) and goes at the end of every job, and all of it when the process starts; the MP4 is written beside it
// and renamed into place whole.
import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { FPS, frameCount, parseJob } from './contract.mjs';
import { concatList, finalArgs, pictureMs, probeArgs, segmentArgs, shotList } from './graph.mjs';

/** A job's own limit; the web gives up at 13 minutes and reaps at 15 (src/lib/video/render.ts). */
export const JOB_MS = 12 * 60_000;
/** After the limit, how long a job may take to put itself away; past it the process exits and Docker starts it again. */
export const GRACE_MS = 30_000;
/** A job is a few KiB: 60 frames at most, 120 shots each at most (contract.mjs). */
export const MAX_JOB_BYTES = 256 * 1024;
/** A clip may run 60 s (plan section 3, CLIP_BAD); a phone's "1:00" is often a few frames over. */
const CLIP_MAX_SEC = 60.5;
const CLIP_MIN_SIDE = 480;
/**
 * 4K at most: within 4096 x 2304 either way up (a phone's 3840 x 2160 and 4096 x 2160 with room for its coding's padding),
 * measured as the decoder allocates the picture (probeArgs). The video is 1080 at most, and the worker's memory holds a 4K
 * 10-bit HEVC clip (CI measures it: scripts/video-e2e/graph-check.mjs) but not an 8K one (1.1 GiB measured, over 1024m).
 */
const CLIP_MAX_LONG = 4096;
const CLIP_MAX_SHORT = 2304;
const PAGE_MS = 60_000;
/** How long Chromium has to close before it is killed. */
const CLOSE_MS = 10_000;
/** How long a request may take to arrive whole (the web sends a few KiB at once); headers first. */
const REQUEST_MS = 15_000;
const HEADERS_MS = 10_000;
/** What is kept of a tool's standard output: ffprobe's JSON of one file is a few KiB. */
const MAX_OUT = 1 << 20;
/**
 * Room the volume must have before a job starts: the 2 GB the web keeps free for everything else on the disk
 * (src/lib/video/files.ts DISK_RESERVE_BYTES) and about 1 GB for the job's shots, segments and MP4.
 */
export const MIN_FREE_BYTES = 3 * 1024 ** 3;
const DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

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

/** A bare http origin (no path, query, fragment or user) on a name or an IPv4 address, or null: Chromium's resolver rules are proven for those (chromium-check.mjs). */
export function bareOrigin(raw) {
  try {
    const u = new URL(`${raw ?? ''}`.trim());
    return u.protocol === 'http:' && !u.hostname.startsWith('[') && u.pathname === '/' && !u.search && !u.hash && !u.username && !u.password ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * What Chromium, ffmpeg and ffprobe get of the environment: where the tools are and a home, never RENDER_TOKEN. (They run as
 * the same user as node, so this keeps the token out of their own environment, not out of reach of a process that takes
 * one of them over; on the private network the token only lets one post jobs to this worker.)
 */
export const childEnv = (env = process.env) => ({ PATH: env.PATH ?? DEFAULT_PATH, HOME: env.HOME ?? '/tmp' });

/** Runs ffmpeg or ffprobe; its standard output (up to 1 MiB) when it exits 0, else a RENDER_FAILED with its last error lines. */
export function runTool(cmd, args, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { signal, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'], env: childEnv() });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => {
      if (out.length < MAX_OUT) out = `${out}${c}`.slice(0, MAX_OUT);
    });
    child.stderr.on('data', (c) => {
      err = `${err}${c}`.slice(-2000);
    });
    child.on('error', reject);
    child.on('close', (code, sig) => (code === 0 ? resolve(out) : reject(new Refusal('RENDER_FAILED', `${cmd} exited ${code ?? sig}: ${err.trim().split('\n').slice(-3).join(' | ')}`))));
  });
}

/**
 * Chromium's switches. No sandbox: there are no user namespaces under cap_drop ALL, and the page is the web's own internal
 * page. Request interception (shootFrames) holds what the page asks for; beneath it, every host but the page's resolves to
 * nothing (host names and IP addresses alike, WebSocket included: CI's chromium-check.mjs holds it) and WebRTC sends nothing
 * outside a proxy, so not even a script on the page could reach another service of the private network.
 */
export const chromiumArgs = (pageOrigin) => [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--font-render-hinting=none',
  `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE ${new URL(pageOrigin).hostname}`,
  '--force-webrtc-ip-handling-policy',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
];

/** Chromium for the shots (plan section 4, V4); puppeteer-core is loaded only here, so the tests need none. */
export async function launchChromium({ chromium, width, height, pageOrigin }) {
  const { default: puppeteer } = await import('puppeteer-core');
  return puppeteer.launch({ executablePath: chromium, headless: true, args: chromiumArgs(pageOrigin), env: childEnv(), defaultViewport: { width, height, deviceScaleFactor: 1 } });
}

/**
 * The tab loads the web's own page and its assets, nothing else: any other origin is refused before it is asked, and no
 * service worker answers in the network's place. (A WebSocket passes no interception: chromiumArgs' resolver rules hold it.)
 */
export async function guardPage(page, pageOrigin) {
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (r) => void (originOf(r.url()) === pageOrigin ? r.continue() : r.abort()).catch(() => undefined));
  return page;
}

/**
 * A clip ffmpeg can use: on the volume (else CLIP_MISSING), readable, at most 60 s, its first video stream that is not a
 * cover picture, a thumbnail or a still image from 480 px on its short side to 4096 x 2304 (else CLIP_BAD). Returns that
 * stream's number, the one its segments decode (segmentArgs `stream`): what is measured is what is decoded.
 */
async function checkClip(file, signal, run) {
  if (!(await isFile(file))) throw new Refusal('CLIP_MISSING', 'a clip is not on the volume');
  let info;
  try {
    info = JSON.parse(await run('ffprobe', probeArgs(file), signal));
  } catch (e) {
    // ffprobe ran and could not read it (an exit code, or no JSON): the clip is bad. ffprobe that would not start, or the
    // job's end, is not the clip's doing.
    if (signal.aborted || !(e instanceof Refusal || e instanceof SyntaxError)) throw e;
    throw new Refusal('CLIP_BAD', 'a clip cannot be read');
  }
  const video = info?.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic && !s.disposition?.timed_thumbnails && !s.disposition?.still_image);
  const seconds = Number(info?.format?.duration);
  const [short, long] = [Math.min(video?.width, video?.height), Math.max(video?.width, video?.height)];
  if (!(short >= CLIP_MIN_SIDE && short <= CLIP_MAX_SHORT && long <= CLIP_MAX_LONG)) {
    throw new Refusal('CLIP_BAD', `a clip has no picture from 480 px to 4096 x 2304 (${video?.width}x${video?.height})`);
  }
  if (!(seconds > 0 && seconds <= CLIP_MAX_SEC)) throw new Refusal('CLIP_BAD', `a clip runs ${seconds} s`);
  return video.index;
}

/**
 * Every shot of the job, frame by frame, with one Chromium that is closed before ffmpeg starts (the two never hold memory at
 * once). Tahap 1: each frame's page is loaded once and must answer 200 (a render that is no longer running answers 404) and
 * start its clock (window.__hmSeek, the page's stage.tsx); with its fonts loaded, each shot moves the page to the shot's
 * picture and word and takes it. A frame with a clip is shot without a background. Returns, per frame, its shot list
 * (graph.mjs shotList).
 */
async function shootFrames(job, work, { pageOrigin, chromium, signal, launch }) {
  let browser;
  try {
    browser = await launch({ chromium, width: job.width, height: job.height, pageOrigin });
  } catch (e) {
    throw new Refusal('RENDER_FAILED', `Chromium did not start: ${`${e?.message ?? e}`.split('\n').slice(0, 3).join(' | ').slice(0, 400)}`);
  }
  const kill = () => browser.process()?.kill('SIGKILL');
  signal.addEventListener('abort', kill, { once: true });
  try {
    const page = await guardPage(await browser.newPage(), pageOrigin);
    const shots = [];
    for (const [k, f] of job.frames.entries()) {
      signal.throwIfAborted();
      const url = new URL(`/render/${job.renderId}/${f.n}`, pageOrigin);
      url.searchParams.set('k', job.token);
      url.searchParams.set('clip', f.clip ? '1' : '0');
      // Its errors name the address, token and all, or the page's own words: only their kind goes on.
      const failed = (what) => (e) => {
        signal.throwIfAborted();
        throw new Refusal('RENDER_FAILED', `the page of frame ${f.n} ${what} (${e?.name ?? 'error'})`);
      };
      const res = await page.goto(url.href, { waitUntil: 'load', timeout: PAGE_MS }).catch(failed('did not load'));
      if (res?.status() !== 200) throw new Refusal('RENDER_FAILED', `the page of frame ${f.n} answered ${res?.status() ?? 'nothing'}`);
      await page.waitForFunction(() => typeof window.__hmSeek === 'function', { timeout: PAGE_MS }).catch(failed('did not start'));
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const files = [];
      for (const [i, [p, w]] of f.shots.entries()) {
        signal.throwIfAborted();
        await page.evaluate((t, word) => window.__hmSeek(t, word).then(() => undefined), pictureMs(p), w).catch(failed(`refused shot ${i}`));
        const file = path.join(work, `f${pad(k)}-${pad(i)}.png`);
        await page.screenshot({ path: file, type: 'png', omitBackground: f.clip !== null, optimizeForSpeed: true }).catch(failed(`could not shoot shot ${i}`));
        files.push(file);
      }
      const list = path.join(work, `f${pad(k)}.txt`);
      await writeFile(list, shotList(files, f.shots.map(([p]) => p), frameCount(f.startSec, f.endSec)));
      shots.push(list);
    }
    return shots;
  } finally {
    // Closed, or killed when it will not close in time; the job's end still kills it meanwhile.
    const stuck = setTimeout(kill, CLOSE_MS);
    await browser.close().catch(kill);
    clearTimeout(stuck);
    signal.removeEventListener('abort', kill);
  }
}

/**
 * How long the MP4's picture runs, from ffprobe; RENDER_FAILED unless it holds H.264 picture and AAC sound. The picture's own
 * length, not the file's: the sound is padded to the job's length, so the file's would hide a picture cut short.
 */
async function probeVideo(file, signal, run) {
  const info = JSON.parse(await run('ffprobe', probeArgs(file), signal));
  const streams = info?.streams ?? [];
  const codecs = streams.map((s) => `${s.codec_type}:${s.codec_name}`);
  if (!codecs.includes('video:h264') || !codecs.includes('audio:aac')) throw new Refusal('RENDER_FAILED', `the video holds ${codecs.join(', ')}`);
  return Number(streams.find((s) => s.codec_type === 'video').duration);
}

/** The bytes free on the volume for an unprivileged writer. */
const freeBytes = async (dir) => {
  const s = await statfs(dir);
  return s.bavail * s.bsize;
};

/**
 * Makes the MP4 of `job` (parsed by contract.mjs) under `dataDir` and returns its size and length. The room on the volume,
 * the narration and every clip are checked first, then the shots, one segment per frame, the join with the narration,
 * ffprobe (the picture within one frame of the job's length), and the rename into place. The scratch folder goes however it
 * ends.
 */
export async function makeVideo(job, { dataDir, pageOrigin, chromium, signal, launch = launchChromium, run = runTool, free = freeBytes }) {
  const abs = (rel) => path.join(dataDir, rel);
  const work = path.join(dataDir, '_work', job.renderId);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  try {
    const room = await free(dataDir);
    if (!(room >= MIN_FREE_BYTES)) throw new Refusal('RENDER_FAILED', `the volume has ${room} bytes free, under ${MIN_FREE_BYTES}`);
    if (!(await isFile(abs(job.audio)))) throw new Refusal('RENDER_FAILED', 'the narration is not on the volume');
    const streams = new Map();
    for (const clip of new Set(job.frames.flatMap((f) => (f.clip ? [f.clip] : [])))) streams.set(clip, await checkClip(abs(clip), signal, run));
    const shots = await shootFrames(job, work, { pageOrigin, chromium, signal, launch });
    const segments = [];
    for (const [k, f] of job.frames.entries()) {
      const out = path.join(work, `seg-${pad(k)}.mp4`);
      const count = frameCount(f.startSec, f.endSec);
      await run('ffmpeg', segmentArgs({ width: job.width, height: job.height, count, first: k === 0, last: k === job.frames.length - 1, shots: shots[k], clip: f.clip ? abs(f.clip) : null, stream: f.clip ? streams.get(f.clip) : null, out }), signal);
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
    // Ended meanwhile: the web has its answer already and keeps no file of this render. Nothing awaits between this and the
    // rename (V5's purge removes a FAILED render's late file all the same).
    signal.throwIfAborted();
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
 * A log line's free text on one line: a tool's error output may echo what a clip holds. Control and format characters
 * (bidirectional overrides, zero widths) and the line and paragraph separators go.
 */
const oneLine = (text) => `${text}`.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ');

/**
 * The worker's HTTP server. `run(job, signal)` makes the video (makeVideo); the signal goes at `jobMs`, when the answer is
 * RENDER_FAILED at once. Whatever happens once a job has started, the worker stays busy until the job has put itself away,
 * and one that has not `graceMs` after its end makes the process exit (Docker restarts it): a stuck Chromium or ffmpeg never
 * keeps the worker busy for good, and two jobs never run at once.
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
    const ac = new AbortController();
    let work = null;
    let renderId = '';
    try {
      const job = parseJob(await readJson(req, MAX_JOB_BYTES));
      if (!job) return answer(res, 400, { ok: false, code: 'RENDER_FAILED' });
      renderId = job.renderId;
      const started = Date.now();
      work = Promise.resolve()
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
      if (result.ok) log.info(`render ${renderId}: done in ${took}, ${result.bytes} bytes`);
      else log.error(`render ${renderId}: ${result.code} after ${took} (${oneLine(result.why)})`);
      answer(res, result.ok ? 200 : 422, result.ok ? { ok: true, bytes: result.bytes, durationMs: result.durationMs } : { ok: false, code: result.code });
    } finally {
      if (work) {
        // The job is ended (a finished one is not touched) and the next one waits until it has put itself away.
        ac.abort();
        const stuck = setTimeout(() => {
          log.error(`render ${renderId}: still not put away ${graceMs} ms after its end; exiting so Docker starts the worker again`);
          exit(1);
        }, graceMs);
        await work;
        clearTimeout(stuck);
      }
      busy = false;
    }
  }
  // A request arrives whole within 15 s or its connection goes: a token holder that sends its job slowly cannot hold the
  // worker busy for Node's default five minutes. (Only while it arrives: the answer to a job may take 12 minutes.)
  return createServer({ requestTimeout: REQUEST_MS, headersTimeout: HEADERS_MS }, (req, res) => {
    handle(req, res).catch((e) => {
      log.error(`render: ${e?.name ?? 'error'} while answering`);
      if (!res.headersSent) answer(res, 500, { ok: false, code: 'RENDER_FAILED' });
    });
  });
}

/**
 * The worker as the image runs it: RENDER_TOKEN, PAGE_ORIGIN (the web on the private network), CHROMIUM_PATH, and
 * VIDEO_DATA_DIR and PORT when they are not the defaults. The scratch of a job the last process did not live to put away (an
 * exit past the grace, a kill for memory) goes before the first job.
 */
export async function start(env = process.env) {
  const token = `${env.RENDER_TOKEN ?? ''}`.trim();
  const pageOrigin = bareOrigin(env.PAGE_ORIGIN);
  const port = `${env.PORT ?? ''}`.trim() === '' ? 3100 : Number(env.PORT);
  if (token.length < 32 || !pageOrigin || !env.CHROMIUM_PATH || !(Number.isInteger(port) && port >= 0 && port <= 65535)) {
    console.error('render: RENDER_TOKEN (32 characters or more), PAGE_ORIGIN (a bare http origin) and CHROMIUM_PATH must be set, and PORT, when set, a port');
    process.exit(1);
    return null;
  }
  const dataDir = env.VIDEO_DATA_DIR || '/data/video';
  await rm(path.join(dataDir, '_work'), { recursive: true, force: true });
  const server = renderServer({ token, run: (job, signal) => makeVideo(job, { dataDir, pageOrigin, chromium: env.CHROMIUM_PATH, signal }) });
  // A port it cannot have (EADDRINUSE) rejects, and the caller exits 1 with its code.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      server.off('error', reject);
      resolve();
    });
  });
  console.info(`render: listening on ${server.address().port}`);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch((e) => {
    console.error(`render: could not start (${e?.code ?? e?.name ?? 'error'})`);
    process.exit(1);
  });
}
