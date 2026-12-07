// AI-18c: the voice-over of a video post (plan section 2.1). One text in one model and voice is spoken once and kept
// (video_audio, <contentId>/audio/<id>.mp3): "Dengar narasi" and every render after it replay that file without spending a
// character. A new one reserves its characters against the monthly cap first, and gives them back when ElevenLabs makes
// nothing; once it answered, the characters are spent whatever happens to the file, so the folder and the disk are checked
// before anything is paid, and a second press of the same narration waits for the first instead of paying again.
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';

import type { PrismaClient } from '@/generated/prisma/client';
import type { TeamAccess } from '@/lib/agents/rules';
import { mayWriteClaim } from '@/lib/claims/rules';
import type { AlarmThrottle } from '@/lib/n8n-failure';

import { renderEnabled } from './config';
import { absPath, DISK_RESERVE_BYTES, diskFree, relPath, removeFile, writeAtomic } from './files';
import { parseFrames } from './frames';
import { type Alignment, alignmentFor, firstTimeline, narrationText } from './timeline';
import { releaseTts, reserveTts, type TtsHold } from './tts-cap';
import { alignmentOf, speak, ttsAlarm, type TtsCode, type TtsSettings, ttsSettings } from './tts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type NarrationCode = TtsCode | 'TTS_CAP' | 'DISK';
export type Narration = { ok: true; audioId: string; made: boolean } | { ok: false; code: NarrationCode };
type Env = Record<string, string | undefined>;
type Deps = { env?: Env; fetchImpl?: typeof fetch; wait?: (ms: number) => Promise<void>; alarms?: AlarmThrottle };

export const textHash = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** The length of an MP3 of ElevenLabs' mp3_44100_128. ponytail: 128 kb/s constant bit rate; another output format needs a frame count. */
export const mp3Ms = (bytes: number): number => Math.max(1, Math.round((bytes * 8) / 128));

const audioPath = (contentId: string, id: string, env?: Env) => absPath(relPath(contentId.toLowerCase(), 'audio', id.toLowerCase(), 'mp3'), env);
const isFile = (abs: string) => stat(abs).then((s) => s.isFile(), () => false);
const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? (e as { name?: unknown } | null)?.name ?? 'error');

/** Whether the post's audio folder takes a file and the disk keeps its reserve: asked before a character is paid for. */
async function canWrite(folder: string): Promise<boolean> {
  try {
    await mkdir(folder, { recursive: true });
    await access(folder, constants.W_OK);
  } catch (e) {
    console.error(`video: the narration folder cannot be written (${codeOf(e)}): ${folder}`);
    return false;
  }
  const free = await diskFree(folder);
  if (free !== null && free < DISK_RESERVE_BYTES) {
    console.error(`video: ${free} bytes free under ${folder}, below the reserve, so no narration is made`);
    return false;
  }
  return true;
}

/** The narrations being made in this process, by post, text, model and voice. ponytail: per process (one web instance); two instances still meet at the unique key, and both pay. */
const making = new Map<string, Promise<Narration>>();

/** The kept narration of `text` in the voice and model of the moment, while its file is on the disk; else null. */
export async function keptNarration(db: PrismaClient, contentId: string, text: string, env: Record<string, string | undefined> = process.env): Promise<{ id: string; alignment: Alignment | null; durationMs: number } | null> {
  const s = ttsSettings(env);
  if (!s.voiceId || !s.model || !text) return null;
  const row = await db.videoAudio.findUnique({
    where: { contentId_textHash_model_voiceId: { contentId: contentId.toLowerCase(), textHash: textHash(text), model: s.model, voiceId: s.voiceId } },
    select: { id: true, alignment: true, durationMs: true, purgedAt: true },
  });
  if (!row || row.purgedAt || !(await isFile(audioPath(contentId, row.id, env)))) return null;
  return { id: row.id, alignment: alignmentOf(row.alignment), durationMs: row.durationMs };
}

/**
 * The narration of `text` for post `contentId`: the kept one when there is one, else a new one made by ElevenLabs. A row
 * whose file was purged or lost gives way to the new one (the key is unique, purged rows included). A second call for the
 * same narration while one is being made waits for it. Two web instances at once both pay; the second keeps the first
 * one's file and drops its own.
 */
export async function narrate(db: PrismaClient, contentId: string, text: string, deps: Deps = {}): Promise<Narration> {
  const env = deps.env ?? process.env;
  const s = ttsSettings(env);
  if (!s.voiceId) {
    await ttsAlarm('NO_VOICE', 'VIDEO_VOICE_ID is not set to a voice id, so no narration is made', deps);
    return { ok: false, code: 'TTS_VOICE_GONE' };
  }
  if (!s.model) {
    await ttsAlarm('BAD_MODEL', 'VIDEO_TTS_MODEL is not a model id, so no narration is made', deps);
    return { ok: false, code: 'TTS_FAILED' };
  }
  const post = contentId.toLowerCase();
  const flight = `${post}/${textHash(text)}/${s.model}/${s.voiceId}`;
  const running = making.get(flight);
  if (running) return running.then((r) => (r.ok ? { ...r, made: false } : r));
  const made = narrateOnce(db, post, text, s, env, deps).finally(() => making.delete(flight));
  making.set(flight, made);
  return made;
}

async function narrateOnce(db: PrismaClient, post: string, text: string, s: TtsSettings, env: Env, deps: Deps): Promise<Narration> {
  const kept = await keptNarration(db, post, text, env);
  if (kept) return { ok: true, audioId: kept.id, made: false };
  if (!s.key) {
    await ttsAlarm('NO_KEY', 'ELEVENLABS_API_KEY is not set, so no narration is made', deps);
    return { ok: false, code: 'TTS_AUTH' };
  }
  const id = randomUUID();
  const abs = audioPath(post, id, env);
  if (!(await canWrite(path.dirname(abs)))) return { ok: false, code: 'DISK' };
  let hold: TtsHold | null;
  try {
    hold = await reserveTts(db, text.length);
  } catch (e) {
    // A queue behind the cap's lock (lock_timeout) or a database that is away: nothing was reserved.
    console.error(`tts: the narration cap could not be read (${codeOf(e)})`);
    return { ok: false, code: 'TTS_FAILED' };
  }
  if (!hold) return { ok: false, code: 'TTS_CAP' };
  const said = await speak(text, s, deps);
  if (!said.ok) {
    const given = hold;
    await releaseTts(db, given).catch((e: unknown) => console.error(`tts: ${given.chars} characters of ${given.month} could not be given back (${codeOf(e)})`));
    return { ok: false, code: said.code };
  }
  const alignment = alignmentFor(text, said.alignment);
  if (said.alignment && !alignment) console.error('tts: the timings ElevenLabs sent do not match the text; frames will follow the share of the audio');
  try {
    await writeAtomic(abs, said.audio);
  } catch (e) {
    // Checked writable a moment ago: a disk that filled up or a volume that went away. The characters stay spent.
    await removeFile(abs).catch(() => undefined);
    console.error(`video: the narration file could not be written (${codeOf(e)}): ${abs}`);
    return { ok: false, code: 'DISK' };
  }
  const key = { contentId: post, textHash: textHash(text), model: s.model, voiceId: s.voiceId };
  try {
    const winner = await db.$transaction(async (tx) => {
      const old = await tx.videoAudio.findUnique({ where: { contentId_textHash_model_voiceId: key }, select: { id: true, purgedAt: true } });
      if (old && !old.purgedAt && (await isFile(audioPath(post, old.id, env)))) return old.id;
      if (old) await tx.videoAudio.deleteMany({ where: { id: old.id } });
      await tx.videoAudio.create({ data: { id, ...key, chars: text.length, bytes: said.audio.length, durationMs: mp3Ms(said.audio.length), ...(alignment ? { alignment } : {}) } });
      return id;
    });
    if (winner !== id) await removeFile(abs).catch((e: unknown) => console.error(`video: a narration file stays on the disk without its row (${codeOf(e)}): ${abs}`));
    return { ok: true, audioId: winner, made: winner === id };
  } catch (e) {
    await removeFile(abs).catch(() => undefined);
    if ((e as { code?: unknown } | null)?.code !== 'P2002') throw e;
    // Another instance making the same narration committed first: theirs is the one kept.
    const other = await db.videoAudio.findUnique({ where: { contentId_textHash_model_voiceId: key }, select: { id: true } });
    if (!other) throw e;
    return { ok: true, audioId: other.id, made: false };
  }
}

/** Codes of their own (not NOT_ALLOWED, WRONG_STATE): the storyboard's notice also reads the clip actions' codes. */
export type ListenResult = { ok: true; done: 'NARRATION_READY'; id: string } | { ok: false; error: 'NOT_WRITER' | 'NO_ITEM' | 'NOT_DRAFT' | 'NO_FRAMES' | NarrationCode };

/**
 * "Dengar narasi": the voice-over of the post's script as its frames say it now (the first aspect timeline; a 16:9 cut has
 * the same words). A writer, on a VIDEO post still in DRAFT or REJECTED; the page then plays it.
 */
export async function listen(db: PrismaClient, access: TeamAccess, contentId: string, deps: Deps = {}): Promise<ListenResult> {
  if (!mayWriteClaim(access) || !renderEnabled(deps.env)) return { ok: false, error: 'NOT_WRITER' };
  if (!UUID.test(contentId)) return { ok: false, error: 'NO_ITEM' };
  const id = contentId.toLowerCase();
  const item = await db.contentItem.findUnique({ where: { id }, select: { format: true, status: true, videoAsset: { select: { frames: true, durationSec: true } } } });
  if (!item || item.format !== 'VIDEO' || !item.videoAsset) return { ok: false, error: 'NO_ITEM' };
  if (item.status !== 'DRAFT' && item.status !== 'REJECTED') return { ok: false, error: 'NOT_DRAFT' };
  const frames = parseFrames(item.videoAsset.frames, item.videoAsset.durationSec);
  if (!frames) return { ok: false, error: 'NO_FRAMES' };
  const r = await narrate(db, id, narrationText(firstTimeline(frames)), deps);
  return r.ok ? { ok: true, done: 'NARRATION_READY', id } : { ok: false, error: r.code };
}
