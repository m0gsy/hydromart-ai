// AI-18: "Buat naskah video dari klaim": a fixed-template video script from up to 3 approved claims, saved as a draft
// the person then reads, edits and submits (the usual rules and second-person approval apply). No scheduled planning of
// videos: a human decides a video is worth making. ponytail: template only, an LLM wording of the same rules later.
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { isDay, mayWriteClaim } from '@/lib/claims/rules';
import { validOn } from '@/lib/content/rules';
import { CHANNELS, TOPICS, type ContentResult } from '@/lib/content/service';

import { retryOnCodeClash, videoEnabled } from './config';
import { videoTemplateDraft } from './copy';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VideoDraftInput = { scheduledOn: string; channel: string; topic: string; durationSec: number; claimIds: string[]; formOpen: boolean };

export async function createVideoDraft(db: PrismaClient, who: Who, access: TeamAccess, i: VideoDraftInput): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return { ok: false, error: 'NOT_ALLOWED' };
  const ids = [...new Set(i.claimIds)];
  if (!videoEnabled() || !isDay(i.scheduledOn) || !CHANNELS.includes(i.channel as never) || !TOPICS.includes(i.topic as never)) return { ok: false, error: 'BAD_FIELDS' };
  if (!Number.isInteger(i.durationSec) || i.durationSec < 5 || i.durationSec > 600 || ids.length < 1 || ids.length > 3 || ids.some((c) => !UUID.test(c))) return { ok: false, error: 'BAD_FIELDS' };
  const claims = await db.claim.findMany({ where: { id: { in: ids } }, orderBy: { createdAt: 'asc' } });
  if (claims.length !== ids.length || !claims.every((c) => validOn(c, i.scheduledOn))) return { ok: false, error: 'CLAIM_NOT_VALID' };
  const d = videoTemplateDraft(claims, i.durationSec, i.formOpen);
  const row = await retryOnCodeClash(() => db.contentItem.create({
    data: {
      scheduledOn: i.scheduledOn,
      channel: i.channel as never,
      format: 'VIDEO',
      topic: i.topic as never,
      title: d.title,
      body: d.body,
      visualBrief: d.visualBrief,
      author: 'AGENT_TEMPLATE',
      // The person who pressed the button counts as an editor, so cannot also approve it (content_items_second_person).
      lastEditedBy: who.sub,
      claims: { create: claims.map((c) => ({ claimId: c.id })) },
      videoAsset: { create: { durationSec: d.durationSec, aspect: 'VERTICAL', shotList: d.shotList, onScreenText: d.onScreenText, ...(d.frames ? { frames: d.frames } : {}) } },
    },
  }));
  return { ok: true, done: 'CREATED', id: row.id };
}
