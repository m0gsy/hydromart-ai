import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, lutimes, mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { addDays, wibDate } from '@/lib/read/format';
import { QUOTA_BYTES } from '@/lib/video/files';
import { purgeVideo, resetQuotaAlarm } from '@/lib/video/purge';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-18f on real Postgres, as the app's role, with the files in a temporary VIDEO_DATA_DIR and a fixed clock: every
// retention rule of plan section 2.3 (REJECTED by its last activity, owner 8 Dec) marks exactly its rows and removes their
// files; the newest finished render of each aspect stays while older ones go two days after they were made; a FAILED
// render's MP4 goes at once, also when it is written late; an upload never finished goes with its .tmp a day after it
// started; the sweep removes the folders of removed posts, _work folders and .tmp files left a day, files without a row,
// files of rows purged before; names the app does not write are left alone. A second run does nothing; a file already gone
// is fine; a post or an upload locked right now waits for the next run; the quota alarm rings once a day past 80%; a file
// that cannot be removed fails the run after the rest was done. CI is the proof.
const WRITER = randomUUID();
const BOSS = randomUUID();
const DAY = 86_400_000;

describeDb('AI-18f: the video purge on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  let dir = '';
  let NOW = new Date();
  const at = (days: number, ms = 0) => new Date(NOW.getTime() - days * DAY + ms);
  const alarm = vi.fn<(text: string) => Promise<boolean>>(async () => true);
  const run = (now = NOW) => purgeVideo(app, { now, env: { VIDEO_DATA_DIR: dir }, alarm });

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ai18f-db-'));
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => {
    await db?.drop();
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    NOW = new Date();
    alarm.mockClear();
    resetQuotaAlarm();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await replica(async (tx) => {
      for (const table of ['video_renders', 'video_clips', 'video_audio', 'video_assets', 'content_items']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  /** Rows written as they would be after their lives, past the triggers that keep the app from back-dating them. */
  const replica = (work: (tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]) => Promise<unknown>) =>
    db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await work(tx);
    });

  type Post = { status: 'DRAFT' | 'PENDING' | 'REJECTED' | 'REVISI' | 'APPROVED' | 'TAYANG'; created: Date; decided?: Date; tayangOn?: string };
  const post = async (p: Post) => {
    const id = randomUUID();
    const decided = p.status === 'DRAFT' || p.status === 'PENDING' ? {} : { decidedBy: BOSS, decidedAt: p.decided ?? p.created };
    await replica((tx) =>
      tx.contentItem.create({
        data: {
          id, scheduledOn: wibDate(p.created), channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Video depot', body: 'Air diisi di depan Anda.', author: 'PERSON',
          createdBy: WRITER, lastEditedBy: WRITER, status: p.status, createdAt: p.created, ...decided,
          ...(p.status === 'PENDING' ? { submittedAt: p.created, submittedBy: WRITER } : {}),
          ...(p.status === 'REJECTED' ? { rejectNote: 'Ganti klip pembuka.' } : {}),
          ...(p.status === 'REVISI' ? { revisionNote: 'Perbaiki naskah.' } : {}),
          ...(p.status === 'TAYANG' ? { tayangOn: p.tayangOn, tayangUrl: 'https://www.tiktok.com/@hydromart/video/1' } : {}),
        } as never,
      }),
    );
    return id;
  };

  /** A file under the volume; `old` sets its last change a day and an hour back (the sweep's "left a day"). */
  const put = async (rel: string, old = false) => {
    const abs = path.join(dir, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, Buffer.alloc(16, 1));
    if (old) await utimes(abs, at(1, -3_600_000), at(1, -3_600_000));
    return rel;
  };
  type Row = { created: Date; purged?: Date; file?: boolean };
  const clip = async (contentId: string, r: Row & { status?: 'READY' | 'UPLOADING'; ext?: 'mp4' | 'mov' }) => {
    const id = randomUUID();
    const status = r.status ?? 'READY';
    const ext = r.ext ?? 'mp4';
    await replica((tx) =>
      tx.videoClip.create({
        data: { id, contentId, ext, status, declaredBytes: 1000n, bytes: status === 'READY' ? 1000n : 10n, originalName: 'VID_0001.mp4', attestedBy: WRITER, attestedAt: r.created, createdAt: r.created, purgedAt: r.purged ?? null },
      }),
    );
    if (r.file !== false) await put(`${contentId}/clips/${id}.${ext}${status === 'UPLOADING' ? '.tmp' : ''}`);
    return id;
  };
  const audio = async (contentId: string, r: Row) => {
    const id = randomUUID();
    await replica((tx) =>
      tx.videoAudio.create({
        data: { id, contentId, textHash: createHash('sha256').update(id).digest('hex'), model: 'eleven_multilingual_v2', voiceId: 'zmqLb9Ysr8fUvDD7hXK8', chars: 40, bytes: 2000n, durationMs: 3000, createdAt: r.created, purgedAt: r.purged ?? null },
      }),
    );
    if (r.file !== false) await put(`${contentId}/audio/${id}.mp3`);
    return id;
  };
  const render = async (contentId: string, r: Row & { status: 'QUEUED' | 'DONE' | 'FAILED'; aspect?: 'VERTICAL' | 'WIDE' | 'SQUARE' }) => {
    const id = randomUUID();
    const done = r.status === 'DONE' ? { finishedAt: r.created, bytes: 5000n, durationMs: 30_000 } : {};
    await replica((tx) =>
      tx.videoRender.create({
        data: { id, contentId, aspect: r.aspect ?? 'VERTICAL', frames: [], framesMd5: createHash('md5').update(id).digest('hex'), status: r.status, errorCode: r.status === 'FAILED' ? 'RENDER_FAILED' : null, requestedBy: WRITER, createdAt: r.created, purgedAt: r.purged ?? null, ...done },
      }),
    );
    if (r.file !== false && r.status !== 'QUEUED') await put(`${contentId}/renders/${id}.mp4`);
    return id;
  };

  /** Every file under the volume, as paths relative to it with forward slashes. */
  const files = async (): Promise<string[]> => {
    const out: string[] = [];
    const walk = async (rel: string) => {
      for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
        const next = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(next);
        else out.push(next);
      }
    };
    await walk('');
    return out.sort();
  };
  const purgedIds = async () => {
    const rows = await db.superuser.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id::text AS id FROM video_clips WHERE purged_at IS NOT NULL UNION ALL SELECT id::text FROM video_audio WHERE purged_at IS NOT NULL UNION ALL SELECT id::text FROM video_renders WHERE purged_at IS NOT NULL`,
    );
    return rows.map((r) => r.id).sort();
  };
  const sorted = (ids: string[]) => [...ids].sort();

  it('lets go exactly what the rules say, sweeps what no row explains, and touches nothing else', async () => {
    const today = wibDate(NOW);
    const draftOld = await post({ status: 'DRAFT', created: at(70) });
    const draftActive = await post({ status: 'DRAFT', created: at(70) });
    const rejectedReworked = await post({ status: 'REJECTED', created: at(40), decided: at(20) });
    const rejectedOld = await post({ status: 'REJECTED', created: at(40), decided: at(15) });
    const revisi = await post({ status: 'REVISI', created: at(40), decided: at(14, -3_600_000) });
    const approvedOld = await post({ status: 'APPROVED', created: at(120), decided: at(91) });
    const approvedNew = await post({ status: 'APPROVED', created: at(120), decided: at(89) });
    const tayang40 = await post({ status: 'TAYANG', created: at(120), decided: at(100), tayangOn: addDays(today, -40) });
    const tayang95 = await post({ status: 'TAYANG', created: at(200), decided: at(100), tayangOn: addDays(today, -95) });
    const pending = await post({ status: 'PENDING', created: at(900) });
    const live = await post({ status: 'DRAFT', created: at(1) });

    // Due by the post's rule (c5 has lost its file already: fine).
    const c1 = await clip(draftOld, { created: at(65) });
    const a1 = await audio(draftOld, { created: at(61) });
    const r1 = await render(draftOld, { status: 'DONE', created: at(61) });
    const c4 = await clip(rejectedOld, { created: at(20) });
    const c5 = await clip(revisi, { created: at(1), file: false });
    const c6 = await clip(approvedOld, { created: at(95), ext: 'mov' });
    const r2 = await render(approvedOld, { status: 'DONE', created: at(95) });
    const c7 = await clip(tayang40, { created: at(110) });
    const a7 = await audio(tayang40, { created: at(110) });
    const c8 = await clip(tayang95, { created: at(150) });
    const r8 = await render(tayang95, { status: 'DONE', created: at(150) });
    // Kept by the post's rule.
    const c2 = await clip(draftActive, { created: at(70) });
    const a2 = await audio(draftActive, { created: at(59) });
    const c3 = await clip(rejectedReworked, { created: at(5) });
    const r3 = await render(approvedNew, { status: 'DONE', created: at(95) });
    const r7 = await render(tayang40, { status: 'DONE', created: at(110) });
    const c9 = await clip(pending, { created: at(900) });
    const r9 = await render(pending, { status: 'DONE', created: at(900) });
    // The live draft: superseded renders, a FAILED one, uploads, a narration purged before whose file stayed.
    const rOld = await render(live, { status: 'DONE', created: at(3) });
    const rMid = await render(live, { status: 'DONE', created: at(2) });
    const rUnder = await render(live, { status: 'DONE', created: at(2, 1) });
    const rYoung = await render(live, { status: 'DONE', created: at(1, -3_600_000) });
    const rNewest = await render(live, { status: 'DONE', created: at(0, -3_600_000) });
    const rWide = await render(live, { status: 'DONE', created: at(10), aspect: 'WIDE' });
    const rFailed = await render(live, { status: 'FAILED', created: at(0, -1_800_000) });
    const rQueued = await render(live, { status: 'QUEUED', created: at(5), aspect: 'SQUARE' });
    const upOld = await clip(live, { status: 'UPLOADING', created: at(1) });
    const upYoung = await clip(live, { status: 'UPLOADING', created: at(0, -3_600_000) });
    const cLive = await clip(live, { created: at(0, -7_200_000) });
    const aGhost = await audio(live, { created: at(5), purged: at(2) });
    // What the sweep looks at.
    const strayOld = await put(`${live}/audio/${randomUUID()}.mp3`, true);
    const strayYoung = await put(`${live}/audio/${randomUUID()}.mp3`);
    const tmpOld = await put(`${live}/clips/${cLive}.mp4.tmp`, true);
    const orphan = randomUUID();
    await put(`${orphan}/clips/${randomUUID()}.mp4`);
    const workOld = randomUUID();
    const workYoung = randomUUID();
    await put(`_work/${workOld}/shot-1.png`);
    await utimes(path.join(dir, '_work', workOld), at(1, -60_000), at(1, -60_000));
    await put(`_work/${workYoung}/shot-1.png`);
    const unknown = [await put('lost+found/x'), await put('readme.txt'), await put(`${live}/notes.txt`), await put(`${live}/clips/not-a-uuid.mp4`, true), await put(`${live}/stills/${randomUUID()}.mp4`, true)];

    const before = await files();
    const counts = await run();
    expect(counts).toEqual({ clips: 6, audio: 2, renders: 6, uploads: 1, files: 3, folders: 1, work: 1, usedBytes: expect.any(Number), quotaAlarm: false });
    expect(await purgedIds()).toEqual(sorted([c1, c4, c5, c6, c7, c8, a1, a7, r1, r2, r8, rOld, rMid, rFailed, aGhost]));
    expect(await db.superuser.videoClip.findUnique({ where: { id: upOld } })).toBeNull();
    expect(await db.superuser.videoClip.findUnique({ where: { id: upYoung } })).not.toBeNull();
    const removed = [
      `${draftOld}/clips/${c1}.mp4`, `${draftOld}/audio/${a1}.mp3`, `${draftOld}/renders/${r1}.mp4`, `${rejectedOld}/clips/${c4}.mp4`,
      `${approvedOld}/clips/${c6}.mov`, `${approvedOld}/renders/${r2}.mp4`, `${tayang40}/clips/${c7}.mp4`, `${tayang40}/audio/${a7}.mp3`,
      `${tayang95}/clips/${c8}.mp4`, `${tayang95}/renders/${r8}.mp4`, `${live}/renders/${rOld}.mp4`, `${live}/renders/${rMid}.mp4`,
      `${live}/renders/${rFailed}.mp4`, `${live}/clips/${upOld}.mp4.tmp`, `${live}/audio/${aGhost}.mp3`, strayOld, tmpOld,
      ...before.filter((f) => f.startsWith(`${orphan}/`) || f.startsWith(`_work/${workOld}/`)),
    ];
    expect(await files()).toEqual(before.filter((f) => !removed.includes(f)).sort());
    // What stays, named: the rows' files, the young stray, the young work folder, and every name the app does not write.
    const kept = await files();
    for (const f of [`${draftActive}/clips/${c2}.mp4`, `${draftActive}/audio/${a2}.mp3`, `${rejectedReworked}/clips/${c3}.mp4`, `${approvedNew}/renders/${r3}.mp4`, `${tayang40}/renders/${r7}.mp4`,
      `${pending}/clips/${c9}.mp4`, `${pending}/renders/${r9}.mp4`, `${live}/renders/${rUnder}.mp4`, `${live}/renders/${rYoung}.mp4`, `${live}/renders/${rNewest}.mp4`, `${live}/renders/${rWide}.mp4`,
      `${live}/clips/${upYoung}.mp4.tmp`, `${live}/clips/${cLive}.mp4`, strayYoung, `_work/${workYoung}/shot-1.png`, ...unknown])
      expect(kept).toContain(f);
    expect(await db.superuser.videoRender.findUniqueOrThrow({ where: { id: rQueued } })).toMatchObject({ status: 'QUEUED', purgedAt: null });

    // A second run finds nothing to do.
    expect(await run()).toEqual({ clips: 0, audio: 0, renders: 0, uploads: 0, files: 0, folders: 0, work: 0, usedBytes: counts.usedBytes, quotaAlarm: false });
    expect(await files()).toEqual(kept);

    // A job the web gave up on writes its MP4 late, after the render was failed and purged: the next run takes it.
    await put(`${live}/renders/${rFailed}.mp4`);
    expect(await run()).toMatchObject({ renders: 0, files: 1 });
    expect(await files()).toEqual(kept);
  });

  it('the quota counts only rows not purged, and an upload counts what it declared', async () => {
    const p = await post({ status: 'PENDING', created: at(1) });
    await render(p, { status: 'DONE', created: at(1) });
    await clip(p, { status: 'UPLOADING', created: at(0, -60_000) });
    await audio(p, { created: at(1), purged: at(0, -60_000) });
    expect((await run()).usedBytes).toBe(5000 + 1000);
  });

  /** A finished render on a waiting post that holds `bytes` of the quota. */
  const usage = async (bytes: number) => {
    const p = await post({ status: 'PENDING', created: at(1) });
    const big = await render(p, { status: 'DONE', created: at(1) });
    await replica((tx) => tx.videoRender.update({ where: { id: big }, data: { bytes: BigInt(bytes) } }));
    return big;
  };

  it('rings the quota alarm past 80% once a WIB day, again the next day, and again at the next run when it did not get through', async () => {
    const big = await usage(Math.ceil(QUOTA_BYTES * 0.8));
    // No webhook, or the webhook down: not counted as rung, so the next run that day tries again.
    alarm.mockResolvedValueOnce(false);
    expect((await run()).quotaAlarm).toBe(false);
    expect(alarm).toHaveBeenCalledTimes(1);
    expect((await run()).quotaAlarm).toBe(true);
    expect(alarm).toHaveBeenCalledTimes(2);
    expect(alarm.mock.calls[1]![0]).toMatch(/^video: the video files hold 16\.0 GB of the 20 GB quota \(80%\)/);
    expect((await run()).quotaAlarm).toBe(false);
    expect(alarm).toHaveBeenCalledTimes(2);
    expect((await run(new Date(NOW.getTime() + DAY))).quotaAlarm).toBe(true);
    expect(alarm).toHaveBeenCalledTimes(3);
    // Under 80%: no alarm, whatever the day.
    await replica((tx) => tx.videoRender.update({ where: { id: big }, data: { bytes: BigInt(Math.floor(QUOTA_BYTES * 0.8) - 1) } }));
    resetQuotaAlarm();
    expect((await run(new Date(NOW.getTime() + 2 * DAY))).quotaAlarm).toBe(false);
    expect(alarm).toHaveBeenCalledTimes(3);
  });

  // Linux only, as on the box (CI runs as a user root is not: root reads a folder whatever its mode).
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder it cannot read fails the run after doing all the rest, the quota alarm too', async () => {
    const old = await post({ status: 'DRAFT', created: at(70) });
    const c = await clip(old, { created: at(65) });
    const live = await post({ status: 'DRAFT', created: at(1) });
    const stray = await put(`${live}/audio/${randomUUID()}.mp3`, true);
    await usage(Math.ceil(QUOTA_BYTES * 0.8));
    const locked = path.join(dir, live, 'audio');
    await chmod(locked, 0o000);
    try {
      await expect(run()).rejects.toThrow('1 files or folders could not be read or removed');
    } finally {
      await chmod(locked, 0o755);
    }
    expect(await purgedIds()).toEqual([c]);
    expect(alarm).toHaveBeenCalledTimes(1);
    expect(await files()).toContain(stray);
    expect(await files()).not.toContain(`${old}/clips/${c}.mp4`);
    // Readable again: the next run takes the stray.
    expect(await run()).toMatchObject({ files: 1 });
  });

  // Linux only, as on the box (a link on Windows needs a right the test user may not have).
  it.skipIf(process.platform === 'win32')('follows no link: a linked post, kind or _work folder is left alone, and a linked file goes as a link', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'ai18f-outside-'));
    try {
      // A file outside the volume with a name the app writes, old enough to go if the sweep ever reached it.
      const victim = path.join(outside, `${randomUUID()}.mp4`);
      await writeFile(victim, 'x');
      await utimes(victim, at(5), at(5));
      const p = await post({ status: 'DRAFT', created: at(1) });
      await mkdir(path.join(dir, p, 'audio'), { recursive: true });
      await symlink(outside, path.join(dir, p, 'clips'));
      await symlink(outside, path.join(dir, randomUUID()));
      await mkdir(path.join(dir, '_work'), { recursive: true });
      const workLink = path.join(dir, '_work', randomUUID());
      await symlink(outside, workLink);
      await lutimes(workLink, at(5), at(5));
      const fileLink = path.join(dir, p, 'audio', `${randomUUID()}.mp3`);
      await symlink(victim, fileLink);
      await lutimes(fileLink, at(5), at(5));

      expect(await run()).toMatchObject({ files: 1, folders: 0, work: 0 });
      expect(await readdir(outside)).toEqual([path.basename(victim)]);
      await expect(lstat(fileLink)).rejects.toMatchObject({ code: 'ENOENT' });
      expect((await lstat(workLink)).isSymbolicLink()).toBe(true);
      expect((await lstat(path.join(dir, p, 'clips'))).isSymbolicLink()).toBe(true);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('leaves a post being changed and an upload being written to the next run', async () => {
    const old = await post({ status: 'DRAFT', created: at(70) });
    const c = await clip(old, { created: at(65) });
    const other = await post({ status: 'DRAFT', created: at(1) });
    const up = await clip(other, { status: 'UPLOADING', created: at(2) });
    await db.superuser.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe('SELECT id FROM content_items WHERE id = $1::uuid FOR UPDATE', old);
        await tx.$queryRawUnsafe('SELECT id FROM video_clips WHERE id = $1::uuid FOR UPDATE', up);
        expect(await run()).toMatchObject({ clips: 0, uploads: 0, files: 0 });
      },
      { timeout: 30_000 },
    );
    expect(await files()).toEqual(sorted([`${old}/clips/${c}.mp4`, `${other}/clips/${up}.mp4.tmp`]));
    expect(await run()).toMatchObject({ clips: 1, uploads: 1 });
    expect(await files()).toEqual([]);
  });

  it('fails the run when a file cannot be removed, after doing all the rest', async () => {
    const old = await post({ status: 'DRAFT', created: at(70) });
    const stuck = await clip(old, { created: at(65), file: false });
    await mkdir(path.join(dir, old, 'clips', `${stuck}.mp4`, 'inside'), { recursive: true });
    const a = await audio(old, { created: at(65) });
    const gone = randomUUID();
    await put(`${gone}/audio/${randomUUID()}.mp3`);
    await expect(run()).rejects.toThrow('1 files or folders could not be read or removed');
    expect(await purgedIds()).toEqual(sorted([stuck, a]));
    expect(await files()).toEqual([]);
    // The row stays purged and is not taken again; a folder where a file belongs is no name the app writes, so the sweep
    // leaves it (on-call heard of it once).
    expect(await run()).toMatchObject({ clips: 0, audio: 0, files: 0 });
  });

  it('does nothing on a volume that is not there', async () => {
    await rm(dir, { recursive: true, force: true });
    expect(await run()).toEqual({ clips: 0, audio: 0, renders: 0, uploads: 0, files: 0, folders: 0, work: 0, usedBytes: 0, quotaAlarm: false });
  });
});
