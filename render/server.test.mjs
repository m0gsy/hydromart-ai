import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { JOB_TIMEOUT_MS, RENDER_HEADROOM_BYTES, STALL_MS } from '@/lib/video/render';

import { parseJob } from './contract.mjs';
import { MAX_BYTES } from './graph.mjs';
import { bareOrigin, childEnv, chromiumArgs, GRACE_MS, JOB_MS, MAX_JOB_BYTES, makeVideo, MIN_FREE_BYTES, Refusal, renderServer, runTool, start } from './server.mjs';

// AI-18e: the worker without Chromium or ffmpeg (CI's image step runs both for real). makeVideo with a stand-in browser and
// stand-in tools: the order (clips checked, every shot, Chromium closed, one segment per frame, the join, ffprobe, the rename),
// the page addresses and what Chromium may load, each refusal, and the scratch folder gone however it ends. runTool with Node
// as the tool. The server with a stand-in job: the token, one job at a time, the contract, the 12-minute end, and a job that
// never puts itself away. start() with its settings, and the limits the web and the worker share.
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/job.json', import.meta.url), 'utf8'));
const JOB = parseJob(FIXTURE);
const TOKEN = 'render-token-for-the-worker-tests-0123456789';
const ORIGIN = 'http://aiweb:3000';
const OUT = `${FIXTURE.renderId}.mp4.tmp`;
const failure = (p) =>
  p.then(
    () => null,
    (e) => e,
  );

describe('makeVideo', () => {
  let dir = '';
  let pages = [];
  let shots = [];
  let seeks = [];
  let lists = {};
  let startError = null;
  let seekError = null;
  let shotError = null;
  let calls = [];
  let events = [];
  let status = 200;
  let gotoError = null;
  let failOn = null;
  let probe = {};
  let intercept;
  const browser = { killed: false };
  const launch = vi.fn(async () => ({
    newPage: async () => ({
      setBypassServiceWorker: async (on) => void events.push(`service workers bypassed: ${on}`),
      setRequestInterception: async (on) => void events.push(`interception: ${on}`),
      on: (event, handler) => {
        if (event === 'request') intercept = handler;
      },
      goto: async (url) => {
        if (pages.length === 0) events.push('first page');
        pages.push(url);
        if (gotoError) throw gotoError;
        return { status: () => status };
      },
      // The page's clock (stage.tsx) is up once it has hydrated.
      waitForFunction: async () => {
        if (startError) throw startError;
      },
      // The fonts (no argument), or a seek to a shot's time and word.
      evaluate: async (_fn, ...args) => {
        if (args.length === 0) return undefined;
        seeks.push([pages.length, ...args]);
        if (seekError) throw seekError;
        return undefined;
      },
      screenshot: async (o) => {
        if (shotError) throw shotError;
        shots.push(o);
        await writeFile(o.path, 'png');
      },
    }),
    close: async () => {
      events.push('chromium closed');
    },
    process: () => ({
      kill: () => {
        browser.killed = true;
      },
    }),
  }));
  /** ffmpeg writes its output (the last argument), unless it is `failOn`; ffprobe answers from `probe` by file name (a string as it is). */
  const run = vi.fn(async (cmd, args) => {
    const file = args.at(-1);
    calls.push([cmd, path.basename(file)]);
    events.push(cmd);
    if (cmd === 'ffmpeg') {
      // A segment's shot list, as it was when ffmpeg read it (the scratch folder goes with the job).
      const kit = args.indexOf('concat') === -1 ? -1 : args.indexOf('-i', args.indexOf('concat'));
      if (kit !== -1 && path.basename(file).startsWith('seg-')) lists[path.basename(file)] = await readFile(args[kit + 1], 'utf8');
      if (path.basename(file) === failOn) throw new Refusal('RENDER_FAILED', 'ffmpeg exited 1: Conversion failed!');
      await writeFile(file, Buffer.alloc(1234, 1));
      return '';
    }
    const answer = probe[path.basename(file)];
    if (answer instanceof Error) throw answer;
    return typeof answer === 'string' ? answer : JSON.stringify(answer);
  });
  const CLIP = path.basename(FIXTURE.frames[0].clip);
  const ROOMY = async () => 64 * 1024 ** 3;
  const make = (job = JOB, signal = new AbortController().signal, tools = run, free = ROOMY) => makeVideo(job, { dataDir: dir, pageOrigin: ORIGIN, chromium: '/usr/bin/chromium', signal, launch, run: tools, free });
  const workLeft = async () => (await readdir(path.join(dir, '_work')).catch(() => [])).length;
  const noOutput = () => expect(stat(path.join(dir, FIXTURE.output))).rejects.toThrow(/ENOENT/);

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'render-'));
    pages = [];
    shots = [];
    seeks = [];
    lists = {};
    startError = null;
    seekError = null;
    shotError = null;
    calls = [];
    events = [];
    status = 200;
    gotoError = null;
    failOn = null;
    browser.killed = false;
    launch.mockClear();
    run.mockClear();
    // The made video as ffmpeg leaves it: the picture exactly the job's 5 s, the sound a little longer (AAC's last frame).
    probe = {
      [CLIP]: { streams: [{ index: 0, codec_type: 'video', width: 1080, height: 1920 }, { index: 1, codec_type: 'audio' }], format: { duration: '12.4' } },
      [OUT]: { streams: [{ codec_type: 'video', codec_name: 'h264', duration: '5.000000' }, { codec_type: 'audio', codec_name: 'aac', duration: '5.023220' }], format: { duration: '5.023220' } },
    };
    for (const rel of [FIXTURE.audio, FIXTURE.frames[0].clip]) {
      await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await writeFile(path.join(dir, rel), 'x');
    }
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('checks the clips, shoots every frame, closes Chromium, makes a segment per frame, joins them, probes and renames', async () => {
    expect(await make()).toEqual({ bytes: 1234, durationMs: 5000 });
    expect((await stat(path.join(dir, FIXTURE.output))).size).toBe(1234);
    expect(await workLeft()).toBe(0);
    expect(calls).toEqual([
      ['ffprobe', CLIP],
      ['ffmpeg', 'seg-000.mp4'],
      ['ffmpeg', 'seg-001.mp4'],
      ['ffmpeg', 'seg-002.mp4'],
      ['ffmpeg', OUT],
      ['ffprobe', OUT],
    ]);
    // The page holds every request before it asks for the first one, and Chromium and ffmpeg never run at once.
    expect(events).toEqual(['ffprobe', 'service workers bypassed: true', 'interception: true', 'first page', 'chromium closed', 'ffmpeg', 'ffmpeg', 'ffmpeg', 'ffmpeg', 'ffprobe']);
    expect(launch.mock.calls).toEqual([[{ chromium: '/usr/bin/chromium', width: 1080, height: 1920, pageOrigin: ORIGIN }]]);
    // Each frame's page is loaded once (Tahap 1), without a time: the shots move it.
    expect(pages.map((u) => new URL(u)).map((u) => [u.origin, u.pathname, u.searchParams.get('k'), u.searchParams.has('t'), u.searchParams.get('clip')])).toEqual([
      [ORIGIN, `/render/${FIXTURE.renderId}/1`, FIXTURE.token, false, '1'],
      [ORIGIN, `/render/${FIXTURE.renderId}/2`, FIXTURE.token, false, '0'],
      [ORIGIN, `/render/${FIXTURE.renderId}/3`, FIXTURE.token, false, '0'],
    ]);
    // Every shot of the job, on the page of its frame, at its picture's ms with its word: 26, 3 and 25 of them.
    const want = FIXTURE.frames.flatMap((f, k) => f.shots.map(([p, w]) => [k + 1, Math.round((p * 1000) / 30), w]));
    expect(seeks).toEqual(want);
    expect(seeks.slice(22, 26)).toEqual([[1, 733, 0], [1, 767, 1], [1, 800, 1], [1, 933, -1]]);
    expect(shots.map((s) => [s.omitBackground, s.optimizeForSpeed])).toEqual([...Array(26).fill([true, true]), ...Array(28).fill([false, true])]);
    expect(path.basename(shots[26].path)).toBe('f001-000.png');
    // Each segment gets its frame's shots, its picture count and its clip, decoding the stream the clip was measured on.
    const seg = (n) => run.mock.calls.filter(([cmd]) => cmd === 'ffmpeg')[n][1];
    expect(seg(0)).toContain(path.join(dir, FIXTURE.frames[0].clip));
    expect(seg(0)[seg(0).indexOf('-filter_complex') + 1]).toMatch(/^\[0:0\]setpts=/);
    expect(seg(0)).toContain(path.join(dir, '_work', FIXTURE.renderId, 'f000.txt'));
    expect(seg(1)).toContain(path.join(dir, '_work', FIXTURE.renderId, 'f001.txt'));
    // Frame 2's shots: picture 0 to 8, 8 to 14, 14 to its 51st.
    const shot = (name) => path.join(dir, '_work', FIXTURE.renderId, name);
    expect(lists['seg-001.mp4']).toBe(`ffconcat version 1.0\nfile '${shot('f001-000.png')}'\nduration 0.266667\nfile '${shot('f001-001.png')}'\nduration 0.2\nfile '${shot('f001-002.png')}'\nduration 1.233333\n`);
    expect(lists['seg-000.mp4'].split('\n').filter((l) => l.startsWith('file'))).toHaveLength(26);
    expect(seg(0)[seg(0).indexOf('-frames:v') + 1]).toBe('45');
    expect(seg(2)[seg(2).indexOf('-frames:v') + 1]).toBe('54');
    expect(seg(3)).toContain(path.join(dir, FIXTURE.audio));
  });

  it('lets Chromium load the web page and its assets only', async () => {
    await make();
    const request = (url) => {
      const r = { url: () => url, continue: vi.fn(async () => undefined), abort: vi.fn(async () => undefined) };
      intercept(r);
      return [r.continue.mock.calls.length, r.abort.mock.calls.length];
    };
    for (const url of [`${ORIGIN}/_next/static/css/a.css`, 'HTTP://AIWEB:3000/x']) {
      expect(request(url), url).toEqual([1, 0]);
    }
    for (const url of [
      'https://fonts.googleapis.com/css',
      'https://aiweb:3000/x',
      'http://aiweb:3001/x',
      'http://aiweb/x',
      'http://aiweb:3000.evil.test/x',
      'http://aiweb:3000@evil.test/x',
      'http://aiweb:3000:81/x',
      'http://169.254.169.254/latest',
      'ws://aiweb:3000/x',
      'data:text/html,x',
      'not a url',
    ]) {
      expect(request(url), url).toEqual([0, 1]);
    }
  });

  it('tells Chromium to resolve no host name but the page host and to send no WebRTC outside a proxy', () => {
    expect(chromiumArgs(ORIGIN)).toEqual([
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--font-render-hinting=none',
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE aiweb',
      '--force-webrtc-ip-handling-policy',
      '--webrtc-ip-handling-policy=disable_non_proxied_udp',
    ]);
    expect(chromiumArgs('http://127.0.0.1:3300')).toContain('--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1');
  });

  it('refuses a missing clip, one it cannot read, one too long, too small or over 4K, or with no video but a cover, a thumbnail or a still image, before Chromium starts', async () => {
    const cover = { codec_type: 'video', width: 600, height: 600, disposition: { attached_pic: 1 } };
    const cases = [
      [() => rm(path.join(dir, FIXTURE.frames[0].clip)), 'CLIP_MISSING'],
      [() => (probe[CLIP] = new Refusal('RENDER_FAILED', 'ffprobe exited 1: moov atom not found')), 'CLIP_BAD'],
      [() => (probe[CLIP] = 'not json'), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 1080, height: 1920 }], format: { duration: '61' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 640, height: 360 }], format: { duration: '10' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 7680, height: 4320 }], format: { duration: '10' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 2160, height: 4097 }], format: { duration: '10' } }), 'CLIP_BAD'],
      // 4:3 4K and a square 4K are more picture than the worker's memory was measured with.
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 4096, height: 3072 }], format: { duration: '10' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 2305, height: 4096 }], format: { duration: '10' } }), 'CLIP_BAD'],
      // The cover picture is never the clip: alone it is no video, and a small one cannot speak for an 8K stream after it.
      [() => (probe[CLIP] = { streams: [cover], format: { duration: '10' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ ...cover, width: 1080, height: 1920 }, { codec_type: 'video', width: 7680, height: 4320 }], format: { duration: '10' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 1080, height: 1920, disposition: { timed_thumbnails: 1 } }], format: { duration: '10' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 1080, height: 1920, disposition: { still_image: 1 } }], format: { duration: '10' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 1080 }], format: { duration: '10' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'audio' }], format: { duration: '10' } }), 'CLIP_BAD'],
    ];
    for (const [setUp, code] of cases) {
      await setUp();
      const e = await failure(make());
      expect([e instanceof Refusal, e?.code], code).toEqual([true, code]);
      expect(launch).not.toHaveBeenCalled();
      expect(await workLeft()).toBe(0);
      await writeFile(path.join(dir, FIXTURE.frames[0].clip), 'x');
      probe[CLIP] = { streams: [{ index: 0, codec_type: 'video', width: 1080, height: 1920 }], format: { duration: '60.4' } };
    }
    expect(await make()).toMatchObject({ bytes: 1234 });
    // A phone's 4K clip either way up, the widest 4K, its padding, and a 480p one on its short side, are clips like any other.
    for (const [width, height] of [
      [3840, 2160],
      [2160, 3840],
      [4096, 2160],
      [4096, 2304],
      [2304, 4096],
      [480, 854],
    ]) {
      probe[CLIP] = { streams: [{ index: 0, codec_type: 'video', width, height }], format: { duration: '10' } };
      expect(await make(), `${width}x${height}`).toMatchObject({ bytes: 1234 });
    }
    // Behind a cover picture, the video stream is the one measured, and the one its segment decodes, by its number.
    probe[CLIP] = { streams: [{ ...cover, index: 0, width: 7680, height: 4320 }, { index: 1, codec_type: 'video', width: 1080, height: 1920, disposition: { attached_pic: 0 } }], format: { duration: '10' } };
    run.mockClear();
    expect(await make()).toMatchObject({ bytes: 1234 });
    const clipSegment = run.mock.calls.find(([cmd, args]) => cmd === 'ffmpeg' && args.includes(path.join(dir, FIXTURE.frames[0].clip)))[1];
    expect(clipSegment[clipSegment.indexOf('-filter_complex') + 1]).toMatch(/^\[0:1\]setpts=/);
  });

  it('starts no job on a volume without 3 GB free', async () => {
    const e = await failure(make(JOB, undefined, run, async () => MIN_FREE_BYTES - 1));
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', `the volume has ${MIN_FREE_BYTES - 1} bytes free, under ${MIN_FREE_BYTES}`]);
    expect(launch).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(await workLeft()).toBe(0);
    expect(await make(JOB, undefined, run, async () => MIN_FREE_BYTES)).toMatchObject({ bytes: 1234 });
  });

  describe('a Chromium that will not close', () => {
    let closing = false;
    let killed = false;
    const hung = async () => {
      const b = await launch.getMockImplementation()();
      let release;
      return {
        ...b,
        close: () =>
          new Promise((r) => {
            closing = true;
            release = r;
          }),
        process: () => ({
          kill: () => {
            killed = true;
            release?.();
          },
        }),
      };
    };
    beforeEach(() => {
      closing = false;
      killed = false;
      status = 404;
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('is killed by the end of the job while it closes', async () => {
      launch.mockImplementationOnce(hung);
      const ac = new AbortController();
      const p = failure(make(JOB, ac.signal));
      await vi.waitFor(() => expect(closing).toBe(true));
      expect(killed).toBe(false);
      ac.abort();
      expect((await p)?.message).toBe('the page of frame 1 answered 404');
      expect(killed).toBe(true);
      expect(await workLeft()).toBe(0);
    });

    it('is killed 10 s into its close when nothing ends the job', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      launch.mockImplementationOnce(hung);
      const p = failure(make());
      while (!closing) await new Promise((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(9_999);
      expect(killed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(killed).toBe(true);
      expect((await p)?.message).toBe('the page of frame 1 answered 404');
    });
  });

  it('does not blame the clip for ffprobe that would not start, nor for the job ending', async () => {
    probe[CLIP] = Object.assign(new Error('spawn ffprobe ENOENT'), { code: 'ENOENT' });
    let e = await failure(make());
    expect([e instanceof Refusal, e?.code]).toEqual([false, 'ENOENT']);
    const ac = new AbortController();
    probe[CLIP] = new Refusal('RENDER_FAILED', 'ffprobe exited SIGKILL: ');
    ac.abort();
    e = await failure(make(JOB, ac.signal));
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'ffprobe exited SIGKILL: ']);
    expect(launch).not.toHaveBeenCalled();
  });

  it('fails when the narration is gone, Chromium will not start, or a page is not the running render', async () => {
    await rm(path.join(dir, FIXTURE.audio));
    expect((await failure(make()))?.code).toBe('RENDER_FAILED');
    await writeFile(path.join(dir, FIXTURE.audio), 'x');

    launch.mockRejectedValueOnce(new Error('Failed to launch the browser process!\n/usr/bin/chromium: error while loading shared libraries\nline 3\nline 4'));
    let e = await failure(make());
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'Chromium did not start: Failed to launch the browser process! | /usr/bin/chromium: error while loading shared libraries | line 3']);

    status = 404;
    e = await failure(make());
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'the page of frame 1 answered 404']);
    expect(events.at(-1)).toBe('chromium closed');

    status = 200;
    gotoError = Object.assign(new Error(`Navigation timeout of 60000 ms exceeded: ${ORIGIN}/render/${FIXTURE.renderId}/1?k=${FIXTURE.token}`), { name: 'TimeoutError' });
    e = await failure(make());
    // The page address holds the token: only the error's kind is kept.
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'the page of frame 1 did not load (TimeoutError)']);
    expect(events.at(-1)).toBe('chromium closed');
    expect(calls.filter(([cmd]) => cmd === 'ffmpeg')).toEqual([]);
    await noOutput();
    expect(await workLeft()).toBe(0);
  });

  it('fails a shot Chromium cannot take, keeping only the kind of error, with Chromium closed and nothing left', async () => {
    shotError = Object.assign(new Error(`Protocol error (Page.captureScreenshot): Target closed ${ORIGIN}/render/${FIXTURE.renderId}/1?k=${FIXTURE.token}`), { name: 'TargetCloseError' });
    const e = await failure(make());
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'the page of frame 1 could not shoot shot 0 (TargetCloseError)']);
    expect(seeks).toHaveLength(1);
    expect(events.at(-1)).toBe('chromium closed');
    expect(calls.filter(([cmd]) => cmd === 'ffmpeg')).toEqual([]);
    await noOutput();
    expect(await workLeft()).toBe(0);
  });

  it('fails a page that never starts its clock, or refuses a shot, keeping only the kind of error, with Chromium closed and nothing left', async () => {
    startError = Object.assign(new Error(`Waiting failed: 60000ms exceeded on ${ORIGIN}/render/${FIXTURE.renderId}/1?k=${FIXTURE.token}`), { name: 'TimeoutError' });
    let e = await failure(make());
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'the page of frame 1 did not start (TimeoutError)']);
    expect(seeks).toEqual([]);
    startError = null;
    seekError = new Error('not a time and a word of this frame');
    e = await failure(make());
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'the page of frame 1 refused shot 0 (Error)']);
    expect(shots).toEqual([]);
    expect(events.at(-1)).toBe('chromium closed');
    expect(calls.filter(([cmd]) => cmd === 'ffmpeg')).toEqual([]);
    await noOutput();
    expect(await workLeft()).toBe(0);
  });

  it('fails when a segment fails, with Chromium closed and nothing left', async () => {
    failOn = 'seg-001.mp4';
    const e = await failure(make());
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'ffmpeg exited 1: Conversion failed!']);
    expect(events.indexOf('chromium closed')).toBeLessThan(events.indexOf('ffmpeg'));
    expect(calls.at(-1)).toEqual(['ffmpeg', 'seg-001.mp4']);
    await noOutput();
    expect(await workLeft()).toBe(0);
  });

  it('fails a video whose picture is not the length of the job, whatever the file says, or is not H.264 and AAC', async () => {
    for (const duration of ['5.034', '4.966', undefined]) {
      probe[OUT].streams[0].duration = duration;
      expect((await failure(make()))?.code, String(duration)).toBe('RENDER_FAILED');
      await noOutput();
    }
    // A picture cut short at 3 s under 5 s of sound: the file runs 5.02 s, the picture does not.
    probe[OUT] = { streams: [{ codec_type: 'video', codec_name: 'h264', duration: '3.000000' }, { codec_type: 'audio', codec_name: 'aac', duration: '5.023220' }], format: { duration: '5.023220' } };
    const e = await failure(make());
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'the video runs 3 s, the job 5 s']);
    probe[OUT] = { streams: [{ codec_type: 'video', codec_name: 'hevc', duration: '5' }, { codec_type: 'audio', codec_name: 'aac' }], format: { duration: '5' } };
    expect((await failure(make()))?.code).toBe('RENDER_FAILED');
    probe[OUT] = { streams: [{ codec_type: 'video', codec_name: 'h264', duration: '5' }], format: { duration: '5' } };
    expect((await failure(make()))?.code).toBe('RENDER_FAILED');
    await noOutput();
    expect(await workLeft()).toBe(0);
    for (const duration of ['5.033', '4.967']) {
      probe[OUT] = { streams: [{ codec_type: 'video', codec_name: 'h264', duration }, { codec_type: 'audio', codec_name: 'aac' }], format: { duration } };
      expect(await make(), duration).toMatchObject({ bytes: 1234 });
    }
  });

  it('starts from an empty scratch folder, whatever an earlier job left in it', async () => {
    const work = path.join(dir, '_work', FIXTURE.renderId);
    await mkdir(work, { recursive: true });
    await writeFile(path.join(work, 'f000-030.png'), 'stale');
    let seen;
    const original = launch.getMockImplementation();
    launch.mockImplementationOnce(async (o) => {
      seen = await readdir(work);
      return original(o);
    });
    await make();
    expect(seen).toEqual([]);
  });

  it('kills Chromium when the job is ended while it shoots', async () => {
    const ac = new AbortController();
    const original = launch.getMockImplementation();
    launch.mockImplementationOnce(async (o) => {
      const b = await original(o);
      const page = await b.newPage();
      b.newPage = async () => ({ ...page, goto: async (url) => (ac.abort(), page.goto(url)) });
      return b;
    });
    const e = await failure(make(JOB, ac.signal));
    expect(e?.name).toBe('AbortError');
    expect(browser.killed).toBe(true);
    expect(calls.filter(([cmd]) => cmd === 'ffmpeg')).toEqual([]);
    expect(await workLeft()).toBe(0);
  });

  it('keeps no file of a job ended after the probe, and kills nothing once a job is done', async () => {
    const tools = (ac) => async (cmd, args) => {
      const file = args.at(-1);
      if (cmd === 'ffmpeg') {
        await writeFile(file, 'v');
        return '';
      }
      if (ac && path.basename(file) === OUT) ac.abort();
      return JSON.stringify(probe[path.basename(file)]);
    };
    const late = new AbortController();
    expect((await failure(make(JOB, late.signal, tools(late))))?.name).toBe('AbortError');
    await noOutput();
    expect(await workLeft()).toBe(0);

    const done = new AbortController();
    expect(await make(JOB, done.signal, tools(null))).toEqual({ bytes: 1, durationMs: 5000 });
    done.abort();
    expect(browser.killed).toBe(false);
  });
});

describe('runTool', () => {
  const node = (code, signal = new AbortController().signal) => runTool(process.execPath, ['-e', code], signal);

  it('gives the standard output of a tool that exits 0, kept to 1 MiB', async () => {
    expect(await node("process.stdout.write('ok')")).toBe('ok');
    expect((await node("process.stdout.write('x'.repeat(3 * 1024 * 1024))")).length).toBe(1024 * 1024);
  });

  it('turns an exit that is not 0 into RENDER_FAILED with the last three lines of its errors', async () => {
    const e = await failure(node("console.error(['one', 'two', 'three', 'four'].join(String.fromCharCode(10))); process.exitCode = 3;"));
    expect([e instanceof Refusal, e?.code, e?.message]).toEqual([true, 'RENDER_FAILED', `${process.execPath} exited 3: two | three | four`]);
  });

  it('gives the tool where the tools are and a home, never RENDER_TOKEN', async () => {
    expect(childEnv({ PATH: '/p', HOME: '/h', RENDER_TOKEN: TOKEN, PAGE_ORIGIN: ORIGIN })).toEqual({ PATH: '/p', HOME: '/h' });
    expect(childEnv({})).toEqual({ PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOME: '/tmp' });
    vi.stubEnv('RENDER_TOKEN', TOKEN);
    vi.stubEnv('PAGE_ORIGIN', ORIGIN);
    try {
      expect(await node('process.stdout.write(JSON.stringify([process.env.RENDER_TOKEN ?? null, process.env.PAGE_ORIGIN ?? null]))')).toBe('[null,null]');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('kills the tool at once when the job ends', async () => {
    const ac = new AbortController();
    const p = failure(node('setTimeout(() => undefined, 60_000)', ac.signal));
    await new Promise((r) => setTimeout(r, 200));
    const at = Date.now();
    ac.abort();
    const e = await p;
    expect(e?.name).toBe('AbortError');
    expect(Date.now() - at).toBeLessThan(1000);
  });
});

describe('renderServer', () => {
  let server;
  let base = '';
  let log;
  let exit;
  const post = (body, auth = `Bearer ${TOKEN}`) => fetch(`${base}/render`, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const listen = async (o) => {
    log = { info: vi.fn(), error: vi.fn() };
    exit = vi.fn();
    server = renderServer({ token: TOKEN, log, exit, ...o });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise((r) => server?.close(r) ?? r());
  });

  it('answers its health, and 404 to anything but POST /render', async () => {
    await listen({ run: vi.fn() });
    // A job must arrive whole in 15 s (headers in 10 s), not Node's five minutes: a slow sender cannot hold the worker.
    expect([server.requestTimeout, server.headersTimeout]).toEqual([15_000, 10_000]);
    const health = await fetch(`${base}/health`);
    expect([health.status, await health.json()]).toEqual([200, { ok: true, busy: false }]);
    expect((await fetch(`${base}/render`)).status).toBe(404);
    expect((await fetch(`${base}/other`, { method: 'POST' })).status).toBe(404);
  });

  it('takes the token only, compared whole, and never runs a job without it', async () => {
    const run = vi.fn(async () => ({ bytes: 1, durationMs: 5000 }));
    await listen({ run });
    for (const auth of [null, `Bearer ${TOKEN}x`, `Bearer ${TOKEN.slice(1)}`, TOKEN, `bearer ${TOKEN}`]) {
      const res = await post(FIXTURE, auth);
      expect([res.status, await res.json()], String(auth)).toEqual([401, { ok: false, code: 'RENDER_FAILED' }]);
    }
    expect(run).not.toHaveBeenCalled();
    const res = await post(FIXTURE);
    expect([res.status, await res.json()]).toEqual([200, { ok: true, bytes: 1, durationMs: 5000 }]);
    expect(run.mock.calls[0][0]).toEqual(JOB);
    expect(run.mock.calls[0][1]).toBeInstanceOf(AbortSignal);
    expect(JSON.stringify([log.info.mock.calls, log.error.mock.calls])).not.toContain(FIXTURE.token);
  });

  it('refuses a job off the contract or over 64 KiB, and is free again after it', async () => {
    const run = vi.fn(async () => ({ bytes: 1, durationMs: 5000 }));
    await listen({ run });
    for (const body of [{ ...FIXTURE, extra: 1 }, 'not json', JSON.stringify({ ...FIXTURE, pad: 'x'.repeat(70 * 1024) })]) {
      const res = await post(body);
      expect([res.status, await res.json()]).toEqual([400, { ok: false, code: 'RENDER_FAILED' }]);
    }
    expect(run).not.toHaveBeenCalled();
    expect((await post(FIXTURE)).status).toBe(200);
  });

  it('answers a refusal by its code, and anything else that goes wrong as RENDER_FAILED', async () => {
    let fail = new Refusal('CLIP_BAD', 'a clip runs 61 s');
    await listen({ run: vi.fn(async () => Promise.reject(fail)) });
    let res = await post(FIXTURE);
    expect([res.status, await res.json()]).toEqual([422, { ok: false, code: 'CLIP_BAD' }]);
    fail = new TypeError(`net::ERR_ABORTED at ${ORIGIN}/render/x/1?k=${FIXTURE.token}`);
    res = await post(FIXTURE);
    expect([res.status, await res.json()]).toEqual([422, { ok: false, code: 'RENDER_FAILED' }]);
    // A message that may hold the page address is never logged: only its name.
    expect(log.error.mock.calls.at(-1)[0]).toMatch(/RENDER_FAILED after .* \(TypeError\)$/);
    expect(JSON.stringify(log.error.mock.calls)).not.toContain(FIXTURE.token);
  });

  it('logs why a job failed on one line, whatever control, format or separator characters a tool echoed from a clip', async () => {
    const [lf, cr, esc, nul, ls, ps, rlo, zwsp] = [10, 13, 27, 0, 0x2028, 0x2029, 0x202e, 0x200b].map((c) => String.fromCharCode(c));
    await listen({ run: vi.fn(async () => Promise.reject(new Refusal('CLIP_BAD', `bad${lf}render x: done${cr}${esc}[2J${nul}end${ls}a${ps}b${rlo}c${zwsp}d`))) });
    expect((await post(FIXTURE)).status).toBe(422);
    const line = log.error.mock.calls.at(-1)[0];
    expect(line.endsWith('(bad render x: done  [2J end a b c d)')).toBe(true);
    expect([...line].some((c) => c.charCodeAt(0) < 32 || (c.charCodeAt(0) >= 127 && c.charCodeAt(0) < 160) || [0x2028, 0x2029, 0x202e, 0x200b].includes(c.charCodeAt(0)))).toBe(false);
  });

  it('takes one job at a time: 409 while one runs (401 still for a wrong token), then the next', async () => {
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const run = vi.fn(async () => {
      await gate;
      return { bytes: 7, durationMs: 5000 };
    });
    await listen({ run });
    const first = post(FIXTURE);
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    const busy = await post(FIXTURE);
    expect([busy.status, await busy.json()]).toEqual([409, { ok: false, code: 'BUSY' }]);
    expect((await post(FIXTURE, 'Bearer wrong')).status).toBe(401);
    expect(await (await fetch(`${base}/health`)).json()).toEqual({ ok: true, busy: true });
    release();
    expect((await first).status).toBe(200);
    expect((await post(FIXTURE)).status).toBe(200);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('ends a job at its limit: the signal goes, the answer is RENDER_FAILED, and the worker is free once the job has stopped', async () => {
    let signal;
    let stop;
    const run = vi.fn(
      (job, s) =>
        new Promise((resolve, reject) => {
          signal = s;
          s.addEventListener('abort', () => {
            stop = () => reject(s.reason);
          });
        }),
    );
    await listen({ run, jobMs: 50, graceMs: 5_000 });
    const res = await post(FIXTURE);
    expect([res.status, await res.json()]).toEqual([422, { ok: false, code: 'RENDER_FAILED' }]);
    expect(signal.aborted).toBe(true);
    // Answered, but not free before the job has put itself away.
    expect((await post(FIXTURE)).status).toBe(409);
    stop();
    await vi.waitFor(async () => expect(await (await fetch(`${base}/health`)).json()).toEqual({ ok: true, busy: false }));
    expect(log.error.mock.calls.at(-1)[0]).toMatch(/RENDER_FAILED after .* \(the job ran out of time\)$/);
    expect(run).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
  });

  it('exits when a job ended at its limit never stops, so Docker starts a free worker', async () => {
    let stop;
    const run = vi.fn(
      () =>
        new Promise((r) => {
          stop = r;
        }),
    );
    await listen({ run, jobMs: 30, graceMs: 30 });
    expect((await post(FIXTURE)).status).toBe(422);
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect((await post(FIXTURE)).status).toBe(409);
    stop({ bytes: 1, durationMs: 1 });
  });
});

describe('start', () => {
  const ENV = { RENDER_TOKEN: TOKEN, PAGE_ORIGIN: ORIGIN, CHROMIUM_PATH: '/usr/bin/chromium', PORT: '0' };
  let exit;
  let said;
  beforeEach(() => {
    exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined);
    said = [vi.spyOn(console, 'error').mockImplementation(() => undefined), vi.spyOn(console, 'info').mockImplementation(() => undefined)];
  });
  afterEach(() => {
    exit.mockRestore();
    for (const s of said) s.mockRestore();
  });

  it('will not start without its settings, and says which', async () => {
    for (const bad of [
      { RENDER_TOKEN: undefined },
      { RENDER_TOKEN: TOKEN.slice(0, 31) },
      { RENDER_TOKEN: `   ${TOKEN.slice(0, 31)}   ` },
      { PAGE_ORIGIN: undefined },
      { PAGE_ORIGIN: `${ORIGIN}/render` },
      { PAGE_ORIGIN: 'https://aiweb:3000' },
      { CHROMIUM_PATH: '' },
      { PORT: 'web' },
      { PORT: '70000' },
      { PORT: '3100.5' },
    ]) {
      exit.mockClear();
      expect(await start({ ...ENV, ...bad }), JSON.stringify(bad)).toBeNull();
      expect(exit, JSON.stringify(bad)).toHaveBeenCalledWith(1);
    }
    expect(said[0].mock.calls.at(-1)[0]).toMatch(/RENDER_TOKEN .* PAGE_ORIGIN .* CHROMIUM_PATH/);
  });

  it('clears what a job the last process did not put away left, keeps the videos, and serves', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'render-start-'));
    const kept = path.join(dir, FIXTURE.output);
    try {
      await mkdir(path.join(dir, '_work', FIXTURE.renderId), { recursive: true });
      await writeFile(path.join(dir, '_work', FIXTURE.renderId, 'f000-000.png'), 'stale');
      await mkdir(path.dirname(kept), { recursive: true });
      await writeFile(kept, 'video');
      const server = await start({ ...ENV, VIDEO_DATA_DIR: dir });
      try {
        expect(exit).not.toHaveBeenCalled();
        await expect(stat(path.join(dir, '_work'))).rejects.toThrow(/ENOENT/);
        expect((await stat(kept)).size).toBe(5);
        const health = await fetch(`http://127.0.0.1:${server.address().port}/health`);
        expect([health.status, await health.json()]).toEqual([200, { ok: true, busy: false }]);
      } finally {
        server.closeAllConnections();
        await new Promise((r) => server.close(r));
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects with the code of a port it cannot have, and the process run as the image runs it exits 1 and says so', async () => {
    const taken = createServer();
    await new Promise((r) => taken.listen(0, '0.0.0.0', r));
    const dir = await mkdtemp(path.join(tmpdir(), 'render-port-'));
    const PORT = String(taken.address().port);
    try {
      await expect(start({ ...ENV, PORT, VIDEO_DATA_DIR: dir })).rejects.toMatchObject({ code: 'EADDRINUSE' });
      // A second Node starts and loads the worker: about a second alone, several under the whole suite's load, so the test
      // has its own limit (40 s, over the child's 30 s) rather than the suite's 5 s.
      const child = spawnSync(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...ENV, PORT, VIDEO_DATA_DIR: dir },
        encoding: 'utf8',
        timeout: 30_000,
      });
      expect([child.status, child.stderr.trim()]).toEqual([1, 'render: could not start (EADDRINUSE)']);
    } finally {
      await new Promise((r) => taken.close(r));
      await rm(dir, { recursive: true, force: true });
    }
  }, 40_000);
});

describe('the limits the web and the worker share', () => {
  it('ends a job, grace and all, before the web stops waiting, and the web before its reaper; caps a file at the room the web keeps', () => {
    expect(JOB_MS).toBe(12 * 60_000);
    expect(JOB_MS + GRACE_MS).toBeLessThan(JOB_TIMEOUT_MS);
    expect(JOB_TIMEOUT_MS).toBeLessThan(STALL_MS);
    expect(MAX_BYTES).toBe(RENDER_HEADROOM_BYTES);
    expect(MAX_BYTES).toBe(300 * 1024 ** 2);
    expect(MAX_JOB_BYTES).toBe(256 * 1024);
  });
});

describe('bareOrigin', () => {
  it('takes a bare http origin on a name or an IPv4 address only', () => {
    expect(bareOrigin('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    expect(bareOrigin(' http://aiweb:3000 ')).toBe('http://aiweb:3000');
    expect(bareOrigin('http://aiweb:3000/')).toBe('http://aiweb:3000');
    for (const bad of ['', undefined, 'https://aiweb:3000', 'http://aiweb:3000/render', 'http://aiweb:3000/?x=1', 'http://aiweb:3000/#x', 'http://u:p@aiweb:3000', 'file:///etc', 'aiweb:3000', 'http://[::1]:3000', 'http://[fd00::2]:3000']) {
      expect(bareOrigin(bad), String(bad)).toBeNull();
    }
  });
});
