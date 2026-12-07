import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseJob } from './contract.mjs';
import { bareOrigin, makeVideo, Refusal, renderServer } from './server.mjs';

// AI-18e: the worker without Chromium or ffmpeg (CI's image step runs both for real). makeVideo with a stand-in browser and
// stand-in tools: the order (clips checked, every shot, Chromium closed, one segment per frame, the join, ffprobe, the rename),
// the page addresses and what Chromium may load, each refusal, and the scratch folder gone however it ends. The server with a
// stand-in job: the token, one job at a time, the contract, the 12-minute end, and a job that never puts itself away.
const FIXTURE = JSON.parse(readFileSync('render/fixtures/job.json', 'utf8'));
const JOB = parseJob(FIXTURE);
const TOKEN = 'render-token-for-the-worker-tests-0123456789';
const ORIGIN = 'http://aiweb:3000';

describe('makeVideo', () => {
  let dir = '';
  let pages = [];
  let shots = [];
  let calls = [];
  let events = [];
  let status = 200;
  let probe = {};
  let intercept;
  const browser = { killed: false };
  const launch = vi.fn(async () => ({
    newPage: async () => ({
      setRequestInterception: async () => undefined,
      on: (event, handler) => {
        if (event === 'request') intercept = handler;
      },
      goto: async (url) => {
        pages.push(url);
        return { status: () => status };
      },
      evaluate: async () => undefined,
      screenshot: async (o) => {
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
  /** ffmpeg writes its output (the last argument); ffprobe answers from `probe` by file name. */
  const run = vi.fn(async (cmd, args) => {
    const file = args.at(-1);
    calls.push([cmd, path.basename(file)]);
    events.push(cmd);
    if (cmd === 'ffmpeg') {
      await writeFile(file, Buffer.alloc(1234, 1));
      return '';
    }
    const answer = probe[path.basename(file)];
    if (answer instanceof Error) throw answer;
    return JSON.stringify(answer);
  });
  const CLIP = path.basename(FIXTURE.frames[0].clip);
  const make = (job = JOB, signal = new AbortController().signal) => makeVideo(job, { dataDir: dir, pageOrigin: ORIGIN, chromium: '/usr/bin/chromium', signal, launch, run });
  const failure = (p) =>
    p.then(
      () => null,
      (e) => e,
    );
  const workLeft = async () => (await readdir(path.join(dir, '_work')).catch(() => [])).length;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'render-'));
    pages = [];
    shots = [];
    calls = [];
    events = [];
    status = 200;
    browser.killed = false;
    launch.mockClear();
    probe = {
      [CLIP]: { streams: [{ codec_type: 'video', width: 1080, height: 1920 }, { codec_type: 'audio' }], format: { duration: '12.4' } },
      [`${FIXTURE.renderId}.mp4.tmp`]: { streams: [{ codec_type: 'video', codec_name: 'h264' }, { codec_type: 'audio', codec_name: 'aac' }], format: { duration: '5.012' } },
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
    expect(await make()).toEqual({ bytes: 1234, durationMs: 5012 });
    expect((await stat(path.join(dir, FIXTURE.output))).size).toBe(1234);
    expect(await workLeft()).toBe(0);
    expect(calls).toEqual([
      ['ffprobe', CLIP],
      ['ffmpeg', 'seg-000.mp4'],
      ['ffmpeg', 'seg-001.mp4'],
      ['ffmpeg', 'seg-002.mp4'],
      ['ffmpeg', `${FIXTURE.renderId}.mp4.tmp`],
      ['ffprobe', `${FIXTURE.renderId}.mp4.tmp`],
    ]);
    // Chromium and ffmpeg never run at once.
    expect(events.indexOf('chromium closed')).toBe(events.indexOf('ffmpeg') - 1);
    // The clip frame and the closing frame move: 25 shots each; the middle one is still: one shot, without t.
    expect(pages).toHaveLength(51);
    const first = new URL(pages[0]);
    expect([first.origin, first.pathname, first.searchParams.get('k'), first.searchParams.get('t'), first.searchParams.get('clip')]).toEqual([ORIGIN, `/render/${FIXTURE.renderId}/1`, FIXTURE.token, '0', '1']);
    expect(new URL(pages[24]).searchParams.get('t')).toBe('800');
    const still = new URL(pages[25]);
    expect([still.pathname, still.searchParams.has('t'), still.searchParams.get('clip')]).toEqual([`/render/${FIXTURE.renderId}/2`, false, '0']);
    expect(shots.map((s) => s.omitBackground)).toEqual([...Array(25).fill(true), ...Array(26).fill(false)]);
    // Each segment gets its frame's shots, its picture count and its clip.
    const seg = (n) => run.mock.calls.filter(([cmd]) => cmd === 'ffmpeg')[n][1];
    expect(seg(0)).toContain(path.join(dir, FIXTURE.frames[0].clip));
    expect(seg(0)).toContain(path.join(dir, '_work', FIXTURE.renderId, 'f000-%03d.png'));
    expect(seg(1)).toContain(path.join(dir, '_work', FIXTURE.renderId, 'f001-000.png'));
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
    expect(request(`${ORIGIN}/_next/static/css/a.css`)).toEqual([1, 0]);
    for (const url of ['https://fonts.googleapis.com/css', 'http://aiweb:3001/x', 'http://169.254.169.254/latest', 'data:text/html,x', 'not a url']) {
      expect(request(url), url).toEqual([0, 1]);
    }
  });

  it('refuses a missing clip, one it cannot read, one too long or too small, before Chromium starts', async () => {
    const cases = [
      [() => rm(path.join(dir, FIXTURE.frames[0].clip)), 'CLIP_MISSING'],
      [() => (probe[CLIP] = new Error('moov atom not found')), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 1080, height: 1920 }], format: { duration: '61' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'video', width: 640, height: 360 }], format: { duration: '10' } }), 'CLIP_BAD'],
      [() => (probe[CLIP] = { streams: [{ codec_type: 'audio' }], format: { duration: '10' } }), 'CLIP_BAD'],
    ];
    for (const [setUp, code] of cases) {
      await setUp();
      const e = await failure(make());
      expect([e instanceof Refusal, e?.code], code).toEqual([true, code]);
      expect(launch).not.toHaveBeenCalled();
      expect(await workLeft()).toBe(0);
      await writeFile(path.join(dir, FIXTURE.frames[0].clip), 'x');
      probe[CLIP] = { streams: [{ codec_type: 'video', width: 1080, height: 1920 }], format: { duration: '60.4' } };
    }
    expect(await make()).toMatchObject({ bytes: 1234 });
  });

  it('fails when the narration is gone, a page is not the running render, or the video is not the length of the job', async () => {
    await rm(path.join(dir, FIXTURE.audio));
    expect((await failure(make()))?.code).toBe('RENDER_FAILED');
    await writeFile(path.join(dir, FIXTURE.audio), 'x');
    status = 404;
    const e = await failure(make());
    expect([e?.code, e?.message]).toEqual(['RENDER_FAILED', 'the page of frame 1 answered 404']);
    expect(events).toContain('chromium closed');
    status = 200;
    for (const duration of ['5.034', '4.966']) {
      probe[`${FIXTURE.renderId}.mp4.tmp`].format.duration = duration;
      expect((await failure(make()))?.code, duration).toBe('RENDER_FAILED');
      await expect(stat(path.join(dir, FIXTURE.output))).rejects.toThrow(/ENOENT/);
    }
    probe[`${FIXTURE.renderId}.mp4.tmp`] = { streams: [{ codec_type: 'video', codec_name: 'hevc' }, { codec_type: 'audio', codec_name: 'aac' }], format: { duration: '5' } };
    expect((await failure(make()))?.code).toBe('RENDER_FAILED');
    expect(await workLeft()).toBe(0);
  });

  it('kills Chromium when the job is ended while it shoots', async () => {
    const ac = new AbortController();
    status = 200;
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

  it('takes one job at a time: 409 while one runs, then the next', async () => {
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
    expect(await (await fetch(`${base}/health`)).json()).toEqual({ ok: true, busy: true });
    release();
    expect((await first).status).toBe(200);
    expect((await post(FIXTURE)).status).toBe(200);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('ends a job at its limit: the signal goes, the answer is RENDER_FAILED, and the worker is free once the job has stopped', async () => {
    let signal;
    const run = vi.fn(
      (_job, s) =>
        new Promise((_resolve, reject) => {
          signal = s;
          s.addEventListener('abort', () => setTimeout(() => reject(s.reason), 20));
        }),
    );
    await listen({ run, jobMs: 50, graceMs: 5_000 });
    const res = await post(FIXTURE);
    expect([res.status, await res.json()]).toEqual([422, { ok: false, code: 'RENDER_FAILED' }]);
    expect(signal.aborted).toBe(true);
    await vi.waitFor(async () => expect(await (await fetch(`${base}/health`)).json()).toEqual({ ok: true, busy: false }));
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

describe('bareOrigin', () => {
  it('takes a bare http origin only', () => {
    expect(bareOrigin(' http://aiweb:3000 ')).toBe('http://aiweb:3000');
    expect(bareOrigin('http://aiweb:3000/')).toBe('http://aiweb:3000');
    for (const bad of ['', undefined, 'https://aiweb:3000', 'http://aiweb:3000/render', 'http://aiweb:3000/?x=1', 'http://aiweb:3000/#x', 'http://u:p@aiweb:3000', 'file:///etc', 'aiweb:3000']) {
      expect(bareOrigin(bad), String(bad)).toBeNull();
    }
  });
});
