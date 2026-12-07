import { afterEach, describe, expect, it, vi } from 'vitest';

// AI-18c: the ElevenLabs adapter against a stand-in fetch: the request (address, key, body), every answer the plan names
// (401/403 TTS_AUTH and an alarm, 404 TTS_VOICE_GONE and an alarm, 429 tried once more after 5 s, anything else
// TTS_FAILED), and the shapes it refuses.
const sendAlarm = vi.hoisted(() => vi.fn<(text: string) => Promise<boolean>>(async () => true));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));

import { AlarmThrottle } from '@/lib/n8n-failure';

import { ALARM_EVERY_MS, alignmentOf, DEFAULT_TTS_MODEL, looksLikeMp3, speak, ttsAlarm, ttsBody, ttsSettings } from './tts';

const MP3 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 9, 1, 2, 3]);
const TIMES = { characters: ['H', 'a', 'i'], character_start_times_seconds: [0, 0.1, 0.2], character_end_times_seconds: [0.1, 0.2, 0.3] };
const S = { key: 'sk_test', voiceId: 'Zan123abc', model: DEFAULT_TTS_MODEL };
const json = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const spoken = (over: Record<string, unknown> = {}) => json(200, { audio_base64: MP3.toString('base64'), alignment: TIMES, normalized_alignment: TIMES, ...over });

/** A fetch that answers in turn, and remembers every request. */
function vendor(...answers: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const a = answers.shift();
    if (!a) throw new Error('no more answers');
    if (a instanceof Error) throw a;
    return a;
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const wait = vi.fn<(ms: number) => Promise<void>>(async () => undefined);
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('speak', () => {
  it('posts the text once to with-timestamps for the voice, with the key, and returns the MP3 and the timings', async () => {
    const v = vendor(spoken());
    const r = await speak('Hai', S, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() });
    expect(r).toEqual({ ok: true, audio: MP3, alignment: TIMES });
    expect(v.calls).toHaveLength(1);
    const { url, init } = v.calls[0]!;
    expect(url).toBe('https://api.elevenlabs.io/v1/text-to-speech/Zan123abc/with-timestamps?output_format=mp3_44100_128');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'xi-api-key': 'sk_test', 'content-type': 'application/json', accept: 'application/json' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    // A redirect is refused, so the key never goes along to another address.
    expect(init.redirect).toBe('error');
    expect(JSON.parse(String(init.body))).toEqual({
      text: 'Hai',
      model_id: 'eleven_multilingual_v2',
      voice_settings: { stability: 0.45, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 1 },
      seed: 4242,
      apply_text_normalization: 'on',
    });
    expect(wait).not.toHaveBeenCalled();
    expect(sendAlarm).not.toHaveBeenCalled();
  });

  it('leaves language_code out for eleven_multilingual_v2 only, and sends id for every other model', () => {
    expect(JSON.parse(ttsBody('Hai', 'eleven_multilingual_v2'))).not.toHaveProperty('language_code');
    for (const model of ['eleven_v3', 'eleven_v4', 'eleven_flash_v2_5']) expect(JSON.parse(ttsBody('Hai', model))).toMatchObject({ model_id: model, language_code: 'id' });
  });

  it.each([401, 403])('answers TTS_AUTH to %i and tells on-call with ElevenLabs short code, never its message', async (status) => {
    const v = vendor(json(status, { detail: { status: 'quota_exceeded', message: 'You have 12 credits left, account budi@example.com' } }));
    expect(await speak('Hai', S, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_AUTH' });
    expect(v.calls).toHaveLength(1);
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    const text = sendAlarm.mock.calls[0]![0];
    expect(text).toContain(`(${status}, quota_exceeded)`);
    expect(text).not.toMatch(/credits|budi|example/);
  });

  it('drops an ElevenLabs code of another shape from the alarm', async () => {
    const v = vendor(json(401, { detail: { status: 'Bad Key <script>' } }));
    expect(await speak('Hai', S, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_AUTH' });
    expect(sendAlarm.mock.calls[0]![0]).toContain('(401)');
    const plain = vendor(new Response('nope', { status: 403 }));
    expect(await speak('Hai', S, { fetchImpl: plain.fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_AUTH' });
    expect(sendAlarm.mock.calls[1]![0]).toContain('(403)');
  });

  it('answers TTS_VOICE_GONE to 404 and tells on-call which voice', async () => {
    const v = vendor(json(404, { detail: { status: 'voice_not_found' } }));
    expect(await speak('Hai', S, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_VOICE_GONE' });
    expect(v.calls).toHaveLength(1);
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    expect(sendAlarm.mock.calls[0]![0]).toContain('Zan123abc');
  });

  it('tries a 429 once more after 5 s', async () => {
    const v = vendor(json(429, { detail: { status: 'too_many_concurrent_requests' } }), spoken());
    expect(await speak('Hai', S, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() })).toMatchObject({ ok: true });
    expect(v.calls).toHaveLength(2);
    expect(wait).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledWith(5000);
    expect(v.calls[1]!.init.body).toBe(v.calls[0]!.init.body);
    // The second try has 60 s of its own.
    expect(v.calls[1]!.init.signal).not.toBe(v.calls[0]!.init.signal);
  });

  it('gives up with TTS_FAILED on a second 429, without an alarm', async () => {
    const log = quiet();
    const v = vendor(json(429, {}), json(429, {}));
    expect(await speak('Hai', S, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_FAILED' });
    expect(v.calls).toHaveLength(2);
    expect(wait).toHaveBeenCalledTimes(1);
    expect(sendAlarm).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('tts: ElevenLabs answered 429');
  });

  it.each([400, 422, 500, 502, 503])('answers TTS_FAILED to %i without trying again', async (status) => {
    quiet();
    const v = vendor(json(status, { detail: { status: 'x' } }), spoken());
    expect(await speak('Hai', S, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_FAILED' });
    expect(v.calls).toHaveLength(1);
    expect(sendAlarm).not.toHaveBeenCalled();
  });

  it('answers TTS_FAILED to a body that is not JSON, without audio, with empty audio, or with audio that is not an MP3', async () => {
    quiet();
    for (const answer of [json(200, 'not json'), json(200, { alignment: TIMES }), spoken({ audio_base64: '' }), spoken({ audio_base64: Buffer.from('<html>').toString('base64') }), json(200, 'null')]) {
      expect(await speak('Hai', S, { fetchImpl: vendor(answer).fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_FAILED' });
    }
    expect(sendAlarm).not.toHaveBeenCalled();
  });

  it('answers TTS_FAILED when the call times out or the connection drops', async () => {
    const log = quiet();
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    expect(await speak('Hai', S, { fetchImpl: vendor(timeout).fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_FAILED' });
    expect(await speak('Hai', S, { fetchImpl: vendor(new TypeError('fetch failed')).fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_FAILED' });
    expect(log).toHaveBeenCalledWith('tts: the ElevenLabs call failed (TimeoutError)');
    expect(log).toHaveBeenCalledWith('tts: the ElevenLabs call failed (TypeError)');
  });

  it('sends nothing without a key, a voice or a model (the caller tells on-call)', async () => {
    const v = vendor(spoken(), spoken(), spoken());
    expect(await speak('Hai', { ...S, key: '' }, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_AUTH' });
    expect(await speak('Hai', { ...S, voiceId: '' }, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_VOICE_GONE' });
    expect(await speak('Hai', { ...S, model: '' }, { fetchImpl: v.fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_FAILED' });
    expect(v.calls).toHaveLength(0);
    expect(sendAlarm).not.toHaveBeenCalled();
  });

  it('answers with the refusal even when the alarm itself fails', async () => {
    sendAlarm.mockRejectedValueOnce(new Error('webhook down')).mockRejectedValueOnce(new Error('webhook down'));
    expect(await speak('Hai', S, { fetchImpl: vendor(json(401, {})).fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_AUTH' });
    expect(await speak('Hai', S, { fetchImpl: vendor(json(404, {})).fetchImpl, wait, alarms: new AlarmThrottle() })).toEqual({ ok: false, code: 'TTS_VOICE_GONE' });
    expect(sendAlarm).toHaveBeenCalledTimes(2);
  });

  it('tells on-call about a refused key once an hour, however often it is pressed', async () => {
    const alarms = new AlarmThrottle(ALARM_EVERY_MS);
    for (let i = 0; i < 3; i += 1) expect(await speak('Hai', S, { fetchImpl: vendor(json(401, {})).fetchImpl, wait, alarms })).toEqual({ ok: false, code: 'TTS_AUTH' });
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    // A voice that is gone is another kind of alarm.
    await speak('Hai', S, { fetchImpl: vendor(json(404, {})).fetchImpl, wait, alarms });
    expect(sendAlarm).toHaveBeenCalledTimes(2);
  });

  it('keeps the MP3 but drops timings of the wrong shape', async () => {
    const r = await speak('Hai', S, { fetchImpl: vendor(spoken({ alignment: { ...TIMES, character_end_times_seconds: [0.1] } })).fetchImpl, wait, alarms: new AlarmThrottle() });
    expect(r).toEqual({ ok: true, audio: MP3, alignment: null });
  });
});

describe('ttsAlarm', () => {
  /** A throttle of the module's window on a clock the test moves, in minutes. */
  const clocked = () => {
    const clock = { min: 0 };
    return { clock, alarms: new AlarmThrottle(ALARM_EVERY_MS, () => clock.min * 60_000) };
  };

  it('sends one alarm of a kind per hour, each kind on its own, and counts the presses it held back', async () => {
    expect(ALARM_EVERY_MS).toBe(60 * 60_000);
    const { clock, alarms } = clocked();
    const at = (kind: string, min: number) => {
      clock.min = min;
      return ttsAlarm(kind, `${kind} at ${min}`, { alarms });
    };
    await at('TTS_AUTH', 0);
    await at('TTS_AUTH', 59);
    await at('NO_KEY', 59);
    await at('TTS_AUTH', 60);
    expect(sendAlarm.mock.calls.map((c) => c[0])).toEqual(['TTS_AUTH at 0', 'NO_KEY at 59', 'TTS_AUTH at 60 (1 more time(s) since the last alarm)']);
  });

  it('tries again at the next press when the alarm did not get through (no webhook, webhook down, a throw)', async () => {
    const { clock, alarms } = clocked();
    sendAlarm.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('down'));
    for (const [min, text] of [
      [0, 'first'],
      [1, 'second'],
      [2, 'third'],
      [3, 'fourth'],
    ] as const) {
      clock.min = min;
      await ttsAlarm('TTS_AUTH', text, { alarms });
    }
    expect(sendAlarm.mock.calls.map((c) => c[0])).toEqual(['first', 'second (1 more time(s) since the last alarm)', 'third (2 more time(s) since the last alarm)']);
  });

  it('sends nothing for a press while the first alarm of its kind is on its way, and tries again once that one failed', async () => {
    let answer!: (sent: boolean) => void;
    sendAlarm.mockImplementationOnce(() => new Promise<boolean>((r) => (answer = r)));
    const alarms = new AlarmThrottle(ALARM_EVERY_MS);
    const first = ttsAlarm('TTS_AUTH', 'first', { alarms });
    await ttsAlarm('TTS_AUTH', 'second', { alarms });
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    answer(false);
    await first;
    await ttsAlarm('TTS_AUTH', 'third', { alarms });
    // Counted: the first, which failed, and the second, held back while the first was being sent.
    expect(sendAlarm.mock.calls.map((c) => c[0])).toEqual(['first', 'third (2 more time(s) since the last alarm)']);
  });
});

describe('alignmentOf', () => {
  it('takes the three lists of one length each', () => {
    expect(alignmentOf(TIMES)).toEqual(TIMES);
  });
  it.each([
    ['none', undefined],
    ['null', null],
    ['no characters', { ...TIMES, characters: [] }],
    ['a character that is not text', { ...TIMES, characters: ['H', 1, 'i'] }],
    ['a list of another length', { ...TIMES, character_start_times_seconds: [0, 0.1] }],
    ['a time that is not a number', { ...TIMES, character_end_times_seconds: [0.1, '0.2', 0.3] }],
    ['a negative time', { ...TIMES, character_start_times_seconds: [0, -0.1, 0.2] }],
    ['a time that is not finite', { ...TIMES, character_end_times_seconds: [0.1, Number.NaN, 0.3] }],
  ])('refuses %s', (_name, value) => {
    expect(alignmentOf(value)).toBeNull();
  });
});

describe('ttsSettings and looksLikeMp3', () => {
  it('reads the key, the voice and the model, trimmed; the model defaults to eleven_multilingual_v2', () => {
    expect(ttsSettings({ ELEVENLABS_API_KEY: ' sk_1 ', VIDEO_VOICE_ID: ' Zan123 ', VIDEO_TTS_MODEL: ' eleven_v3 ' })).toEqual({ key: 'sk_1', voiceId: 'Zan123', model: 'eleven_v3' });
    expect(ttsSettings({})).toEqual({ key: '', voiceId: '', model: 'eleven_multilingual_v2' });
  });
  it('reads a voice or model id of another shape as not set (nothing of it reaches the address)', () => {
    expect(ttsSettings({ VIDEO_VOICE_ID: '../x', VIDEO_TTS_MODEL: 'Eleven V3' })).toMatchObject({ voiceId: '', model: '' });
    expect(ttsSettings({ VIDEO_VOICE_ID: 'a'.repeat(65) }).voiceId).toBe('');
  });
  it('knows an MP3 by its ID3 tag or a frame sync, and nothing else', () => {
    expect(looksLikeMp3(Buffer.from('ID3...'))).toBe(true);
    expect(looksLikeMp3(Buffer.from([0xff, 0xfb, 0x90]))).toBe(true);
    expect(looksLikeMp3(Buffer.from([0xff, 0x1b]))).toBe(false);
    expect(looksLikeMp3(Buffer.from('{"ok"'))).toBe(false);
    expect(looksLikeMp3(new Uint8Array())).toBe(false);
  });
});
