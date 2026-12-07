// AI-18c: the ElevenLabs call that speaks one aspect timeline's text with its character timings (plan section 2.1): POST
// /v1/text-to-speech/<voice>/with-timestamps, MP3 at 44.1 kHz and 128 kb/s, the same voice settings and seed every time so
// the same text sounds the same. A refused key or a voice that is gone tells on-call (once an hour); a 429 is tried once more after 5 s;
// anything else is TTS_FAILED. Never throws: the caller gives its reserved characters back on any refusal.
import { sendAlarm } from '@/lib/alarm';
import { AlarmThrottle } from '@/lib/n8n-failure';

import type { Alignment } from './timeline';

export const TTS_ORIGIN = 'https://api.elevenlabs.io';
/** The model the plan starts from; it reads the language from the text and refuses language_code. */
export const DEFAULT_TTS_MODEL = 'eleven_multilingual_v2';
const TIMEOUT_MS = 60_000;
const RETRY_AFTER_MS = 5_000;
/** One alarm of a kind an hour, so pressing "Dengar narasi" again with a refused key does not page again. */
export const ALARM_EVERY_MS = 3_600_000;

export type TtsSettings = { key: string; voiceId: string; model: string };
export type TtsCode = 'TTS_AUTH' | 'TTS_VOICE_GONE' | 'TTS_FAILED';
export type Speech = { ok: true; audio: Buffer; alignment: Alignment | null } | { ok: false; code: TtsCode };
// ponytail: per process (one web instance); a restart may send one more.
const alarms = new AlarmThrottle(ALARM_EVERY_MS);

/**
 * Tells on-call about `kind` at most once an hour (a test passes its own throttle). One that did not get through (no
 * webhook, webhook down) is tried again at the next press, with the presses held back counted. Never throws: an alarm that
 * fails changes no answer.
 */
export async function ttsAlarm(kind: string, text: string, deps: { alarms?: AlarmThrottle } = {}): Promise<void> {
  const throttle = deps.alarms ?? alarms;
  const held = throttle.admit(kind);
  if (held === null) return;
  const sent = await sendAlarm(held > 0 ? `${text} (${held} more time(s) since the last alarm)` : text).catch(() => false);
  if (!sent) throttle.undo(kind, held);
}

/** The key, voice and model of the environment. A voice or model id of another shape reads as not set (''). */
export function ttsSettings(env: Record<string, string | undefined> = process.env): TtsSettings {
  const voiceId = (env.VIDEO_VOICE_ID ?? '').trim();
  const model = (env.VIDEO_TTS_MODEL ?? '').trim() || DEFAULT_TTS_MODEL;
  return { key: (env.ELEVENLABS_API_KEY ?? '').trim(), voiceId: /^[A-Za-z0-9]{1,64}$/.test(voiceId) ? voiceId : '', model: /^[a-z0-9_]{1,64}$/.test(model) ? model : '' };
}

/** The JSON body of the call, the same for every text but the text and the model. */
export function ttsBody(text: string, model: string): string {
  return JSON.stringify({
    text,
    model_id: model,
    ...(model === DEFAULT_TTS_MODEL ? {} : { language_code: 'id' }),
    voice_settings: { stability: 0.45, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 1.0 },
    seed: 4242,
    apply_text_normalization: 'on',
  });
}

/** The start of an MP3: an ID3 tag, or a frame's sync bits. */
export const looksLikeMp3 = (b: Uint8Array): boolean => (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0);

const isTimes = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0);

/** The character timings when they have the documented shape (one entry per character in each list), else null. */
export function alignmentOf(v: unknown): Alignment | null {
  const a = v as Partial<Record<keyof Alignment, unknown>> | null;
  if (!a || typeof a !== 'object' || !Array.isArray(a.characters) || a.characters.length === 0 || !a.characters.every((c) => typeof c === 'string')) return null;
  const n = a.characters.length;
  return isTimes(a.character_start_times_seconds, n) && isTimes(a.character_end_times_seconds, n)
    ? { characters: a.characters as string[], character_start_times_seconds: a.character_start_times_seconds, character_end_times_seconds: a.character_end_times_seconds }
    : null;
}

/** ElevenLabs' own short code for a refusal (`detail.status`, such as invalid_api_key or quota_exceeded): never the body. */
async function refusalCode(res: Response): Promise<string> {
  const j = (await res.json().catch(() => null)) as { detail?: { status?: unknown } } | null;
  const s = j?.detail?.status;
  return typeof s === 'string' && /^[a-z_]{1,40}$/.test(s) ? `, ${s}` : '';
}

/** Speaks `text` in the voice and model of `s`; the MP3 and the timings, or the code of the refusal. */
export async function speak(text: string, s: TtsSettings, deps: { fetchImpl?: typeof fetch; wait?: (ms: number) => Promise<void>; alarms?: AlarmThrottle } = {}): Promise<Speech> {
  // The caller tells on-call about a missing setting; nothing is sent without one.
  if (!s.key) return { ok: false, code: 'TTS_AUTH' };
  if (!s.voiceId) return { ok: false, code: 'TTS_VOICE_GONE' };
  if (!s.model) return { ok: false, code: 'TTS_FAILED' };
  const fetchImpl = deps.fetchImpl ?? fetch;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const url = `${TTS_ORIGIN}/v1/text-to-speech/${encodeURIComponent(s.voiceId)}/with-timestamps?output_format=mp3_44100_128`;
  const body = ttsBody(text, s.model);
  for (let tries = 1; ; tries += 1) {
    try {
      // A redirect is refused, not followed: the key would go along to wherever it points.
      const res = await fetchImpl(url, { method: 'POST', headers: { 'xi-api-key': s.key, 'content-type': 'application/json', accept: 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status === 429 && tries === 1) {
        await res.body?.cancel();
        await wait(RETRY_AFTER_MS);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        await ttsAlarm('TTS_AUTH', `ElevenLabs refused the narration key (${res.status}${await refusalCode(res)}): no narration is made until ELEVENLABS_API_KEY or the account is fixed`, deps);
        return { ok: false, code: 'TTS_AUTH' };
      }
      if (res.status === 404) {
        await res.body?.cancel();
        await ttsAlarm('TTS_VOICE_GONE', `ElevenLabs has no voice ${s.voiceId} (404): set VIDEO_VOICE_ID to a voice in My Voices`, deps);
        return { ok: false, code: 'TTS_VOICE_GONE' };
      }
      if (!res.ok) {
        await res.body?.cancel();
        console.error(`tts: ElevenLabs answered ${res.status}`);
        return { ok: false, code: 'TTS_FAILED' };
      }
      const j = (await res.json()) as { audio_base64?: unknown; alignment?: unknown } | null;
      const audio = typeof j?.audio_base64 === 'string' ? Buffer.from(j.audio_base64, 'base64') : null;
      if (!audio || audio.length === 0 || !looksLikeMp3(audio)) {
        console.error('tts: ElevenLabs answered without an MP3');
        return { ok: false, code: 'TTS_FAILED' };
      }
      return { ok: true, audio, alignment: alignmentOf(j?.alignment) };
    } catch (e) {
      // A timeout, a dropped connection, or a body that is not JSON.
      console.error(`tts: the ElevenLabs call failed (${(e as Error | null)?.name ?? 'error'})`);
      return { ok: false, code: 'TTS_FAILED' };
    }
  }
}
