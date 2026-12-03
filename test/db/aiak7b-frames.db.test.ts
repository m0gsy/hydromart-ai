import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-AK7b on real Postgres, as the app's role: video_assets.frames is an optional array of 1 to 60 that the video-details lock
// holds with the script once the post is submitted. Old rows stay NULL. CI is the proof (no Docker locally).
const WRITER = randomUUID();
const EDITOR = randomUUID();
const FRAMES = [{ n: 1, name: 'Pembuka', startSec: 0, endSec: 5, subtitle: 'Halo.', motion: [], aspect: 'VERTICAL' }];

describeDb('AI-AK7b: video frames on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['video_assets', 'content_claims', 'content_items']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  /** A VIDEO draft with its details (no cited claim: the claims hold is not under test here). */
  const video = async (frames?: unknown) => {
    const id = randomUUID();
    await app.contentItem.create({
      data: {
        id, scheduledOn: '2026-12-10', channel: 'TIKTOK', format: 'VIDEO', topic: 'KABAR_HYDROMART', title: 'Video', body: 'Halo.', author: 'AGENT_TEMPLATE', createdBy: WRITER, lastEditedBy: WRITER,
        videoAsset: { create: { durationSec: 10, aspect: 'VERTICAL', shotList: 'Adegan 1: grafik.', onScreenText: '', ...(frames === undefined ? {} : { frames }) } },
      } as never,
    });
    return id;
  };
  const submit = (id: string) => app.contentItem.update({ where: { id }, data: { status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR } as never });

  it('keeps old rows NULL and stores the frames as written', async () => {
    const old = await video();
    expect((await app.videoAsset.findUniqueOrThrow({ where: { contentId: old } })).frames).toBeNull();
    const id = await video(FRAMES);
    expect((await app.videoAsset.findUniqueOrThrow({ where: { contentId: id } })).frames).toEqual(FRAMES);
  });

  it('holds the shape: an array of 1 to 60 frames', async () => {
    await expect(video({ n: 1 })).rejects.toThrow();
    await expect(video([])).rejects.toThrow();
    await expect(video(Array.from({ length: 61 }, () => FRAMES[0]))).rejects.toThrow();
    await video(Array.from({ length: 60 }, () => FRAMES[0]));
  });

  it('edits the frames of a draft, and fixes them once the post is submitted', async () => {
    const id = await video(FRAMES);
    const next = [{ ...FRAMES[0]!, subtitle: 'Halo lagi.' }];
    await app.videoAsset.update({ where: { contentId: id }, data: { frames: next } as never });
    await submit(id);
    await expect(app.videoAsset.update({ where: { contentId: id }, data: { frames: FRAMES } as never })).rejects.toThrow(/cannot change/);
    await expect(db.app.$executeRaw`UPDATE video_assets SET frames = NULL WHERE content_id = ${id}::uuid`).rejects.toThrow(/cannot change/);
    expect((await app.videoAsset.findUniqueOrThrow({ where: { contentId: id } })).frames).toEqual(next);
  });
});
