import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { submitContent } from '@/lib/content/service';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { addDays, wibDate } from '@/lib/read/format';
import { appendChunk, attachClip, beginClip } from '@/lib/video/clips';
import { QUOTA_BYTES } from '@/lib/video/files';
import { type Frame, framesFromBody } from '@/lib/video/frames';
import { advanceRenders, type RenderJob, renderPageFrame, rendersCurrent, rendersOf, requestRender, setRenderSwitch, STALL_MS } from '@/lib/video/render';
import { workerFetch } from '@/lib/video/worker-http';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-18d on real Postgres, as the app's role, with the files in a temporary VIDEO_DATA_DIR, a stand-in for ElevenLabs and a
// stand-in render worker on 127.0.0.1 (the POST contract of render/fixtures/job.json): "Buat video" refused one reason at a
// time, then one QUEUED render per aspect timeline holding a snapshot of the frames and its md5 from the same statement, and
// one only when pressed twice at once; the queue run to DONE with the size and length the worker wrote (more than a second off
// fails, and the MP4 of a render that did not end DONE is removed); one run owning the box (a second run at the same time
// hits video_renders_one_running and returns quietly); a worker still busy puts the render back in the queue, or cancels it
// when the switch went on meanwhile; the reaper (its clock restarting when the job is posted), a late answer never reviving
// a reaped render, and a render reaped during its narration never sent; the token-only page (right token of a RUNNING
// render only, from its snapshot, never a closing frame without the STPW); what a page shows per aspect (rendersOf);
// "Ajukan" held to the newest finished video of every aspect (WIDE missing, a clip attached meanwhile, A to B to A),
// refused while one still waits or runs, and left as it was with the switch blank or frames that cannot be read;
// "Hentikan pembuatan video". CI is the proof.
const WRITER = randomUUID();
const BOSS = randomUUID();
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const who = (sub: string, role = 'MARKETING') => ({ sub, role });
const DAY = addDays(wibDate(Date.now()), 5);
const BODY = 'Selamat datang di depot Hydromart. Air diisi di depan Anda. Datang hari ini.';
const SCREEN = { headline: 'Depot Hydromart' };
const STPW = 'STPW PB-UMKU 912010986288800000009 (OSS, 22 Agustus 2023). Logo Waralaba Indonesia terdaftar WI-0016416-737.';
const TOKEN = 'render-token-for-the-db-tests-only';
const ENV = ['VIDEO_ENABLED', 'VIDEO_RENDER_ENABLED', 'VIDEO_DATA_DIR'] as const;
/** An MP3 of ten seconds as its length is read (128 kbit/s): room for the words' timings. */
const MP3 = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 9]), Buffer.alloc(160_000)]);
const MADE = 4096;
const FIXTURE = JSON.parse(readFileSync('render/fixtures/job.json', 'utf8')) as RenderJob;

const timesOf = (text: string) => {
  const characters = Array.from(text);
  return { characters, character_start_times_seconds: characters.map((_, i) => i / 10), character_end_times_seconds: characters.map((_, i) => (i + 1) / 10) };
};
/** ElevenLabs as a stand-in: the MP3 and the timings of the text sent. */
const vendor = () =>
  vi.fn(async (_url: unknown, init?: RequestInit) => {
    const text = (JSON.parse(String(init?.body)) as { text: string }).text;
    return Response.json({ audio_base64: MP3.toString('base64'), alignment: timesOf(text) });
  }) as unknown as typeof fetch;
/** Bytes that start like an MP4 file ('ftyp' at byte 4). */
const mp4 = (n: number) => {
  const b = Buffer.alloc(n, 7);
  Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]).copy(b);
  return b;
};

/** What the stand-in worker does with a job: answer `status` with `body`, after writing `write` bytes at its output. */
type Answer = { status?: number; body?: unknown; write?: number };
type Seen = { method: string | undefined; url: string | undefined; auth: string | undefined; job: RenderJob };
const made = (): Answer => ({ write: MADE });
/** A worker that keeps the job until released: the render stays RUNNING meanwhile. */
function hold() {
  let release = (): void => undefined;
  let arrived = (_job: RenderJob): void => undefined;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const got = new Promise<RenderJob>((r) => {
    arrived = r;
  });
  const answer = async (job: RenderJob): Promise<Answer> => {
    arrived(job);
    await gate;
    return made();
  };
  return { got, answer, release: () => release() };
}

describeDb('AI-18d: "Buat video" on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  let dir = '';
  let env: Record<string, string>;
  let worker: Server;
  let seen: Seen[] = [];
  let answer: (job: RenderJob) => Answer | Promise<Answer> = made;
  const on = () => {
    process.env.VIDEO_ENABLED = 'true';
    process.env.VIDEO_RENDER_ENABLED = 'true';
    process.env.VIDEO_DATA_DIR = dir;
  };
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ai18d-db-'));
    worker = createServer((req, res) => {
      void (async () => {
        try {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const job = JSON.parse(Buffer.concat(chunks).toString('utf8')) as RenderJob;
          seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, job });
          const a = await answer(job);
          if (a.write !== undefined) {
            const abs = path.join(dir, job.output);
            await mkdir(path.dirname(abs), { recursive: true });
            await writeFile(abs, Buffer.alloc(a.write, 1));
          }
          res.writeHead(a.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(a.body ?? { ok: true, bytes: a.write, durationMs: Math.round(job.lengthSec * 1000) }));
        } catch (e) {
          res.writeHead(500).end(String(e));
        }
      })();
    });
    await new Promise<void>((r) => worker.listen(0, '127.0.0.1', r));
    const port = (worker.address() as AddressInfo).port;
    env = { VIDEO_ENABLED: 'true', VIDEO_RENDER_ENABLED: 'true', VIDEO_DATA_DIR: dir, ELEVENLABS_API_KEY: 'sk_test', VIDEO_VOICE_ID: 'Zan123', VIDEO_TTS_MODEL: '', RENDER_URL: `http://127.0.0.1:${port}`, RENDER_TOKEN: TOKEN };
    on();
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => {
    for (const key of ENV) delete process.env[key];
    if (worker) {
      worker.closeAllConnections();
      await new Promise((r) => worker.close(r));
    }
    await db?.drop();
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    on();
    seen = [];
    answer = made;
    vi.spyOn(console, 'error').mockImplementation(() => undefined); // the failures' own log lines
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      const tables = ['video_renders', 'video_clips', 'video_audio', 'tts_usage', 'video_assets', 'content_claims', 'content_items', 'claim_events', 'claims', 'kill_switches', 'kill_switch_events', 'tts_caps'];
      for (const table of tables) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      await tx.$executeRawUnsafe(`INSERT INTO tts_caps (id, monthly_chars, changed_by) VALUES (1, 30000, '00000000-0000-4000-8000-000000000000')`);
    });
    await stpw();
  });

  /** The approved STPW claim the closing frame names. */
  async function stpw() {
    const c = await app.claim.create({
      data: { id: randomUUID(), text: STPW, category: 'LAINNYA', sourceKind: 'DOKUMEN', sourceRef: 'Dokumen resmi', validFrom: '2026-12-01', createdBy: WRITER, figureKey: 'perusahaan.stpw' } as never,
    });
    await app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
  }
  const dropStpw = () =>
    db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.$executeRawUnsafe(`DELETE FROM claims WHERE figure_key = 'perusahaan.stpw'`);
    });
  /** A VIDEO draft by WRITER: the body's three sentences on each aspect timeline, numbered on (or `frames` as given, null for none). */
  const video = async (aspects: readonly Frame['aspect'][] = ['VERTICAL'], frames?: unknown) => {
    const id = randomUUID();
    let all: Frame[] = [];
    for (const a of aspects) all = [...all, ...framesFromBody(BODY, 30, a, SCREEN)!.map((f) => ({ ...f, n: all.length + f.n }))];
    const asset = frames === undefined ? all : frames;
    await app.contentItem.create({
      data: {
        id, scheduledOn: DAY, channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Video depot', body: BODY, author: 'PERSON', createdBy: WRITER, lastEditedBy: WRITER,
        videoAsset: { create: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan satu: depot dari luar.', onScreenText: '', ...(asset ? { frames: asset } : {}) } },
      } as never,
    });
    return id;
  };
  /** A READY clip of `post`, sent as one chunk. */
  const readyClip = async (post: string) => {
    const b = await beginClip(app, who(WRITER), post, { name: 'VID_0001.mp4', size: 32, type: 'video/mp4', attest: true, modified: 1_765_000_000_000 });
    if (!b.ok) throw new Error(b.code);
    expect(await appendChunk(app, who(WRITER), post, b.id, '0', mp4(32))).toEqual({ ok: true, status: 'READY', bytes: 32 });
    return b.id;
  };
  const attach = (post: string, n: number, clip: string | null) => attachClip(app, who(WRITER), marketing, post, n, clip);
  const deps = () => ({ env, tts: vendor(), alarms: new AlarmThrottle(60 * 60_000) });
  const ask = (post: string, access = marketing, e: Record<string, string> = env) => requestRender(app, who(WRITER), access, post, e);
  /** "Buat video" by the writer, then the queue run to its end. */
  const make = async (post: string) => {
    expect(await ask(post)).toEqual({ ok: true, done: 'RENDER_QUEUED', id: post });
    await advanceRenders(app, deps());
  };
  const rows = (post: string) => db.superuser.videoRender.findMany({ where: { contentId: post }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const statusOf = async (id: string) => (await db.superuser.videoRender.findUniqueOrThrow({ where: { id } })).status;
  const submit = (post: string) => submitContent(app, who(WRITER), marketing, post);
  /** Whether render `id` holds the frames of the moment, compared in SQL. */
  const matchesNow = async (id: string) => {
    const [r] = await db.superuser.$queryRawUnsafe<{ same: boolean }[]>(
      'SELECT r.frames_md5 = md5(a.frames::text) AND r.frames = a.frames AS same FROM video_renders r JOIN video_assets a ON a.content_id = r.content_id WHERE r.id = $1::uuid',
      id,
    );
    return r?.same === true;
  };

  it('refuses "Buat video" one reason at a time, then queues one render per aspect timeline with a snapshot of the frames and its md5', async () => {
    const post = await video(['VERTICAL', 'WIDE']);
    expect(await ask(post, finance)).toEqual({ ok: false, error: 'NOT_RENDERER' });
    expect(await ask(post, marketing, { ...env, VIDEO_RENDER_ENABLED: '' })).toEqual({ ok: false, error: 'NOT_RENDERER' });
    expect(await ask('not-a-post')).toEqual({ ok: false, error: 'NO_ITEM' });
    expect(await ask(randomUUID())).toEqual({ ok: false, error: 'NO_ITEM' });
    const bare = randomUUID();
    await app.contentItem.create({
      data: { id: bare, scheduledOn: DAY, channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Video depot', body: BODY, author: 'PERSON', createdBy: WRITER, lastEditedBy: WRITER } as never,
    });
    expect(await ask(bare)).toEqual({ ok: false, error: 'NO_ITEM' });
    const pending = await video();
    await app.contentItem.update({ where: { id: pending }, data: { status: 'PENDING', submittedAt: new Date(), submittedBy: WRITER } });
    expect(await ask(pending)).toEqual({ ok: false, error: 'RENDER_NOT_DRAFT' });
    expect(await ask(await video(['VERTICAL'], null))).toEqual({ ok: false, error: 'RENDER_NO_FRAMES' });
    await dropStpw();
    expect(await ask(post)).toEqual({ ok: false, error: 'NO_STPW' });
    await stpw();
    // A clip on a frame that was purged since.
    const withClip = await video();
    const clip = await readyClip(withClip);
    expect(await attach(withClip, 1, clip)).toMatchObject({ ok: true, done: 'CLIP_ATTACHED' });
    await db.superuser.videoClip.update({ where: { id: clip }, data: { purgedAt: new Date() } });
    expect(await ask(withClip)).toEqual({ ok: false, error: 'CLIP_MISSING' });
    // No room under the 20 GB for two more MP4s.
    await db.superuser.$executeRawUnsafe(
      `INSERT INTO video_audio (content_id, text_hash, model, voice_id, chars, bytes, duration_ms) VALUES ($1::uuid, repeat('a', 64), 'm', 'v', 1, ${QUOTA_BYTES - 500 * 1024 ** 2}, 1)`,
      post,
    );
    expect(await ask(post)).toEqual({ ok: false, error: 'QUOTA' });
    await db.superuser.videoAudio.deleteMany({ where: { contentId: post } });
    expect(await db.superuser.videoRender.count()).toBe(0);

    expect(await ask(post)).toEqual({ ok: true, done: 'RENDER_QUEUED', id: post });
    const queued = await rows(post);
    expect(queued.map((r) => r.aspect).sort()).toEqual(['VERTICAL', 'WIDE']);
    for (const r of queued) {
      expect(r).toMatchObject({ status: 'QUEUED', requestedBy: WRITER, errorCode: null, startedAt: null, pageTokenHash: null, bytes: null });
      expect(await matchesNow(r.id)).toBe(true);
    }
    // A second press while both wait queues nothing.
    expect(await ask(post)).toEqual({ ok: false, error: 'RENDER_BUSY' });
    expect(await db.superuser.videoRender.count()).toBe(2);
  });

  it('queues one video when "Buat video" is pressed twice at once: the second waits for the post lock and finds it waiting', async () => {
    const post = await video();
    // The post's lock held elsewhere, so both presses are surely waiting on it at the same time.
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let locked = (): void => undefined;
    const held = new Promise<void>((r) => {
      locked = r;
    });
    const lock = db.superuser.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe('SELECT id FROM content_items WHERE id = $1::uuid FOR UPDATE', post);
        locked();
        await gate;
      },
      { timeout: 30_000 },
    );
    await held;
    let ended = 0;
    const presses = [ask(post), ask(post)].map((p) =>
      p.finally(() => {
        ended += 1;
      }),
    );
    try {
      await new Promise((r) => setTimeout(r, 300));
      expect(ended).toBe(0);
      expect(await db.superuser.videoRender.count({ where: { contentId: post } })).toBe(0);
    } finally {
      release();
      // A failed assertion above stays the error reported; the lock only held the presses.
      await lock.catch(() => undefined);
    }
    const both = await Promise.all(presses);
    expect(both.map((r) => (r.ok ? r.done : r.error)).sort()).toEqual(['RENDER_BUSY', 'RENDER_QUEUED']);
    expect(await db.superuser.videoRender.count({ where: { contentId: post } })).toBe(1);
  });

  it('runs the queue against the worker: the job of the contract, the MP4 on the volume, DONE with its size and length; "Ajukan" then passes', async () => {
    const post = await video(['VERTICAL', 'WIDE']);
    const clip = await readyClip(post);
    expect(await attach(post, 1, clip)).toMatchObject({ ok: true });
    await make(post);
    const done = await rows(post);
    expect(done.map((r) => r.status)).toEqual(['DONE', 'DONE']);
    expect(seen).toHaveLength(2);
    for (const s of seen) {
      const r = done.find((d) => d.id === s.job.renderId)!;
      expect(s).toMatchObject({ method: 'POST', url: '/render', auth: `Bearer ${TOKEN}` });
      // The shape V4's worker checks (render/contract.mjs) and render/fixtures/job.json shows.
      expect(Object.keys(s.job).sort()).toEqual(Object.keys(FIXTURE).sort());
      for (const f of s.job.frames) expect(Object.keys(f).sort()).toEqual(Object.keys(FIXTURE.frames[0]!).sort());
      expect(s.job).toMatchObject({ fps: 30, tempo: 1, output: `${post}/renders/${r.id}.mp4`, ...(r.aspect === 'WIDE' ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 }) });
      expect(s.job.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(s.job.audio).toMatch(new RegExp(`^${post}/audio/[0-9a-f-]{36}\\.mp3$`));
      expect((await stat(path.join(dir, s.job.audio))).isFile()).toBe(true);
      // Back to back from 0 to the end; the opening and the closing frame move.
      expect(s.job.frames[0]!.startSec).toBe(0);
      s.job.frames.forEach((f, i) => expect(f.endSec).toBe(s.job.frames[i + 1]?.startSec ?? s.job.lengthSec));
      expect(s.job.frames.map((f) => f.animated)).toEqual([true, false, true]);
      expect(s.job.frames[0]!.clip).toBe(r.aspect === 'VERTICAL' ? `${post}/clips/${clip}.mp4` : null);
      expect(s.job.frames.slice(1).every((f) => f.clip === null)).toBe(true);
      expect(r).toMatchObject({ bytes: BigInt(MADE), durationMs: Math.round(s.job.lengthSec * 1000), pageTokenHash: null, errorCode: null });
      expect(r.startedAt).not.toBeNull();
      expect(r.finishedAt).not.toBeNull();
    }
    expect([...(await rendersCurrent(app, post))].sort()).toEqual(['VERTICAL', 'WIDE']);
    expect(await ask(post)).toEqual({ ok: false, error: 'RENDER_CURRENT' });
    expect(await submit(post)).toEqual({ ok: true, done: 'SUBMITTED', id: post });
  });

  it('lets one run own the box: a second run at the same time returns quietly and leaves the next render waiting', async () => {
    const post = await video(['VERTICAL', 'WIDE']);
    expect(await ask(post)).toMatchObject({ ok: true });
    const h = hold();
    answer = h.answer;
    const first = advanceRenders(app, deps());
    const job = await h.got;
    const [running, waiting] = [job.renderId, (await rows(post)).find((r) => r.id !== job.renderId)!.id];
    expect([await statusOf(running), await statusOf(waiting)]).toEqual(['RUNNING', 'QUEUED']);
    // The second run claims the waiting render and meets video_renders_one_running: it returns, nothing changes.
    await expect(advanceRenders(app, deps())).resolves.toBeUndefined();
    expect([await statusOf(running), await statusOf(waiting)]).toEqual(['RUNNING', 'QUEUED']);
    expect(seen).toHaveLength(1);
    answer = made;
    h.release();
    await first;
    expect([await statusOf(running), await statusOf(waiting)]).toEqual(['DONE', 'DONE']);
    expect(seen).toHaveLength(2);
  });

  it('puts a render the worker is still too busy for back in the queue, and the next run makes it', async () => {
    const post = await video();
    answer = () => ({ status: 409, body: { code: 'BUSY' } });
    await make(post);
    const [r] = await rows(post);
    expect(r).toMatchObject({ status: 'QUEUED', startedAt: null, pageTokenHash: null, errorCode: null, finishedAt: null });
    expect(seen).toHaveLength(1);
    answer = made;
    await advanceRenders(app, deps());
    expect(await statusOf(r!.id)).toBe('DONE');
  });

  it('cancels at once a render the busy worker hands back after the switch went on, not at the next tick', async () => {
    const post = await video();
    expect(await ask(post)).toMatchObject({ ok: true });
    answer = async () => {
      await setRenderSwitch(app, who(BOSS, 'DIREKTUR'), direksi, true, 'Uji sibuk');
      return { status: 409, body: { code: 'BUSY' } };
    };
    await advanceRenders(app, deps());
    expect(await db.superuser.killSwitch.findUniqueOrThrow({ where: { scope: 'video:render' } })).toMatchObject({ engaged: true });
    expect((await rows(post)).map((r) => [r.status, r.errorCode, r.pageTokenHash])).toEqual([['FAILED', 'SWITCHED_OFF', null]]);
    expect(seen).toHaveLength(1);
  });

  it('never sends a render reaped while its narration was being made: its page token is gone', async () => {
    const post = await video();
    expect(await ask(post)).toMatchObject({ ok: true });
    // ElevenLabs answers only after the reaper (another run) has ended the render.
    const reaping = vi.fn(async (_url: unknown, init?: RequestInit) => {
      await db.superuser.$executeRawUnsafe(
        `UPDATE video_renders SET status = 'FAILED', error_code = 'STALLED', finished_at = now(), page_token_hash = NULL WHERE content_id = $1::uuid AND status = 'RUNNING'`,
        post,
      );
      const text = (JSON.parse(String(init?.body)) as { text: string }).text;
      return Response.json({ audio_base64: MP3.toString('base64'), alignment: timesOf(text) });
    }) as unknown as typeof fetch;
    await advanceRenders(app, { ...deps(), tts: reaping });
    expect(reaping).toHaveBeenCalled();
    expect((await rows(post)).map((r) => [r.status, r.errorCode, r.pageTokenHash])).toEqual([['FAILED', 'STALLED', null]]);
    expect(seen).toHaveLength(0);
    // The same post goes all the way to the worker once nothing reaps it: what held the first one back was the reaping.
    await make(post);
    expect((await rows(post)).map((r) => r.status)).toEqual(['FAILED', 'DONE']);
    expect(seen).toHaveLength(1);
  });

  it('starts the reaper clock again when the job is posted, so a slow narration never eats into the time of the worker', async () => {
    const post = await video();
    expect(await ask(post)).toMatchObject({ ok: true });
    // The narration took 14 of the 15 minutes.
    const slow = vi.fn(async (_url: unknown, init?: RequestInit) => {
      await db.superuser.$executeRawUnsafe(`UPDATE video_renders SET started_at = now() - interval '14 minutes' WHERE content_id = $1::uuid AND status = 'RUNNING'`, post);
      const text = (JSON.parse(String(init?.body)) as { text: string }).text;
      return Response.json({ audio_base64: MP3.toString('base64'), alignment: timesOf(text) });
    }) as unknown as typeof fetch;
    const h = hold();
    answer = h.answer;
    const first = advanceRenders(app, { ...deps(), tts: slow });
    const job = await h.got;
    // Two minutes into the job, a run reaps what has run 15 minutes: not this render, whose clock started at the post.
    await advanceRenders(app, { ...deps(), now: () => new Date(Date.now() + 2 * 60_000) });
    expect(await statusOf(job.renderId)).toBe('RUNNING');
    h.release();
    await first;
    expect(await statusOf(job.renderId)).toBe('DONE');
  });

  it('reaps a render lost past 15 minutes, and a late answer from the worker never brings it back', async () => {
    const post = await video();
    expect(await ask(post)).toMatchObject({ ok: true });
    const h = hold();
    answer = h.answer;
    const first = advanceRenders(app, deps());
    const job = await h.got;
    expect(await renderPageFrame(app, job.renderId, '1', job.token)).not.toBeNull();
    // A minute short of the limit: still running.
    await advanceRenders(app, { ...deps(), now: () => new Date(Date.now() + STALL_MS - 60_000) });
    expect(await statusOf(job.renderId)).toBe('RUNNING');
    await db.superuser.$executeRawUnsafe(`UPDATE video_renders SET started_at = now() - interval '16 minutes' WHERE id = $1::uuid`, job.renderId);
    // An MP4 the worker left for it (its answer lost) goes with the reaped render: the quota does not count it.
    const file = path.join(dir, job.output);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, Buffer.alloc(MADE, 1));
    await advanceRenders(app, deps());
    const reaped = await db.superuser.videoRender.findUniqueOrThrow({ where: { id: job.renderId } });
    expect(reaped).toMatchObject({ status: 'FAILED', errorCode: 'STALLED', pageTokenHash: null, bytes: null });
    expect(reaped.finishedAt).not.toBeNull();
    await expect(stat(file)).rejects.toThrow(/ENOENT/);
    // The page closes with the token.
    expect(await renderPageFrame(app, job.renderId, '1', job.token)).toBeNull();
    h.release();
    await first;
    expect(await db.superuser.videoRender.findUniqueOrThrow({ where: { id: job.renderId } })).toMatchObject({ status: 'FAILED', errorCode: 'STALLED', bytes: null });
    // The late answer wrote the MP4 again; the run that sent the job removes it, the render having failed.
    await expect(stat(file)).rejects.toThrow(/ENOENT/);
  });

  it('draws a frame for the right token of a RUNNING render only, from its snapshot: a clip attached meanwhile stays out, and "Ajukan" then wants a new video', async () => {
    const post = await video();
    expect(await ask(post)).toMatchObject({ ok: true });
    const h = hold();
    answer = h.answer;
    const first = advanceRenders(app, deps());
    const job = await h.got;
    const last = String(job.frames.at(-1)!.n);
    const opening = await renderPageFrame(app, job.renderId, '1', job.token);
    expect(opening).toMatchObject({ opening: true, stpw: STPW, frame: { n: 1, name: 'Pembuka', aspect: 'VERTICAL', screen: SCREEN } });
    expect(await renderPageFrame(app, job.renderId, last, job.token)).toMatchObject({ opening: false, stpw: STPW, frame: { closing: true } });
    for (const [id, n, k] of [
      [job.renderId, '1', 'A'.repeat(43)],
      [job.renderId, '1', `${job.token}x`],
      [job.renderId, '99', job.token],
      [job.renderId, '0', job.token],
      [randomUUID(), '1', job.token],
    ] as const) {
      expect(await renderPageFrame(app, id, n, k), `${n} ${k.slice(0, 4)}`).toBeNull();
    }
    // A clip put on frame 1 while it runs changes the post's frames, not the snapshot the page draws.
    const clip = await readyClip(post);
    expect(await attach(post, 1, clip)).toMatchObject({ ok: true });
    expect((await renderPageFrame(app, job.renderId, '1', job.token))!.frame.clipId).toBeUndefined();
    // The STPW withdrawn meanwhile: no closing frame is drawn with a placeholder (the render then fails at the worker).
    await dropStpw();
    expect(await renderPageFrame(app, job.renderId, last, job.token)).toBeNull();
    expect(await renderPageFrame(app, job.renderId, '1', job.token)).toMatchObject({ stpw: null });
    h.release();
    await first;
    expect(await statusOf(job.renderId)).toBe('DONE');
    expect(await renderPageFrame(app, job.renderId, '1', job.token)).toBeNull();
    // The video is of the frames before the clip: "Ajukan" wants one of the frames of the moment.
    expect(await matchesNow(job.renderId)).toBe(false);
    expect(await rendersCurrent(app, post)).toEqual(new Set());
    expect(await submit(post)).toEqual({ ok: false, error: 'NO_RENDER' });
  });

  it('holds "Ajukan" until every aspect timeline has its video: a WIDE the worker refused is made again alone', async () => {
    const post = await video(['VERTICAL', 'WIDE']);
    // The refusal leaves part of an MP4 behind: it is removed, the finished VERTICAL one kept.
    answer = (job) => (job.width === 1920 ? { status: 422, body: { ok: false, code: 'CLIP_BAD' }, write: 10 } : made());
    await make(post);
    expect((await rows(post)).map((r) => [r.aspect, r.status, r.errorCode]).sort()).toEqual([
      ['VERTICAL', 'DONE', null],
      ['WIDE', 'FAILED', 'CLIP_BAD'],
    ]);
    const mp4Of = (aspect: string) => rows(post).then((all) => path.join(dir, post, 'renders', `${all.find((r) => r.aspect === aspect)!.id}.mp4`));
    await expect(stat(await mp4Of('WIDE'))).rejects.toThrow(/ENOENT/);
    expect((await stat(await mp4Of('VERTICAL'))).size).toBe(MADE);
    expect(await submit(post)).toEqual({ ok: false, error: 'NO_RENDER' });
    answer = made;
    await make(post);
    const all = await rows(post);
    expect(all.filter((r) => r.aspect === 'VERTICAL')).toHaveLength(1);
    expect(all.filter((r) => r.aspect === 'WIDE').map((r) => r.status)).toEqual(['FAILED', 'DONE']);
    expect(await submit(post)).toEqual({ ok: true, done: 'SUBMITTED', id: post });
  });

  it('takes only the newest finished video of an aspect: frames A, then B, then A again want a new video (owner, 7 Dec)', async () => {
    const post = await video();
    expect(await attach(post, 1, null)).toMatchObject({ ok: true }); // the frames as the app writes them
    await make(post);
    const [a] = await rows(post);
    const clip = await readyClip(post);
    expect(await attach(post, 1, clip)).toMatchObject({ ok: true, done: 'CLIP_ATTACHED' });
    await make(post);
    expect(await attach(post, 1, null)).toMatchObject({ ok: true, done: 'CLIP_REMOVED' });
    // The older video matches the frames again, but the newest one (B) is what a player and "Unduh MP4" show.
    expect(await matchesNow(a!.id)).toBe(true);
    const [, b] = await rows(post);
    expect((await rows(post)).map((r) => r.status)).toEqual(['DONE', 'DONE']);
    expect(await rendersCurrent(app, post)).toEqual(new Set());
    expect(await rendersOf(app, post)).toEqual([{ aspect: 'VERTICAL', latest: { id: b!.id, aspect: 'VERTICAL', status: 'DONE', errorCode: null, current: false }, done: { id: b!.id, aspect: 'VERTICAL', status: 'DONE', errorCode: null, current: false } }]);
    expect(await submit(post)).toEqual({ ok: false, error: 'NO_RENDER' });
    await make(post);
    const [, , c] = await rows(post);
    expect(await rendersCurrent(app, post)).toEqual(new Set(['VERTICAL']));
    expect(await rendersOf(app, post)).toMatchObject([{ aspect: 'VERTICAL', latest: { id: c!.id, current: true }, done: { id: c!.id, current: true } }]);
    expect(await submit(post)).toEqual({ ok: true, done: 'SUBMITTED', id: post });
  });

  it('shows per aspect the newest render as its status and the newest finished, kept one as its player (rendersOf)', async () => {
    const post = await video(['VERTICAL', 'WIDE']);
    expect(await attach(post, 1, null)).toMatchObject({ ok: true });
    await make(post);
    const first = await rows(post);
    const id = (aspect: string, list = first) => list.find((r) => r.aspect === aspect)!.id;
    const views = async () => [...(await rendersOf(app, post))].sort((x, y) => x.aspect.localeCompare(y.aspect));
    expect(await views()).toEqual([
      { aspect: 'VERTICAL', latest: { id: id('VERTICAL'), aspect: 'VERTICAL', status: 'DONE', errorCode: null, current: true }, done: { id: id('VERTICAL'), aspect: 'VERTICAL', status: 'DONE', errorCode: null, current: true } },
      { aspect: 'WIDE', latest: { id: id('WIDE'), aspect: 'WIDE', status: 'DONE', errorCode: null, current: true }, done: { id: id('WIDE'), aspect: 'WIDE', status: 'DONE', errorCode: null, current: true } },
    ]);
    // New frames (a clip on frame 1): both videos are of older frames. The WIDE one fails this time: its status is the
    // failure, its player still the older video.
    const clip = await readyClip(post);
    expect(await attach(post, 1, clip)).toMatchObject({ ok: true, done: 'CLIP_ATTACHED' });
    expect((await views()).map((v) => [v.aspect, v.latest.current, v.done?.current])).toEqual([
      ['VERTICAL', false, false],
      ['WIDE', false, false],
    ]);
    answer = (job) => (job.width === 1920 ? { status: 422, body: { ok: false, code: 'CLIP_BAD' } } : made());
    await make(post);
    const second = (await rows(post)).filter((r) => !first.some((f) => f.id === r.id));
    expect(await views()).toEqual([
      { aspect: 'VERTICAL', latest: { id: id('VERTICAL', second), aspect: 'VERTICAL', status: 'DONE', errorCode: null, current: true }, done: { id: id('VERTICAL', second), aspect: 'VERTICAL', status: 'DONE', errorCode: null, current: true } },
      { aspect: 'WIDE', latest: { id: id('WIDE', second), aspect: 'WIDE', status: 'FAILED', errorCode: 'CLIP_BAD', current: true }, done: { id: id('WIDE'), aspect: 'WIDE', status: 'DONE', errorCode: null, current: false } },
    ]);
    // A purged video is never played: the newest kept one is, even of older frames.
    await db.superuser.videoRender.update({ where: { id: id('VERTICAL', second) }, data: { purgedAt: new Date() } });
    const [tall] = await views();
    expect(tall).toMatchObject({ latest: { id: id('VERTICAL', second), status: 'DONE' }, done: { id: id('VERTICAL'), current: false } });
    await db.superuser.videoRender.update({ where: { id: id('VERTICAL') }, data: { purgedAt: new Date() } });
    expect((await views())[0]!.done).toBeNull();
    expect(await rendersCurrent(app, post)).toEqual(new Set());
  });

  it('refuses "Ajukan" while a video of the post waits or runs, so none finishes after it as the newest (owner, 7 Dec)', async () => {
    const post = await video();
    expect(await attach(post, 1, null)).toMatchObject({ ok: true });
    await make(post);
    const clip = await readyClip(post);
    expect(await attach(post, 1, clip)).toMatchObject({ ok: true, done: 'CLIP_ATTACHED' });
    expect(await ask(post)).toMatchObject({ ok: true });
    // Back to the frames of the finished video while the video of the clip waits: that finished one is current again.
    expect(await attach(post, 1, null)).toMatchObject({ ok: true, done: 'CLIP_REMOVED' });
    expect(await rendersCurrent(app, post)).toEqual(new Set(['VERTICAL']));
    expect(await submit(post)).toEqual({ ok: false, error: 'RENDER_PENDING' });
    const h = hold();
    answer = h.answer;
    const run = advanceRenders(app, deps());
    const job = await h.got;
    expect(await statusOf(job.renderId)).toBe('RUNNING');
    expect(await submit(post)).toEqual({ ok: false, error: 'RENDER_PENDING' });
    answer = made;
    h.release();
    await run;
    // The video of the clip finished last: it is the newest, and it is not of the frames of the moment.
    expect(await statusOf(job.renderId)).toBe('DONE');
    expect(await submit(post)).toEqual({ ok: false, error: 'NO_RENDER' });
    await make(post);
    expect(await submit(post)).toEqual({ ok: true, done: 'SUBMITTED', id: post });
    // Once submitted nothing more is queued, so the video "Ajukan" checked stays the newest.
    expect(await ask(post)).toEqual({ ok: false, error: 'RENDER_NOT_DRAFT' });
  });

  it('leaves "Ajukan" as it was while VIDEO_RENDER_ENABLED is blank: no video is asked for', async () => {
    const post = await video();
    process.env.VIDEO_RENDER_ENABLED = '';
    expect(await submit(post)).toEqual({ ok: true, done: 'SUBMITTED', id: post });
    expect(await db.superuser.videoRender.count()).toBe(0);
  });

  it('leaves "Ajukan" as it was for frames that cannot be read, renders on: they make no video', async () => {
    const post = await video(['VERTICAL'], [{ n: 1 }]);
    expect(await ask(post)).toEqual({ ok: false, error: 'RENDER_NO_FRAMES' });
    expect(await submit(post)).toEqual({ ok: true, done: 'SUBMITTED', id: post });
    expect(await db.superuser.videoRender.count()).toBe(0);
  });

  it('fails a render whose clip file is gone by the time it runs, and one the worker answers without its MP4', async () => {
    const post = await video();
    const clip = await readyClip(post);
    expect(await attach(post, 1, clip)).toMatchObject({ ok: true });
    expect(await ask(post)).toMatchObject({ ok: true });
    await rm(path.join(dir, post, 'clips', `${clip}.mp4`));
    await advanceRenders(app, deps());
    expect((await rows(post)).map((r) => [r.status, r.errorCode, r.pageTokenHash])).toEqual([['FAILED', 'CLIP_MISSING', null]]);
    expect(seen).toHaveLength(0);
    const other = await video();
    answer = (job) => ({ body: { ok: true, bytes: MADE, durationMs: Math.round(job.lengthSec * 1000) } });
    await make(other);
    expect((await rows(other)).map((r) => [r.status, r.errorCode, r.pageTokenHash])).toEqual([['FAILED', 'RENDER_FAILED', null]]);
    // An MP4 that is not the size the worker reported fails the render and is removed.
    const short = await video();
    answer = (job) => ({ write: 10, body: { ok: true, bytes: MADE, durationMs: Math.round(job.lengthSec * 1000) } });
    await make(short);
    const [s] = await rows(short);
    expect([s!.status, s!.errorCode, s!.bytes]).toEqual(['FAILED', 'RENDER_FAILED', null]);
    await expect(stat(path.join(dir, short, 'renders', `${s!.id}.mp4`))).rejects.toThrow(/ENOENT/);
  });

  it('fails a render whose run throws after the worker answered, removing the MP4 the worker wrote', async () => {
    const post = await video();
    // The database refuses the DONE write (a stand-in for a connection lost at that moment). Made inside the try, so a
    // half-made pair is dropped too.
    try {
      await db.superuser.$executeRawUnsafe(
        `CREATE OR REPLACE FUNCTION test_refuse_done() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'DONE' THEN RAISE EXCEPTION 'refused for the test'; END IF; RETURN NEW; END $$`,
      );
      await db.superuser.$executeRawUnsafe('CREATE TRIGGER test_refuse_done BEFORE UPDATE ON video_renders FOR EACH ROW EXECUTE FUNCTION test_refuse_done()');
      await make(post);
    } finally {
      await db.superuser.$executeRawUnsafe('DROP TRIGGER IF EXISTS test_refuse_done ON video_renders');
      await db.superuser.$executeRawUnsafe('DROP FUNCTION IF EXISTS test_refuse_done()');
    }
    const [r] = await rows(post);
    expect([r!.status, r!.errorCode, r!.bytes, r!.pageTokenHash]).toEqual(['FAILED', 'RENDER_FAILED', null, null]);
    expect(seen).toHaveLength(1);
    await expect(stat(path.join(dir, post, 'renders', `${r!.id}.mp4`))).rejects.toThrow(/ENOENT/);
  });

  it('removes the MP4 when the run throws after the reaper ended the render: the render stays as the reaper left it', async () => {
    const post = await video();
    expect(await ask(post)).toMatchObject({ ok: true });
    // While the worker makes it, the reaper ends the render; then the run throws as it settles (here at the clock read for the
    // DONE write). Its own FAILED write then finds no RUNNING row, so only the read-back tells it the MP4 must go.
    let refuse = false;
    answer = async (job) => {
      await db.superuser.videoRender.update({ where: { id: job.renderId }, data: { status: 'FAILED', errorCode: 'STALLED', finishedAt: new Date(), pageTokenHash: null } });
      refuse = true;
      return made();
    };
    const now = (): Date => {
      if (!refuse) return new Date();
      refuse = false;
      throw new Error('refused for the test');
    };
    await advanceRenders(app, { ...deps(), now });
    const [r] = await rows(post);
    expect([r!.status, r!.errorCode, r!.bytes, r!.pageTokenHash]).toEqual(['FAILED', 'STALLED', null, null]);
    expect(seen).toHaveLength(1);
    await expect(stat(path.join(dir, post, 'renders', `${r!.id}.mp4`))).rejects.toThrow(/ENOENT/);
  });

  it('posts to the worker over node:http (every render above does): the request as sent, the answer as read, no redirect followed, a signal that runs out', async () => {
    const url = new URL('/render', env.RENDER_URL);
    const post = (signal?: AbortSignal) =>
      workerFetch(url, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(FIXTURE), ...(signal ? { signal } : {}) });
    answer = () => ({ status: 422, body: { ok: false, code: 'CLIP_BAD' } });
    const res = await post();
    expect([res.status, res.headers.get('content-type'), await res.json()]).toEqual([422, 'application/json', { ok: false, code: 'CLIP_BAD' }]);
    expect(seen.at(-1)).toMatchObject({ method: 'POST', url: '/render', auth: `Bearer ${TOKEN}`, job: FIXTURE });
    // A redirect is an answer like any other, never followed; an answer with no body reads as none.
    answer = () => ({ status: 307 });
    expect((await post()).status).toBe(307);
    answer = () => ({ status: 204 });
    const empty = await post();
    expect([empty.status, empty.body]).toEqual([204, null]);
    // A worker slower than the signal: the post ends with the signal's own reason, as fetch does (postJob logs a TimeoutError
    // and rings no alarm).
    const h = hold();
    answer = h.answer;
    const late = await post(AbortSignal.timeout(200)).then(
      () => null,
      (e: unknown) => e as Error,
    );
    h.release();
    expect(late?.name).toBe('TimeoutError');
    await expect(workerFetch('https://127.0.0.1:1/render')).rejects.toThrow(/plain http only/);
  });

  it('fails a render whose MP4 runs more than a second off the job either way, removing it, and keeps one a second off', async () => {
    for (const [off, kept] of [
      [1001, false],
      [-1001, false],
      [1000, true],
      [-1000, true],
    ] as const) {
      const post = await video();
      answer = (job) => ({ write: MADE, body: { ok: true, bytes: MADE, durationMs: Math.round(job.lengthSec * 1000) + off } });
      await make(post);
      const [r] = await rows(post);
      const file = path.join(dir, post, 'renders', `${r!.id}.mp4`);
      if (kept) {
        expect([r!.status, r!.bytes, r!.durationMs], String(off)).toEqual(['DONE', BigInt(MADE), Math.round(seen.at(-1)!.job.lengthSec * 1000) + off]);
        expect((await stat(file)).size).toBe(MADE);
      } else {
        expect([r!.status, r!.errorCode, r!.bytes, r!.durationMs, r!.pageTokenHash], String(off)).toEqual(['FAILED', 'RENDER_FAILED', null, null, null]);
        await expect(stat(file)).rejects.toThrow(/ENOENT/);
      }
    }
  });

  it('stops and resumes making videos: what waits is cancelled, nothing new is queued or run, every flip kept with its reason', async () => {
    const post = await video(['VERTICAL', 'WIDE']);
    expect(await ask(post)).toMatchObject({ ok: true });
    expect(await setRenderSwitch(app, who(BOSS, 'DIREKTUR'), marketing, true, 'Uji berhenti')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setRenderSwitch(app, who(BOSS, 'DIREKTUR'), direksi, true, '   ')).toEqual({ ok: false, error: 'REASON_REQUIRED' });
    expect(await setRenderSwitch(app, who(BOSS, 'DIREKTUR'), direksi, true, 'Uji berhenti')).toEqual({ ok: true, done: 'RENDER_STOPPED', id: '' });
    expect((await rows(post)).map((r) => [r.status, r.errorCode])).toEqual([
      ['FAILED', 'SWITCHED_OFF'],
      ['FAILED', 'SWITCHED_OFF'],
    ]);
    expect(await db.superuser.killSwitch.findUniqueOrThrow({ where: { scope: 'video:render' } })).toMatchObject({ engaged: true, reason: 'Uji berhenti', changedBy: BOSS });
    expect(await ask(post)).toEqual({ ok: false, error: 'SWITCHED_OFF' });
    // A render that slipped into the queue anyway is cancelled by the next run, never sent to the worker.
    await db.superuser.$executeRawUnsafe(
      `INSERT INTO video_renders (content_id, aspect, frames, frames_md5, requested_by) SELECT content_id, 'VERTICAL'::"VideoAspect", frames, md5(frames::text), $2::uuid FROM video_assets WHERE content_id = $1::uuid`,
      post,
      WRITER,
    );
    await advanceRenders(app, deps());
    expect((await rows(post)).every((r) => r.status === 'FAILED' && r.errorCode === 'SWITCHED_OFF')).toBe(true);
    expect(seen).toHaveLength(0);
    expect(await setRenderSwitch(app, who(BOSS, 'DIREKTUR'), direksi, false, 'Uji jalan lagi')).toEqual({ ok: true, done: 'RENDER_STARTED', id: '' });
    const flips = await db.superuser.killSwitchEvent.findMany({ where: { scope: 'video:render' } });
    expect(flips.map((e) => `${e.engaged} ${e.reason} ${e.changedBy}`).sort()).toEqual([`false Uji jalan lagi ${BOSS}`, `true Uji berhenti ${BOSS}`]);
    await make(post);
    expect([...(await rendersCurrent(app, post))].sort()).toEqual(['VERTICAL', 'WIDE']);
  });
});
