// AI-18d: "Buat video" (plan section 4, V3). A writer queues one render per aspect timeline of a draft. Each row holds a
// snapshot of the frames copied in SQL with its md5 from the same statement, so a clip or a word changed while it waits or
// runs never reaches it, and "Ajukan" asks for renders of the frames of the moment (rendersCurrent). advanceRenders runs the
// queue one render at a time on the box: it reaps a render lost past 15 minutes, claims the oldest waiting one, makes (or
// replays) its narration, times its frames, and posts the job to the render worker on the private network. The worker opens
// the token-only page /render/<id>/<n> for each frame, builds the MP4 with ffmpeg and writes it to the shared volume.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { rm, stat } from 'node:fs/promises';

import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { sendAlarm } from '@/lib/alarm';
import { mayWriteClaim } from '@/lib/claims/rules';
import { readBody } from '@/lib/http-body';
import { applyKillSwitch, isSwitchedOff } from '@/lib/llm-guard';
import { AlarmThrottle, throttledAlarm } from '@/lib/n8n-failure';

import { type ASPECTS, renderEnabled } from './config';
import { absPath, quotaFits, relPath } from './files';
import { type Frame, parseFrames } from './frames';
import { keptNarration, narrate } from './narration';
import { stpwText } from './rules';
import { type Alignment, FPS, frameShots, narrationText, type Shot, timeline } from './timeline';
import { workerFetch } from './worker-http';

type Env = Record<string, string | undefined>;
type Aspect = (typeof ASPECTS)[number];
type Tx = Prisma.TransactionClient;

export const RENDER_SWITCH = 'video:render';
/** A render still RUNNING this long after it started was lost (the web restarted under it); the worker gives up at 12 minutes. */
export const STALL_MS = 15 * 60_000;
/** How long the web waits for the worker's answer: past the worker's own limit, short of the reaper (render/server.test.mjs holds the order). */
export const JOB_TIMEOUT_MS = 13 * 60_000;
/** Room a render may take on the volume, checked against the quota when it is queued (plan section 2.3); nothing is held. The worker caps each file it writes at the same (render/graph.mjs MAX_BYTES). */
export const RENDER_HEADROOM_BYTES = 300 * 1024 ** 2;
/** How far the MP4's length may be from the job's (a frame, the audio encoder's padding). */
const DURATION_SLACK_MS = 1000;
/** The longest video (video_assets' CHECK and the edit form): a snapshot is read against it. */
const MAX_VIDEO_SEC = 600;
/** The codes the worker may answer with; anything else is RENDER_FAILED. */
const WORKER_CODES: ReadonlySet<string> = new Set(['CLIP_BAD', 'CLIP_MISSING', 'RENDER_FAILED']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A page token: 32 random bytes in base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The picture of each aspect, in pixels (plan section 2.2). */
export const SIZES: Record<Aspect, { width: number; height: number }> = { VERTICAL: { width: 1080, height: 1920 }, WIDE: { width: 1920, height: 1080 }, SQUARE: { width: 1080, height: 1080 } };

const sha256 = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(createHash('sha256').update(text, 'utf8').digest());

/** Whether `k` is the page token of a render whose sha256 is `hash`, compared in constant time. */
export function tokenMatches(hash: Uint8Array | null, k: string): boolean {
  if (!hash || hash.length !== 32 || !TOKEN.test(k)) return false;
  return timingSafeEqual(Buffer.from(hash), Buffer.from(sha256(k)));
}

/** The frames of one aspect timeline of a stored snapshot, in order (none when it cannot be read). */
const timelineOf = (snapshot: unknown, aspect: string): Frame[] => (parseFrames(snapshot, MAX_VIDEO_SEC) ?? []).filter((f) => f.aspect === aspect);

/** The opening frame moves: the first frame of the segment "Pembuka" of its timeline (plan section 2.2). */
const openingOf = (frames: readonly Frame[]): Frame | undefined => frames.find((f) => f.name === 'Pembuka');

// ---------------------------------------------------------------------------------------------------------------------------
// The renders a page shows, and the submit gate.

/**
 * The aspects of a post whose video is of its frames as they are now: the NEWEST finished, unpurged render of the aspect
 * (created_at, then id) has the md5 of the frames (owner, 7 Dec). The player, "Unduh MP4" and the purge of superseded
 * renders (V5) take the same newest one, so the video that passed "Ajukan" is the one approved, downloaded and kept.
 */
export async function rendersCurrent(db: Tx | PrismaClient, contentId: string): Promise<Set<Aspect>> {
  const rows = await db.$queryRaw<{ aspect: Aspect }[]>`
    SELECT n.aspect::text AS aspect
    FROM (
      SELECT DISTINCT ON (r.aspect) r.aspect, r.frames_md5
      FROM video_renders r
      WHERE r.content_id = ${contentId}::uuid AND r.status = 'DONE' AND r.purged_at IS NULL
      ORDER BY r.aspect, r.created_at DESC, r.id DESC
    ) n JOIN video_assets a ON a.content_id = ${contentId}::uuid
    WHERE n.frames_md5 = md5(a.frames::text)`;
  return new Set(rows.map((r) => r.aspect));
}

export type RenderRow = { id: string; aspect: Aspect; status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED'; errorCode: string | null; current: boolean };
export type RenderView = { aspect: Aspect; latest: RenderRow; done: RenderRow | null };

/** Per aspect: the newest render (its status line), and the newest DONE one still on the volume (the player; rendersCurrent's). */
export async function rendersOf(db: PrismaClient, contentId: string): Promise<RenderView[]> {
  const rows = await db.$queryRaw<(Omit<RenderRow, 'current'> & { current: boolean | null; playable: boolean })[]>`
    SELECT r.id::text AS id, r.aspect::text AS aspect, r.status::text AS status, r.error_code AS "errorCode",
           r.frames_md5 = md5(a.frames::text) AS current, r.status = 'DONE' AND r.purged_at IS NULL AS playable
    FROM video_renders r LEFT JOIN video_assets a ON a.content_id = r.content_id
    WHERE r.content_id = ${contentId}::uuid
    ORDER BY r.created_at DESC, r.id DESC`;
  const views = new Map<Aspect, RenderView>();
  for (const r of rows) {
    const row: RenderRow = { id: r.id, aspect: r.aspect, status: r.status, errorCode: r.errorCode, current: r.current === true };
    const v = views.get(r.aspect);
    if (!v) views.set(r.aspect, { aspect: r.aspect, latest: row, done: r.playable ? row : null });
    else if (!v.done && r.playable) v.done = row;
  }
  return [...views.values()];
}

// ---------------------------------------------------------------------------------------------------------------------------
// "Buat video".

export type RequestCode = 'NOT_RENDERER' | 'NO_ITEM' | 'SWITCHED_OFF' | 'RENDER_NOT_DRAFT' | 'RENDER_NO_FRAMES' | 'NO_STPW' | 'CLIP_MISSING' | 'RENDER_BUSY' | 'RENDER_CURRENT' | 'QUOTA';
export type RequestResult = { ok: true; done: 'RENDER_QUEUED'; id: string } | { ok: false; error: RequestCode };

/**
 * Queues a render of each aspect timeline of a VIDEO draft that has none of its frames as they are now and none waiting or
 * running: a writer, the switch off, the frames readable, an approved STPW for the post's day (the closing frame shows it),
 * every clip on a frame still there, and room for the MP4s under the quota. The caller then starts advanceRenders.
 */
export async function requestRender(db: PrismaClient, who: Who, access: TeamAccess, contentId: string, env: Env = process.env): Promise<RequestResult> {
  const no = (error: RequestCode): RequestResult => ({ ok: false, error });
  if (!mayWriteClaim(access) || !renderEnabled(env)) return no('NOT_RENDERER');
  if (!UUID.test(contentId)) return no('NO_ITEM');
  const id = contentId.toLowerCase();
  if (await isSwitchedOff(db, RENDER_SWITCH)) return no('SWITCHED_OFF');
  return db.$transaction(async (tx) => {
    // The post's own lock: an edit, an "Ajukan" or another "Buat video" of it waits for this one.
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await tx.contentItem.findUnique({ where: { id }, select: { format: true, status: true, scheduledOn: true, videoAsset: { select: { frames: true, durationSec: true } } } });
    if (!item || item.format !== 'VIDEO' || !item.videoAsset) return no('NO_ITEM');
    if (item.status !== 'DRAFT' && item.status !== 'REJECTED') return no('RENDER_NOT_DRAFT');
    const frames = parseFrames(item.videoAsset.frames, item.videoAsset.durationSec);
    if (!frames) return no('RENDER_NO_FRAMES');
    if (!(await stpwText(tx, item.scheduledOn))) return no('NO_STPW');
    const clips = [...new Set(frames.flatMap((f) => (f.clipId ? [f.clipId] : [])))];
    if (clips.length > 0 && (await tx.videoClip.count({ where: { id: { in: clips }, contentId: id, status: 'READY', purgedAt: null } })) !== clips.length) return no('CLIP_MISSING');
    // An aspect already finished from these frames is not made again; one still waiting or running is left to finish.
    const current = await rendersCurrent(tx, id);
    const stale = [...new Set(frames.map((f) => f.aspect))].filter((a) => !current.has(a));
    if (stale.length === 0) return no('RENDER_CURRENT');
    const active = new Set((await tx.videoRender.findMany({ where: { contentId: id, status: { in: ['QUEUED', 'RUNNING'] } }, select: { aspect: true } })).map((r) => r.aspect));
    const wanted = stale.filter((a) => !active.has(a));
    if (wanted.length === 0) return no('RENDER_BUSY');
    if (!(await quotaFits(tx, RENDER_HEADROOM_BYTES * wanted.length))) return no('QUOTA');
    for (const aspect of wanted) {
      // The snapshot and its md5 come from one statement, so they are the same frames.
      await tx.$executeRaw`
        INSERT INTO video_renders (id, content_id, aspect, frames, frames_md5, requested_by)
        SELECT gen_random_uuid(), content_id, ${aspect}::"VideoAspect", frames, md5(frames::text), ${who.sub}::uuid
        FROM video_assets WHERE content_id = ${id}::uuid`;
    }
    return { ok: true, done: 'RENDER_QUEUED', id } as const;
  });
}

// ---------------------------------------------------------------------------------------------------------------------------
// The switch "Hentikan pembuatan video".

export type SwitchResult = { ok: true; done: 'RENDER_STOPPED' | 'RENDER_STARTED'; id: string } | { ok: false; error: 'NOT_ALLOWED' | 'REASON_REQUIRED' };

/** Stops or resumes making videos (manage users, a reason both ways, kept in kill_switch_events). Stopping cancels what waits. */
export async function setRenderSwitch(db: PrismaClient, who: Who, access: TeamAccess, engaged: boolean, reasonRaw: string, now: Date = new Date()): Promise<SwitchResult> {
  if (!access.manage || !renderEnabled()) return { ok: false, error: 'NOT_ALLOWED' };
  const reason = reasonRaw.trim();
  if (!reason || reason.length > 500) return { ok: false, error: 'REASON_REQUIRED' };
  await db.$transaction(async (tx) => {
    await applyKillSwitch(tx, { scope: RENDER_SWITCH, engaged, reason, changedBy: who.sub });
    if (engaged) await tx.videoRender.updateMany({ where: { status: 'QUEUED' }, data: { status: 'FAILED', errorCode: 'SWITCHED_OFF', finishedAt: now } });
  });
  return { ok: true, done: engaged ? 'RENDER_STOPPED' : 'RENDER_STARTED', id: '' };
}

// ---------------------------------------------------------------------------------------------------------------------------
// The render page.

/** What the render page draws: frame `n` of a RUNNING render whose token is `k`, or null (the page answers 404). */
export async function renderPageFrame(db: PrismaClient, renderId: string, nRaw: string, k: string): Promise<{ frame: Frame; opening: boolean; stpw: string | null } | null> {
  if (!UUID.test(renderId) || !/^[1-9][0-9]{0,2}$/.test(nRaw) || !TOKEN.test(k)) return null;
  const row = await db.videoRender.findUnique({ where: { id: renderId.toLowerCase() }, select: { status: true, pageTokenHash: true, aspect: true, frames: true, content: { select: { scheduledOn: true } } } });
  if (!row || row.status !== 'RUNNING' || !tokenMatches(row.pageTokenHash, k)) return null;
  const frames = timelineOf(row.frames, row.aspect);
  const frame = frames.find((f) => f.n === Number(nRaw));
  if (!frame) return null;
  const stpw = await stpwText(db, row.content.scheduledOn);
  // A closing frame without its STPW would put the placeholder in a video: refused, so the render fails instead.
  if (frame.closing && !stpw) return null;
  return { frame, opening: frame === openingOf(frames), stpw };
}

// ---------------------------------------------------------------------------------------------------------------------------
// The job the worker gets (render/contract.mjs checks the same shape; render/fixtures/job.json is one).

export type RenderJob = {
  renderId: string;
  width: number;
  height: number;
  fps: number;
  /** The render page's token, `k` on /render/<renderId>/<n>. */
  token: string;
  /** The narration under /data/video, and how much ffmpeg speeds it up (1 = as spoken). */
  audio: string;
  tempo: number;
  /** The whole video: the last word, then the 2 s hold. */
  lengthSec: number;
  /** Where the MP4 goes under /data/video. */
  output: string;
  /**
   * In order, back to back from 0 to lengthSec; `clip` under /data/video or null (the kit design fills the frame). `shots`:
   * the pictures of the frame where its picture changes (timeline.ts frameShots), each with the word of its subtitle lit.
   */
  frames: { n: number; startSec: number; endSec: number; clip: string | null; shots: Shot[] }[];
};

/** The job of one render from its frames, their clips' files, the narration (its timings and length) and the timeline. Pure. */
export function renderJob(i: { renderId: string; contentId: string; aspect: Aspect; token: string; audioId: string; frames: readonly Frame[]; clips: ReadonlyMap<string, string>; alignment: Alignment | null; audioSec: number; tempo: number; starts: readonly number[]; lengthSec: number }): RenderJob {
  const opening = openingOf(i.frames);
  // The opening and the closing frame move (plan section 2.2).
  const shots = frameShots(i.frames, i.frames.map((f) => f === opening || f.closing === true), i.alignment, i.audioSec, i);
  return {
    renderId: i.renderId,
    ...SIZES[i.aspect],
    fps: FPS,
    token: i.token,
    audio: relPath(i.contentId, 'audio', i.audioId, 'mp3'),
    tempo: i.tempo,
    lengthSec: i.lengthSec,
    output: relPath(i.contentId, 'renders', i.renderId, 'mp4'),
    frames: i.frames.map((f, k) => ({
      n: f.n,
      startSec: i.starts[k]!,
      endSec: i.starts[k + 1] ?? i.lengthSec,
      clip: f.clipId ? (i.clips.get(f.clipId) ?? null) : null,
      shots: shots[k]!,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// The queue.

type Claimed = { id: string; contentId: string; aspect: Aspect; frames: unknown; token: string };
type Deps = { env?: Env; worker?: typeof fetch; tts?: typeof fetch; now?: () => Date; alarms?: AlarmThrottle };
export type WorkerAnswer = { kind: 'done'; bytes: number; durationMs: number } | { kind: 'busy' } | { kind: 'failed'; code: string };

// Alarms about the worker: one of a kind an hour. ponytail: per process (one web instance); a restart may send one more.
const alarms = new AlarmThrottle(60 * 60_000);
const workerAlarm = (kind: string, text: string, throttle: AlarmThrottle) => throttledAlarm(throttle, `render:${kind}`, text, sendAlarm);

/** A unique index said no: here only video_renders_one_running, so another run owns the box. */
const isUniqueClash = (e: unknown): boolean => {
  const x = e as { code?: unknown; message?: unknown } | null;
  return x?.code === 'P2002' || x?.code === '23505' || /\b23505\b|video_renders_one_running/.test(String(x?.message ?? ''));
};

/** Takes the oldest waiting render for this run, or null when none waits or another run owns the box. */
async function claim(db: PrismaClient, now: Date): Promise<Claimed | null> {
  const token = randomBytes(32).toString('base64url');
  try {
    return await db.$transaction(async (tx) => {
      const [next] = await tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM video_renders WHERE status = 'QUEUED' ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!next) return null;
      const r = await tx.videoRender.update({ where: { id: next.id }, data: { status: 'RUNNING', startedAt: now, pageTokenHash: sha256(token) }, select: { id: true, contentId: true, aspect: true, frames: true } });
      return { ...r, token };
    });
  } catch (e) {
    if (isUniqueClash(e)) return null;
    throw e;
  }
}

/** Ends a RUNNING render (never one the reaper or the switch already ended). */
const settle = (db: PrismaClient, id: string, data: Prisma.VideoRenderUpdateManyMutationInput) => db.videoRender.updateMany({ where: { id, status: 'RUNNING' }, data: { ...data, pageTokenHash: null } });

/** Removes the MP4 of a render that did not end DONE: no one sees it and the quota does not count it. */
async function dropOutput(contentId: string, id: string, env: Env): Promise<void> {
  try {
    await rm(absPath(relPath(contentId, 'renders', id, 'mp4'), env), { force: true });
  } catch (e) {
    console.error(`video: the MP4 of render ${id} could not be removed (${(e as Error | null)?.name ?? 'error'})`);
  }
}

/** While "Hentikan pembuatan video" is on, what waits is cancelled. True when it is on. */
async function cancelIfStopped(db: PrismaClient, at: Date): Promise<boolean> {
  if (!(await isSwitchedOff(db, RENDER_SWITCH))) return false;
  await db.videoRender.updateMany({ where: { status: 'QUEUED' }, data: { status: 'FAILED', errorCode: 'SWITCHED_OFF', finishedAt: at } });
  return true;
}

/** The files of the clips on `frames` (clip id to path under /data/video), or null when one is gone. */
async function clipFiles(db: PrismaClient, contentId: string, frames: readonly Frame[], env: Env): Promise<Map<string, string> | null> {
  const ids = [...new Set(frames.flatMap((f) => (f.clipId ? [f.clipId] : [])))];
  if (ids.length === 0) return new Map();
  const rows = await db.videoClip.findMany({ where: { id: { in: ids }, contentId, status: 'READY', purgedAt: null }, select: { id: true, ext: true } });
  if (rows.length !== ids.length) return null;
  const out = new Map<string, string>();
  for (const r of rows) {
    const rel = relPath(contentId, 'clips', r.id, r.ext === 'mov' ? 'mov' : 'mp4');
    if (!(await stat(absPath(rel, env)).then((s) => s.isFile(), () => false))) return null;
    out.set(r.id, rel);
  }
  return out;
}

/**
 * The worker's /render on RENDER_URL, which must be a bare http origin on the private network (workerFetch speaks no TLS): a
 * path, a query or a user in it would be dropped or sent along.
 */
function workerUrl(raw: string | undefined): URL | null {
  try {
    const base = new URL((raw ?? '').trim());
    if (base.protocol !== 'http:' || base.pathname !== '/' || base.search || base.hash || base.username || base.password) return null;
    return new URL('/render', base);
  } catch {
    return null;
  }
}

/** The worker's JSON answer, read up to 4 KiB (a longer or unreadable one is no answer, and its connection is let go). */
async function answerOf(res: Response): Promise<{ ok?: unknown; bytes?: unknown; durationMs?: unknown; code?: unknown } | null> {
  const raw = await readBody(res, 4096).catch(() => null);
  // A length declared over the limit is refused before any read, so the body is still open: closed here, not by the worker.
  if (!raw) await res.body?.cancel().catch(() => undefined);
  try {
    const j: unknown = raw ? JSON.parse(raw.toString('utf8')) : null;
    return j && typeof j === 'object' ? j : null;
  } catch {
    return null;
  }
}

/** Posts the job to the worker (POST <RENDER_URL>/render, Bearer RENDER_TOKEN) and reads its answer. Never throws. */
export async function postJob(job: RenderJob, env: Env, fetchImpl: typeof fetch, throttle: AlarmThrottle = alarms): Promise<WorkerAnswer> {
  const token = (env.RENDER_TOKEN ?? '').trim();
  const url = workerUrl(env.RENDER_URL);
  if (!url || !token) {
    await workerAlarm('CONFIG', 'video: RENDER_URL (an http origin, no path) or RENDER_TOKEN is not set, so no video is made', throttle);
    return { kind: 'failed', code: 'RENDER_FAILED' };
  }
  try {
    // A redirect is refused, not followed: the token would go along to wherever it points.
    const res = await fetchImpl(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(job), redirect: 'error', signal: AbortSignal.timeout(JOB_TIMEOUT_MS) });
    if (res.status === 409) {
      await res.body?.cancel();
      // Busy happens only when a job outlived the web that sent it, and the reaper waits past the worker's own limit: a worker
      // still busy then is stuck, and every render waits behind it.
      await workerAlarm('BUSY', 'video: the render worker is still busy with another job (409); the render waits for the next tick', throttle);
      return { kind: 'busy' };
    }
    const j = await answerOf(res);
    const whole = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
    if (res.ok && j?.ok === true && whole(j.bytes) && whole(j.durationMs)) return { kind: 'done', bytes: j.bytes, durationMs: j.durationMs };
    const code = typeof j?.code === 'string' && WORKER_CODES.has(j.code) ? j.code : 'RENDER_FAILED';
    if (res.status === 401 || res.status === 403) await workerAlarm('AUTH', `video: the render worker refused the token (${res.status}): check RENDER_TOKEN on both sides`, throttle);
    else console.error(`video: render ${job.renderId} failed on the worker (${res.status}, ${code})`);
    return { kind: 'failed', code };
  } catch (e) {
    const name = (e as Error | null)?.name ?? 'error';
    if (name === 'TimeoutError') console.error('video: the render worker did not answer within 13 minutes');
    else await workerAlarm('UNREACHABLE', `video: the render worker could not be reached (${name})`, throttle);
    return { kind: 'failed', code: 'RENDER_FAILED' };
  }
}

/** Runs one claimed render to its end. 'busy': the worker is still on a job a restart left behind; the render waits again. */
async function runRender(db: PrismaClient, job: Claimed, deps: Deps): Promise<'next' | 'busy'> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => new Date());
  const fail = async (code: string): Promise<'next'> => {
    await settle(db, job.id, { status: 'FAILED', errorCode: code, finishedAt: now() });
    return 'next';
  };
  try {
    const frames = timelineOf(job.frames, job.aspect);
    if (frames.length === 0) return await fail('RENDER_FAILED');
    const post = await db.contentItem.findUnique({ where: { id: job.contentId }, select: { scheduledOn: true } });
    if (!post || !(await stpwText(db, post.scheduledOn))) return await fail('NO_STPW');
    const clips = await clipFiles(db, job.contentId, frames, env);
    if (!clips) return await fail('CLIP_MISSING');
    const text = narrationText(frames);
    const said = await narrate(db, job.contentId, text, { env, ...(deps.tts ? { fetchImpl: deps.tts } : {}) });
    if (!said.ok) return await fail(said.code);
    const kept = await keptNarration(db, job.contentId, text, env);
    if (!kept) return await fail('TTS_FAILED');
    // The timeline runs to the end of the snapshot's own last frame: the length its frames were made for.
    const t = timeline(frames, kept.alignment, kept.durationMs / 1000, Math.max(...frames.map((f) => f.endSec)));
    if (!t.ok) return await fail(t.code);
    const body = renderJob({ renderId: job.id, contentId: job.contentId, aspect: job.aspect, token: job.token, audioId: kept.id, frames, clips, alignment: kept.alignment, audioSec: kept.durationMs / 1000, tempo: t.tempo, starts: t.starts, lengthSec: t.lengthSec });
    // The reaper's clock starts again with the job, so the worker has its whole time whatever the narration took. A render
    // reaped meanwhile is not sent: its page token is gone.
    if ((await db.videoRender.updateMany({ where: { id: job.id, status: 'RUNNING' }, data: { startedAt: now() } })).count === 0) return 'next';
    const answer = await postJob(body, env, deps.worker ?? workerFetch, deps.alarms ?? alarms);
    if (answer.kind === 'busy') {
      await db.videoRender.updateMany({ where: { id: job.id, status: 'RUNNING' }, data: { status: 'QUEUED', startedAt: null, pageTokenHash: null } });
      return 'busy';
    }
    if (answer.kind === 'failed') {
      // The worker ends its own job at 12 minutes, before the web stops waiting at 13, so nothing writes after this. A
      // worker that kept going after a dropped connection leaves a late file of a FAILED render: the daily purge takes it
      // (plan section 2.3).
      await dropOutput(job.contentId, job.id, env);
      return await fail(answer.code);
    }
    const size = await stat(absPath(body.output, env)).then((s) => (s.isFile() ? s.size : null), () => null);
    if (size !== answer.bytes) {
      console.error(`video: the worker reported ${answer.bytes} bytes for render ${job.id}, the volume holds ${size ?? 'no file'}`);
      await dropOutput(job.contentId, job.id, env);
      return await fail('RENDER_FAILED');
    }
    // The MP4 runs the length of the job: a video cut short or run on is not the one the frames were timed for.
    if (Math.abs(answer.durationMs - Math.round(body.lengthSec * 1000)) > DURATION_SLACK_MS) {
      console.error(`video: the worker reported ${answer.durationMs} ms for render ${job.id}, the job is ${body.lengthSec} s`);
      await dropOutput(job.contentId, job.id, env);
      return await fail('RENDER_FAILED');
    }
    const done = await settle(db, job.id, { status: 'DONE', bytes: BigInt(answer.bytes), durationMs: answer.durationMs, finishedAt: now() });
    // Reaped while the worker made it: the render failed, so its MP4 goes.
    if (done.count === 0) await dropOutput(job.contentId, job.id, env);
    return 'next';
  } catch (e) {
    console.error(`video: render ${job.id} failed (${(e as Error | null)?.name ?? 'error'})`);
    await settle(db, job.id, { status: 'FAILED', errorCode: 'RENDER_FAILED', finishedAt: now() });
    // Whatever the worker wrote goes, unless a DONE was written before the throw: that one keeps its file.
    if ((await db.videoRender.findUnique({ where: { id: job.id }, select: { status: true } }))?.status !== 'DONE') await dropOutput(job.contentId, job.id, env);
    return 'next';
  }
}

/**
 * Works the queue until it is empty: reap, then (switch off) claim and run the oldest waiting render, one at a time. Returns
 * at once when another run owns the box (that run takes the next one when it is done), and when the worker is still busy
 * with a job a restart left behind (the next tick tries again). The switch cancels what waits.
 */
export async function advanceRenders(db: PrismaClient, deps: Deps = {}): Promise<void> {
  const env = deps.env ?? process.env;
  if (!renderEnabled(env)) return;
  const now = deps.now ?? (() => new Date());
  for (;;) {
    const at = now();
    const reaped = await db.videoRender.updateManyAndReturn({
      where: { status: 'RUNNING', startedAt: { lt: new Date(at.getTime() - STALL_MS) } },
      data: { status: 'FAILED', errorCode: 'STALLED', finishedAt: at, pageTokenHash: null },
      select: { id: true, contentId: true },
    });
    // The worker is past its own limit by now, so what it wrote for a reaped render is no video.
    for (const r of reaped) await dropOutput(r.contentId, r.id, env);
    if (await cancelIfStopped(db, at)) return;
    const job = await claim(db, at);
    if (!job) return;
    if ((await runRender(db, job, deps)) === 'busy') {
      // The switch turned on while the worker was asked: the render just put back is cancelled now, not at the next tick.
      // ponytail: a flip in the same few milliseconds as the put-back is caught by the next tick (10 minutes).
      await cancelIfStopped(db, now());
      return;
    }
  }
}
