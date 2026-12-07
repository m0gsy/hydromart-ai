// AI-18f: the daily purge of the video volume (plan section 2.3; n8n ai-video-purge at 02:30 WIB). Rows stay and get
// purged_at, their files go: the quota counts rows, so a purged row frees its share at once. Then the disk is swept for what
// no row explains: the folders of removed posts, the worker's _work folders and .tmp files left for a day, files without a
// row (a removal that failed after its row was gone), files of purged rows, and late files of FAILED renders. Every step is
// safe to run twice; a file already gone is fine. Last, the quota: past 80% one alarm a day.
import type { Dirent } from 'node:fs';
import { lstat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

import type { PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { addDays, wibDate } from '@/lib/read/format';

import { absPath, type FileKind, QUOTA_BYTES, relPath, removeFile, usedBytes, videoDir } from './files';

type Env = Record<string, string | undefined>;
const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A file the app writes under <contentId>/<kind>/: a finished one, or one still under .tmp. */
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(mp4|mov|mp3)(\.tmp)?$/;
const KINDS: readonly FileKind[] = ['clips', 'audio', 'renders'];
/** The share of the quota past which on-call hears about it, once a day. */
export const QUOTA_ALARM_SHARE = 0.8;

/** What the retention rules read of a post: its state, its dates, and when its newest clip, narration or render was made. */
export type PostAge = { status: string; createdAt: Date; decidedAt: Date | null; tayangOn: string | null; lastFile: Date | null };

/**
 * Which files of a post the retention rules let go at `now` (plan section 2.3): `files` its clips and narration, `renders`
 * its MP4s. A draft goes 60 days after its last activity, the post or its newest file (owner, 7 Dec); a REJECTED post 14
 * days after the later of the decision and its newest file, because it is still edited and rendered again (owner, 8 Dec); a
 * REVISI post 14 days after the decision; an APPROVED post never published 90 days after it. A published post keeps its
 * clips and narration until the WIB day 30 days after tayang_on and its MP4s until the day 90 days after. PENDING keeps all.
 */
export function due(p: PostAge, now: Date): { files: boolean; renders: boolean } {
  const past = (at: Date, days: number) => now.getTime() - at.getTime() >= days * DAY_MS;
  const later = (a: Date, b: Date | null) => (b && b.getTime() > a.getTime() ? b : a);
  const decided = p.decidedAt ?? p.createdAt;
  const all = (yes: boolean) => ({ files: yes, renders: yes });
  switch (p.status) {
    case 'DRAFT':
      return all(past(later(p.createdAt, p.lastFile), 60));
    case 'REJECTED':
      return all(past(later(decided, p.lastFile), 14));
    case 'REVISI':
      return all(past(decided, 14));
    case 'APPROVED':
      return all(past(decided, 90));
    case 'TAYANG': {
      if (!p.tayangOn) return all(false);
      const today = wibDate(now);
      return { files: today >= addDays(p.tayangOn, 30), renders: today >= addDays(p.tayangOn, 90) };
    }
    default:
      return all(false);
  }
}

export type PurgeCounts = {
  /** Rows purged now. */
  clips: number;
  audio: number;
  renders: number;
  /** Unfinished uploads ended (row and file). */
  uploads: number;
  /** Files the sweep removed that no live row explains, folders of removed posts, and the worker's leftover _work folders. */
  files: number;
  folders: number;
  work: number;
  usedBytes: number;
  quotaAlarm: boolean;
};
/** `alarm` answers whether the alarm got through (sendAlarm's answer). */
type Deps = { now?: Date; env?: Env; alarm?: (text: string) => Promise<boolean> };
type Gone = { id: string; contentId: string; ext: string };

const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? (e as { name?: unknown } | null)?.name ?? 'error');

/**
 * The day the quota alarm last got through; one that did not (no webhook, webhook down) is tried again at the next run.
 * ponytail: per process (one web instance); a restart may ring once more that day.
 */
let alarmedOn: string | null = null;

/**
 * The purge, end to end. Database errors throw (the caller answers 503, so n8n retries and alarms). A file or folder that
 * cannot be removed is logged and the run goes on; it then throws once everything else was done, so on-call hears of it.
 */
export async function purgeVideo(db: PrismaClient, deps: Deps = {}): Promise<PurgeCounts> {
  const now = deps.now ?? new Date();
  const env = deps.env ?? process.env;
  const failures: string[] = [];
  const drop = async (abs: string): Promise<void> => {
    try {
      await removeFile(abs);
    } catch (e) {
      failures.push(`${abs} (${codeOf(e)})`);
    }
  };

  // An upload never finished: its row and its file a day after it started. A row whose chunk is being written right now
  // holds its lock and waits for the next run (SKIP LOCKED); only an unfinished, unpurged clip may be deleted
  // (video_clips_frozen).
  const uploads = await db.$queryRaw<Gone[]>`
    DELETE FROM video_clips WHERE id IN (
      SELECT id FROM video_clips
      WHERE status = 'UPLOADING' AND purged_at IS NULL AND created_at <= ${new Date(now.getTime() - DAY_MS)}
      FOR UPDATE SKIP LOCKED)
    RETURNING id::text AS id, content_id::text AS "contentId", ext`;

  const marked = await db.$transaction(async (tx) => {
    // The posts with files still kept, locked FOR SHARE so none of them is submitted, decided or published halfway through.
    // One being changed right now (its row locked for update) is left to the next run instead of waited for.
    const posts = await tx.$queryRaw<(PostAge & { id: string })[]>`
      SELECT c.id::text AS id, c.status::text AS status, c.created_at AS "createdAt", c.decided_at AS "decidedAt", c.tayang_on AS "tayangOn",
             GREATEST((SELECT MAX(k.created_at) FROM video_clips k WHERE k.content_id = c.id),
                      (SELECT MAX(a.created_at) FROM video_audio a WHERE a.content_id = c.id),
                      (SELECT MAX(r.created_at) FROM video_renders r WHERE r.content_id = c.id)) AS "lastFile"
      FROM content_items c
      WHERE EXISTS (SELECT 1 FROM video_clips k WHERE k.content_id = c.id AND k.status = 'READY' AND k.purged_at IS NULL)
         OR EXISTS (SELECT 1 FROM video_audio a WHERE a.content_id = c.id AND a.purged_at IS NULL)
         OR EXISTS (SELECT 1 FROM video_renders r WHERE r.content_id = c.id AND r.status IN ('DONE', 'FAILED') AND r.purged_at IS NULL)
      FOR SHARE OF c SKIP LOCKED`;
    const files = posts.filter((p) => due(p, now).files).map((p) => p.id);
    const old = posts.filter((p) => due(p, now).renders).map((p) => p.id);
    const clips = files.length === 0 ? [] : await tx.$queryRaw<Gone[]>`
      UPDATE video_clips SET purged_at = ${now} WHERE content_id = ANY(${files}::uuid[]) AND status = 'READY' AND purged_at IS NULL
      RETURNING id::text AS id, content_id::text AS "contentId", ext`;
    const audio = files.length === 0 ? [] : await tx.$queryRaw<Gone[]>`
      UPDATE video_audio SET purged_at = ${now} WHERE content_id = ANY(${files}::uuid[]) AND purged_at IS NULL
      RETURNING id::text AS id, content_id::text AS "contentId", 'mp3' AS ext`;
    const kept = old.length === 0 ? [] : await tx.$queryRaw<Gone[]>`
      UPDATE video_renders SET purged_at = ${now} WHERE content_id = ANY(${old}::uuid[]) AND status IN ('DONE', 'FAILED') AND purged_at IS NULL
      RETURNING id::text AS id, content_id::text AS "contentId", 'mp4' AS ext`;
    // A render that is not the newest finished one of its aspect (the one rendersCurrent shows and "Ajukan" passed) goes two
    // days after it was made; a FAILED one at once, its MP4 never shown.
    const rest = await tx.$queryRaw<Gone[]>`
      UPDATE video_renders r SET purged_at = ${now}
      WHERE r.purged_at IS NULL AND (r.status = 'FAILED' OR (r.status = 'DONE' AND r.created_at <= ${new Date(now.getTime() - 2 * DAY_MS)}
        AND EXISTS (SELECT 1 FROM video_renders n WHERE n.content_id = r.content_id AND n.aspect = r.aspect AND n.status = 'DONE'
                    AND n.purged_at IS NULL AND (n.created_at, n.id) > (r.created_at, r.id))))
      RETURNING r.id::text AS id, r.content_id::text AS "contentId", 'mp4' AS ext`;
    return { clips, audio, renders: [...kept, ...rest] };
  }, { timeout: 30_000 });

  // The files go once their rows say so (committed): a failure leaves a file of a purged row, which the sweep takes next.
  const file = (kind: FileKind, g: Gone) => absPath(relPath(g.contentId, kind, g.id, g.ext === 'mov' ? 'mov' : g.ext === 'mp3' ? 'mp3' : 'mp4'), env);
  for (const g of uploads) await drop(file('clips', g));
  for (const g of marked.clips) await drop(file('clips', g));
  for (const g of marked.audio) await drop(file('audio', g));
  for (const g of marked.renders) await drop(file('renders', g));

  const swept = await sweep(db, videoDir(env), now, failures);

  const used = await usedBytes(db);
  const day = wibDate(now);
  let quotaAlarm = false;
  if (used >= QUOTA_BYTES * QUOTA_ALARM_SHARE && alarmedOn !== day) {
    quotaAlarm = await (deps.alarm ?? sendAlarm)(`video: the video files hold ${(used / 1024 ** 3).toFixed(1)} GB of the 20 GB quota (${Math.floor((used / QUOTA_BYTES) * 100)}%); uploads and renders are refused once it is full`);
    if (quotaAlarm) alarmedOn = day;
  }
  if (failures.length > 0) {
    for (const f of failures) console.error(`video purge: could not read or remove ${f}`);
    throw new Error(`${failures.length} files or folders could not be read or removed`);
  }
  return { clips: marked.clips.length, audio: marked.audio.length, renders: marked.renders.length, uploads: uploads.length, ...swept, usedBytes: used, quotaAlarm };
}

/** For tests: forget the day the quota alarm last rang. */
export const resetQuotaAlarm = (): void => {
  alarmedOn = null;
};

/**
 * What is on the volume that no live row explains. Only names the app writes are touched (UUID post folders, clips/audio/
 * renders, `_work/<renderId>`); anything else is left alone. Links are removed as links, never followed. A folder or file
 * it cannot read is a failure like one it cannot remove: noted, skipped, and the rest goes on.
 */
async function sweep(db: PrismaClient, root: string, now: Date, failures: string[]): Promise<{ files: number; folders: number; work: number }> {
  const out = { files: 0, folders: 0, work: 0 };
  const dayAgo = now.getTime() - DAY_MS;
  /** Entries of a folder; none when it is gone (or is not a folder). */
  const entries = async (dir: string): Promise<Dirent[]> => {
    try {
      return await readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (!['ENOENT', 'ENOTDIR'].includes(codeOf(e))) failures.push(`${dir} (${codeOf(e)})`);
      return [];
    }
  };
  /** Last changed a day ago or more; false for a file already gone. */
  const stale = async (abs: string) => {
    try {
      return (await lstat(abs)).mtimeMs <= dayAgo;
    } catch (e) {
      if (codeOf(e) !== 'ENOENT') failures.push(`${abs} (${codeOf(e)})`);
      return false;
    }
  };
  const remove = async (abs: string, count: 'files' | 'folders' | 'work') => {
    try {
      await rm(abs, { recursive: true, force: true });
      out[count] += 1;
    } catch (e) {
      failures.push(`${abs} (${codeOf(e)})`);
    }
  };

  const top = await entries(root);
  // The worker deletes its scratch at the end of every job; one left a day (a killed worker) goes. The folder's own mtime
  // is enough: the worker writes its shots and segments straight into it, and a job is killed after 12 minutes.
  if (top.some((e) => e.name === '_work' && e.isDirectory())) {
    for (const w of await entries(path.join(root, '_work'))) {
      const abs = path.join(root, '_work', w.name);
      if (w.isDirectory() && (await stale(abs))) await remove(abs, 'work');
    }
  }

  const posts = top.filter((e) => e.isDirectory() && UUID.test(e.name)).map((e) => e.name);
  if (posts.length === 0) return out;
  const live = new Set((await db.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM content_items WHERE id = ANY(${posts}::uuid[])`).map((r) => r.id));
  // A removed post's rows went with it (cascade), so its folder is the only trace left.
  for (const p of posts.filter((id) => !live.has(id))) await remove(path.join(root, p), 'folders');

  const alive = posts.filter((id) => live.has(id));
  if (alive.length === 0) return out;
  const rows = new Map<string, { purged: boolean; failed: boolean }>();
  for (const r of await db.$queryRaw<{ rel: string; purged: boolean; failed: boolean }[]>`
    SELECT content_id::text || '/clips/' || id::text || '.' || ext AS rel, purged_at IS NOT NULL AS purged, false AS failed
      FROM video_clips WHERE content_id = ANY(${alive}::uuid[])
    UNION ALL
    SELECT content_id::text || '/audio/' || id::text || '.mp3', purged_at IS NOT NULL, false FROM video_audio WHERE content_id = ANY(${alive}::uuid[])
    UNION ALL
    SELECT content_id::text || '/renders/' || id::text || '.mp4', purged_at IS NOT NULL, status = 'FAILED'
      FROM video_renders WHERE content_id = ANY(${alive}::uuid[])`)
    rows.set(r.rel, { purged: r.purged, failed: r.failed });

  for (const p of alive) {
    // Only real folders of the three kinds: a link named `clips` is not followed.
    const kinds = (await entries(path.join(root, p))).filter((k) => k.isDirectory() && (KINDS as readonly string[]).includes(k.name));
    for (const { name: kind } of kinds) {
      const dir = path.join(root, p, kind);
      for (const f of await entries(dir)) {
        const m = FILE.exec(f.name);
        if (!m || f.isDirectory()) continue;
        const abs = path.join(dir, f.name);
        const row = rows.get(`${p}/${kind}/${m[1]}.${m[2]}`);
        // A purged row's file and a FAILED render's MP4 (written late by a job the web gave up on) go at once. A file without
        // a row, or a .tmp, goes once it was left a day: a narration is written before its row, an upload's .tmp grows for a day.
        if (row?.purged || row?.failed || ((!row || m[3] !== undefined) && (await stale(abs)))) await remove(abs, 'files');
      }
    }
  }
  return out;
}
