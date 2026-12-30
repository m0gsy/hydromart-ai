// AI-30: the changes a person makes to the content calendar. A post cites approved claims only and
// every number in it comes from a cited claim: checked here on submit and again on approve (a claim
// withdrawn in between blocks the approval), and by the database trigger content_cites_approved.
// The person who submits is never the one who approves, unless the draft is the agent's (no person
// wrote it, so any manager may decide it). An agent draft that passes every check is approved by itself
// (approveByChecks: decidedAt set, decidedBy NULL), and a person who may decide can take that back
// (takeBackContent). Nothing here publishes: TAYANG only records a human act.
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { logWork } from '@/lib/agents/spend';
import { breaksHouseRules } from '@/lib/agents/text';
import { isDay, mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { gbpConfig } from '@/lib/gbp/config';
import { gbpPostOk, queuePublications } from '@/lib/gbp/publish';

import type { ContentDone, ContentError } from './labels';
import { wibDate } from '@/lib/read/format';
import { videoEnabled, videoUrlOk, retryOnCodeClash, ASPECTS, renderEnabled } from '@/lib/video/config';
import { clipIdsOf, framesFromBody, keepClips, parseFrames, withoutClips, type Frame } from '@/lib/video/frames';
import { rendersCurrent } from '@/lib/video/render';
import { stpwText, videoRuleChecks, videoRuleInput, videoRulesPass } from '@/lib/video/rules';

import { checksPass, CONTENT_RULE_CODES, contentChecks, contentVersion, revisionNoteOk, validOn, withBriefRule, withVideo, type CitedClaim } from './rules';

export type ContentResult = { ok: true; done: ContentDone; id: string } | { ok: false; error: ContentError };
const fail = (error: ContentError): ContentResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CHANNELS = ['INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'WHATSAPP_STATUS', 'WEBSITE', 'GOOGLE_BUSINESS', 'LAINNYA', 'YOUTUBE'] as const;
export const FORMATS = ['POSTINGAN', 'KARUSEL', 'ARTIKEL', 'VIDEO'] as const;
export const TOPICS = ['EDUKASI_AIR', 'LAYANAN_DEPOT', 'PROSES_KEMITRAAN', 'KABAR_HYDROMART'] as const;

/** The script details of a VIDEO post (AI-18): the shot list and on-screen text are text, no file is kept. */
export type VideoInput = { durationSec: number; aspect: string; shotList: string; onScreenText: string };

export type ContentInput = {
  scheduledOn: string;
  channel: string;
  format: string;
  topic: string;
  title: string;
  body: string;
  visualBrief: string;
  claimIds: string[];
  video?: VideoInput;
};

/** A video post or a YouTube post while the switch is blank: no step is allowed on it. */
const videoOff = (i: { format?: unknown; channel?: unknown }): boolean => (i.format === 'VIDEO' || i.channel === 'YOUTUBE') && !videoEnabled();

const has = (list: readonly string[], v: string) => list.includes(v);

function inputProblem(i: ContentInput): ContentError | null {
  if (!isDay(i.scheduledOn)) return 'BAD_DAY';
  if (!has(CHANNELS, i.channel) || !has(FORMATS, i.format) || !has(TOPICS, i.topic)) return 'BAD_FIELDS';
  if (i.title.length < 1 || i.title.length > 100 || i.body.length < 1 || i.body.length > 2000 || withBriefRule(i.visualBrief).length > 300 || breaksHouseRules(i.visualBrief)) return 'BAD_FIELDS';
  if ((i.format === 'VIDEO' || i.channel === 'YOUTUBE') && !videoEnabled()) return 'BAD_FIELDS';
  if (i.channel === 'GOOGLE_BUSINESS' && !gbpConfig().enabled) return 'BAD_FIELDS';
  if (i.format === 'VIDEO') {
    const v = i.video;
    // The same limits as video_assets_shape: no web address, no handle, no run of 7 digits.
    const plain = (t: string) => !/http|@|[0-9]{7}/i.test(t) && !breaksHouseRules(t);
    if (!v || !Number.isInteger(v.durationSec) || v.durationSec < 5 || v.durationSec > 600 || !has(ASPECTS, v.aspect)) return 'BAD_VIDEO';
    if (v.shotList.length < 1 || v.shotList.length > 1200 || v.onScreenText.length > 300 || !plain(v.shotList) || !plain(v.onScreenText)) return 'BAD_VIDEO';
  }
  if (i.claimIds.length > 20 || i.claimIds.some((c) => !UUID.test(c))) return 'BAD_FIELDS';
  return null;
}

/** The first thing wrong with a post's wording, numbers or citations, as the code of the screen. */
export function citationProblem(item: Parameters<typeof contentChecks>[0], cited: readonly CitedClaim[]): ContentError | null {
  const c = contentChecks(item, cited);
  if (checksPass(c)) return null;
  if (!c.wording) return 'BAD_WORDING';
  if (!c.claims) return cited.length === 0 ? 'NO_CLAIM' : 'CLAIM_NOT_VALID';
  if (!c.numbers) return 'STRAY_NUMBER';
  return 'TOO_LONG';
}

const loadItem = (db: Pick<PrismaClient, 'contentItem'>, id: string) => db.contentItem.findUnique({ where: { id }, include: { claims: { include: { claim: true } }, videoAsset: true } });
const citedOf = (item: NonNullable<Awaited<ReturnType<typeof loadItem>>>): CitedClaim[] =>
  item.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo }));

const videoData = (v: VideoInput) => ({ durationSec: v.durationSec, aspect: v.aspect as never, shotList: v.shotList, onScreenText: v.onScreenText });

/** Owner, 8 Dec 2026: a video written by a person gets its storyboard from its words, like a template draft; none when they do not fit. */
const firstFrames = (body: string, v: VideoInput) => {
  const frames = framesFromBody(body, v.durationSec, v.aspect as Frame['aspect']);
  return frames ? { frames: frames as never } : {};
};

/** A new post written by a person, a draft. */
export async function createContent(db: PrismaClient, who: Who, access: TeamAccess, input: ContentInput): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  const problem = inputProblem(input);
  if (problem) return fail(problem);
  const row = await retryOnCodeClash(() => db.contentItem.create({
    data: {
      scheduledOn: input.scheduledOn,
      channel: input.channel as never,
      format: input.format as never,
      topic: input.topic as never,
      title: input.title,
      body: input.body,
      visualBrief: withBriefRule(input.visualBrief),
      author: 'PERSON',
      createdBy: who.sub,
      lastEditedBy: who.sub,
      claims: { create: [...new Set(input.claimIds)].map((claimId) => ({ claimId })) },
      ...(input.format === 'VIDEO' && input.video ? { videoAsset: { create: { ...videoData(input.video), ...firstFrames(input.body, input.video) } } } : {}),
    },
  }));
  return { ok: true, done: 'CREATED', id: row.id };
}

/** A draft or a rejected post is edited in place; anything submitted keeps its words. */
export async function updateContent(db: PrismaClient, who: Who, access: TeamAccess, id: string, input: ContentInput): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  const problem = inputProblem(input);
  if (problem) return fail(problem);
  if (!UUID.test(id)) return fail('NO_ITEM');
  return retryOnCodeClash(() => db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await tx.contentItem.findUnique({ where: { id }, select: { status: true, format: true, body: true } });
    if (!item) return fail('NO_ITEM');
    if (item.status !== 'DRAFT' && item.status !== 'REJECTED') return fail('WRONG_STATE');
    await tx.contentItem.update({
      where: { id },
      data: { scheduledOn: input.scheduledOn, channel: input.channel as never, format: input.format as never, topic: input.topic as never, title: input.title, body: input.body, visualBrief: withBriefRule(input.visualBrief), lastEditedBy: who.sub },
    });
    if (input.format === 'VIDEO' && input.video) {
      const was = await tx.videoAsset.findUnique({ where: { contentId: id }, select: { durationSec: true, aspect: true, shotList: true, onScreenText: true, frames: true } });
      await tx.videoAsset.upsert({ where: { contentId: id }, create: { contentId: id, ...videoData(input.video) }, update: videoData(input.video) });
      // AI-AK7b: the frames describe the script as it was made (its words, narration and length); a person who changes any of them leaves them behind.
      // AI-18b: they are then built again from the new words (the opening keeps its on-screen part; a clip stays only on a frame
      // that came out the same); words that do not fit leave none, and readers fall back to the text. Old frames that cannot
      // be read carry no clip over; the clips themselves stay on the post, in the picker of every frame.
      // Owner, 8 Dec 2026: a post with no frames (written by a person before that, or a format changed to VIDEO) gets them on
      // any save, so "Buat video" is open to every script that fits its length.
      const v = input.video;
      const old = was?.frames ? parseFrames(was.frames, was.durationSec) : null;
      // Frames stored before 8 Dec could put the closing frame on the first piece of a long closing sentence: any save rebuilds them.
      // (Each aspect is its own timeline: a closing frame is early when a later frame shares its aspect.)
      const closesEarly = !!old?.some((f, i) => f.closing && old.slice(i + 1).some((g) => g.aspect === f.aspect));
      if (!was?.frames || closesEarly || item.body !== input.body || was.durationSec !== v.durationSec || was.aspect !== v.aspect || was.shotList !== v.shotList || was.onScreenText !== v.onScreenText) {
        const rebuilt = framesFromBody(input.body, v.durationSec, v.aspect as Frame['aspect'], old?.[0]?.screen);
        if (rebuilt || was?.frames) await tx.$executeRaw`UPDATE video_assets SET frames = ${rebuilt ? JSON.stringify(keepClips(rebuilt, old)) : null}::jsonb WHERE content_id = ${id}::uuid`;
      }
    }
    else if (item.format === 'VIDEO') await tx.videoAsset.deleteMany({ where: { contentId: id } });
    await tx.contentClaim.deleteMany({ where: { contentId: id } });
    await tx.contentClaim.createMany({ data: [...new Set(input.claimIds)].map((claimId) => ({ contentId: id, claimId })) });
    return { ok: true, done: 'SAVED', id } as const;
  }));
}

/** "Ajukan": the checks run, then the post is PENDING and appears in the inbox. */
export async function submitContent(db: PrismaClient, who: Who, access: TeamAccess, id: string, now: Date = new Date()): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await loadItem(tx, id);
    if (!item) return fail('NO_ITEM');
    if (item.status !== 'DRAFT' && item.status !== 'REJECTED') return fail('WRONG_STATE');
    if (videoOff(item)) return fail('BAD_FIELDS');
    if (item.format === 'VIDEO' && !item.videoAsset) return fail('BAD_VIDEO');
    // AI-18d: with real videos on, the approver watches what will be published: every aspect timeline needs a finished
    // render of the frames as they are now (frames that cannot be read make no video and keep the old flow). None of the
    // post's renders may still wait or run (owner, 7 Dec): one finishing after "Ajukan" would become its newest video. Read
    // first: no render starts while this transaction holds the post, and one settled by then is in rendersCurrent.
    const frames = item.videoAsset && renderEnabled() ? parseFrames(item.videoAsset.frames, item.videoAsset.durationSec) : null;
    if (frames) {
      if ((await tx.videoRender.count({ where: { contentId: id, status: { in: ['QUEUED', 'RUNNING'] } } })) > 0) return fail('RENDER_PENDING');
      const done = await rendersCurrent(tx, id);
      if (frames.some((f) => !done.has(f.aspect))) return fail('NO_RENDER');
    }
    const problem = citationProblem(withVideo(item, item.videoAsset), citedOf(item));
    if (problem) return fail(problem);
    if (item.channel === 'GOOGLE_BUSINESS' && (!gbpConfig().enabled || !gbpPostOk(item.body))) return fail('GBP_RULES');
    await tx.contentItem.update({ where: { id }, data: { status: 'PENDING', submittedAt: now, submittedBy: who.sub, decidedBy: null, decidedAt: null, rejectNote: null } });
    return { ok: true, done: 'SUBMITTED', id } as const;
  });
}

/**
 * Owner, 30 Dec 2026: an agent draft that passes every automatic check is approved by itself: APPROVED with decidedAt and no
 * decidedBy. One that fails a check keeps waiting for a person. A draft a person edited, a past day, a video and a Google
 * Business post are never touched. Answers how many it approved.
 */
export async function approveByChecks(db: PrismaClient, now: Date): Promise<number> {
  const untouched = {
    status: 'DRAFT',
    author: { in: ['AGENT_TEMPLATE', 'AGENT_LLM'] },
    scheduledOn: { gte: wibDate(now) },
    lastEditedBy: null,
    format: { not: 'VIDEO' },
    channel: { not: 'GOOGLE_BUSINESS' },
  } satisfies Prisma.ContentItemWhereInput;
  let approved = 0;
  for (const { id } of await db.contentItem.findMany({ where: untouched, select: { id: true } })) {
    const done = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
      // Read again under the lock: a person may have edited or submitted it meanwhile.
      const item = await tx.contentItem.findFirst({ where: { id, ...untouched }, include: { claims: { include: { claim: true } } } });
      if (!item || citationProblem(item, item.claims.map(({ claim }) => claim))) return false;
      await tx.contentItem.update({ where: { id }, data: { status: 'APPROVED', decidedAt: now, decidedBy: null } });
      await logWork(tx, { agentId: 'konten', kind: 'CONTENT_AUTO_APPROVED', summary: `content=${id}`, outcome: 'DONE', at: now });
      return true;
    });
    if (done) approved += 1;
  }
  return approved;
}

/**
 * Takes back an approval the checks gave (APPROVED, no decidedBy, not posted): a DRAFT again. The person becomes the last
 * editor, so the checks never approve it by themselves again; it goes the normal way or stays a draft.
 */
export async function takeBackContent(db: PrismaClient, who: Who, access: TeamAccess, id: string, now: Date = new Date()): Promise<ContentResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await tx.contentItem.findUnique({ where: { id }, select: { status: true, decidedBy: true } });
    if (!item) return fail('NO_ITEM');
    if (item.status !== 'APPROVED' || item.decidedBy !== null) return fail('WRONG_STATE');
    await tx.contentItem.update({ where: { id }, data: { status: 'DRAFT', decidedAt: null, lastEditedBy: who.sub } });
    await logWork(tx, { agentId: 'konten', kind: 'CONTENT_TAKEN_BACK', summary: `content=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: 'TAKEN_BACK', id } as const;
  });
}

/** Approve or reject: aiTeamManage only, never the writer of a person's own draft. Approving checks everything again. */
export async function decideContent(db: PrismaClient, who: Who, access: TeamAccess, id: string, decision: 'APPROVED' | 'REJECTED', noteRaw: string, version: string, now: Date = new Date(), locationIds: readonly string[] = []): Promise<ContentResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  const note = noteRaw.trim();
  if (decision === 'REJECTED' && (note.length < 1 || note.length > 300)) return fail('NOTE_REQUIRED');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await loadItem(tx, id);
    if (!item) return fail('NO_ITEM');
    if (item.status !== 'PENDING') return fail('WRONG_STATE');
    if (decision === 'APPROVED') {
      // Never the one who wrote it, submitted it, or last edited it (an agent draft included).
      if ([item.createdBy, item.submittedBy, item.lastEditedBy].includes(who.sub)) return fail('SAME_PERSON');
      // AI-18b: nor whoever uploaded a clip on its frames, who vouched for that footage (video_clip_attester_not_approver too).
      const clips = clipIdsOf(item.videoAsset?.frames);
      if (clips.length > 0 && (await tx.videoClip.count({ where: { id: { in: clips }, attestedBy: who.sub } })) > 0) return fail('CLIP_UPLOADER');
      const checked = withVideo(item, item.videoAsset);
      if (contentVersion(checked, citedOf(item)) !== version) return fail('STALE');
      const problem = citationProblem(checked, citedOf(item));
      if (problem) return fail(problem);
      // AI-AK7b: a video with frames also passes its 8 rules (the manual one is the person's own tick).
      // Frames that cannot be read count as a failed rule: never fall back to the four old checks.
      if (item.videoAsset?.frames) {
        const input = videoRuleInput(item, citedOf(item), await stpwText(tx, item.scheduledOn));
        if (!input || !videoRulesPass(videoRuleChecks(input))) return fail('VIDEO_RULES');
      }
    }
    // AI-20b: a Google Business post also needs its text rules and at least one active, verified location ticked.
    const places = decision === 'APPROVED' && item.channel === 'GOOGLE_BUSINESS' ? [...new Set(locationIds)] : null;
    if (places) {
      if (!gbpConfig().enabled || !gbpPostOk(item.body)) return fail('GBP_RULES');
      const ok = places.length > 0 && (await tx.gbpLocation.count({ where: { id: { in: places }, active: true, verified: true } })) === places.length;
      if (!ok) return fail('NO_LOCATION');
    }
    await tx.contentItem.update({ where: { id }, data: { status: decision, decidedBy: who.sub, decidedAt: now, rejectNote: decision === 'REJECTED' ? note : null } });
    if (places) await queuePublications(tx, id, places);
    await logWork(tx, { agentId: 'konten', kind: decision === 'APPROVED' ? 'CONTENT_APPROVED' : 'CONTENT_REJECTED', summary: `content=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: decision, id } as const;
  });
}

/**
 * AK-7a "Minta revisi": a PENDING post is closed as REVISI with the note (and the rule that failed, when a check names it).
 * The same people who may reject, and never who wrote, submitted or last edited it (as for approve).
 */
export async function requestContentRevision(db: PrismaClient, who: Who, access: TeamAccess, id: string, noteRaw: string, ruleRaw: string, now: Date = new Date()): Promise<ContentResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  const note = noteRaw.trim();
  const rule = ruleRaw.trim();
  if (!revisionNoteOk(note)) return fail('REVISION_NOTE');
  if (rule && !has(CONTENT_RULE_CODES, rule)) return fail('BAD_RULE');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await tx.contentItem.findUnique({ where: { id }, select: { status: true, createdBy: true, submittedBy: true, lastEditedBy: true } });
    if (!item) return fail('NO_ITEM');
    if (item.status !== 'PENDING') return fail('WRONG_STATE');
    if ([item.createdBy, item.submittedBy, item.lastEditedBy].includes(who.sub)) return fail('SAME_PERSON');
    await tx.contentItem.update({ where: { id }, data: { status: 'REVISI', decidedBy: who.sub, decidedAt: now, revisionNote: note, rejectRule: rule || null, rejectNote: null } });
    await logWork(tx, { agentId: 'konten', kind: 'CONTENT_REVISION', summary: `content=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: 'REVISION', id } as const;
  });
}

/**
 * AK-7a "Buat versi berikutnya": a REVISI post is copied into a new DRAFT (version + 1, the citations and the video details
 * with it) that points back at it; the old row stays as history. One next version per row (the database holds it too).
 */
export async function createNextContentVersion(db: PrismaClient, who: Who, access: TeamAccess, id: string): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  return retryOnCodeClash(() => db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const old = await loadItem(tx, id);
    if (!old) return fail('NO_ITEM');
    if (old.status !== 'REVISI') return fail('WRONG_STATE');
    if (await tx.contentItem.findUnique({ where: { previousVersionId: id }, select: { id: true } })) return fail('HAS_NEXT');
    const row = await tx.contentItem.create({
      data: {
        scheduledOn: old.scheduledOn,
        channel: old.channel,
        format: old.format,
        topic: old.topic,
        title: old.title,
        body: old.body,
        visualBrief: old.visualBrief,
        author: 'PERSON',
        createdBy: who.sub,
        lastEditedBy: who.sub,
        version: old.version + 1,
        previousVersionId: id,
        claims: { create: old.claims.map(({ claimId }) => ({ claimId })) },
        // AI-18b: the clips stay with the version they were filmed for; the writer uploads again for this one.
        ...(old.videoAsset ? { videoAsset: { create: { durationSec: old.videoAsset.durationSec, aspect: old.videoAsset.aspect, shotList: old.videoAsset.shotList, onScreenText: old.videoAsset.onScreenText, ...(old.videoAsset.frames ? { frames: withoutClips(old.videoAsset.frames) as never } : {}) } } } : {}),
      },
    });
    return { ok: true, done: 'NEXT_VERSION', id: row.id } as const;
  }));
}

/** "Tandai sudah tayang": a record of a post made by hand on the channel, only from APPROVED, with every cited claim still approved and valid on that day. */
export async function markTayang(db: PrismaClient, access: TeamAccess, id: string, day: string, urlRaw: string): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  if (!isDay(day)) return fail('BAD_DAY');
  const url = urlRaw.trim();
  if (url && (!url.startsWith('https://') || url.length > 300)) return fail('BAD_URL');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await loadItem(tx, id);
    if (!item) return fail('NO_ITEM');
    if (item.status !== 'APPROVED' || item.channel === 'GOOGLE_BUSINESS') return fail('WRONG_STATE'); // Google posts go live by the job only
    if (videoOff(item)) return fail('BAD_FIELDS');
    if (!citedOf(item).every((c) => validOn(c, day))) return fail('CLAIM_NOT_VALID');
    if (item.format === 'VIDEO') {
      // Public marketing like the site: a public address on a known site, and every claim that needs a legal opinion cleared that day
      // (the database holds the same line in video_tayang_cleared).
      if (!videoUrlOk(url)) return fail('BAD_URL');
      const ids = item.claims.map(({ claim }) => claim.id);
      const uncleared = await tx.$queryRaw<{ id: string }[]>`SELECT c.id FROM claims c WHERE c.id = ANY(${ids}::uuid[]) AND (c.category IN ('KEUANGAN', 'KEMITRAAN') OR (c.figure_key IS NOT NULL AND NOT (c.figure_key IN ('perusahaan.stpw', 'perusahaan.alamat') AND c.category = 'LAINNYA'))) AND claim_legal_state(c.id, ${day}) <> 'CLEARED'`;
      if (uncleared.length > 0) return fail('NOT_CLEARED');
    }
    await tx.contentItem.update({ where: { id }, data: { status: 'TAYANG', tayangOn: day, tayangUrl: url || null } });
    return { ok: true, done: 'TAYANG', id } as const;
  });
}
