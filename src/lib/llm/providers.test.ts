import { describe, expect, it } from 'vitest';
import { isOutOfCredit, PROVIDERS, type ProviderCall, VendorHttpError, VendorUnreachableError } from './providers';
import { standIn } from './test-vendors';

const KEY = 'test-key-0000';
const call: ProviderCall = {
  model: 'model-x',
  system: 'Jawab singkat.',
  messages: [
    { role: 'user', content: 'Halo?' },
    { role: 'assistant', content: 'Halo.' },
    { role: 'user', content: 'Omzet?' },
  ],
  maxOutputTokens: 500,
  temperature: 0.2,
  timeoutMs: 5_000,
};
const reply = (body: unknown) => standIn(() => ({ body }));

describe('anthropic: the Messages API', () => {
  it('posts to /v1/messages with its key and version, and no temperature (2026-10-21 refuses it)', async () => {
    const fake = reply({ content: [], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
    await PROVIDERS.anthropic.complete(call, KEY, fake.impl);
    await PROVIDERS.anthropic.complete({ ...call, system: '' }, KEY, fake.impl);
    const [first, second] = fake.sent;
    expect(first?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(first?.init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { 'x-api-key': KEY, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
    });
    expect(first?.body).toEqual({ model: 'model-x', max_tokens: 500, system: 'Jawab singkat.', messages: call.messages });
    expect(second?.body).not.toHaveProperty('system');
  });

  it('reads the text blocks only, every input token, and how it stopped', async () => {
    const done = await PROVIDERS.anthropic.complete(
      call,
      KEY,
      reply({
        content: [
          { type: 'thinking', thinking: '' },
          { type: 'text', text: 'Omzet ' },
          { type: 'text', text: '{{omzet}}.' },
        ],
        stop_reason: 'end_turn',
        usage: { input_tokens: 900, cache_creation_input_tokens: 50, cache_read_input_tokens: 50, output_tokens: 70 },
      }).impl,
    );
    expect(done).toEqual({ text: 'Omzet {{omzet}}.', tokensIn: 1000, tokensOut: 70, stop: 'end', ran: [] });
    const stop = async (stop_reason: string) =>
      (
        await PROVIDERS.anthropic.complete(
          call,
          KEY,
          reply({ content: [], stop_reason, usage: { input_tokens: 1, output_tokens: 1 } }).impl,
        )
      ).stop;
    expect(await stop('stop_sequence')).toBe('end');
    expect(await stop('max_tokens')).toBe('truncated');
    expect(await stop('refusal')).toBe('refused');
    expect(await stop('pause_turn')).toBe('truncated');
  });
});

describe('openai: Chat Completions', () => {
  it('posts the system prompt first, a completion limit, the temperature, and asks nothing be stored', async () => {
    const fake = reply({ choices: [{ message: { content: 'x' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    await PROVIDERS.openai.complete(call, KEY, fake.impl);
    await PROVIDERS.openai.complete({ ...call, temperature: undefined }, KEY, fake.impl);
    const [first, second] = fake.sent;
    expect(first?.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(first?.init).toMatchObject({ redirect: 'error', headers: { authorization: `Bearer ${KEY}` } });
    expect(first?.body).toEqual({
      model: 'model-x',
      messages: [{ role: 'system', content: 'Jawab singkat.' }, ...call.messages],
      max_completion_tokens: 500,
      temperature: 0.2,
      store: false,
      service_tier: 'default',
    });
    expect(second?.body).not.toHaveProperty('temperature');
  });

  it('reads the answer, the usage with reasoning inside it, and a refusal however it comes', async () => {
    const answer = (choice: unknown) =>
      PROVIDERS.openai.complete(call, KEY, reply({ choices: [choice], usage: { prompt_tokens: 800, completion_tokens: 300 } }).impl);
    expect(await answer({ message: { content: 'Omzet {{omzet}}.', refusal: null }, finish_reason: 'stop' })).toEqual({
      text: 'Omzet {{omzet}}.',
      tokensIn: 800,
      tokensOut: 300,
      stop: 'end',
      ran: [],
    });
    expect((await answer({ message: { content: null, refusal: 'Tidak bisa.' }, finish_reason: 'stop' })).stop).toBe('refused');
    expect((await answer({ message: { content: '' }, finish_reason: 'content_filter' })).stop).toBe('refused');
    expect((await answer({ message: { content: 'Omzet' }, finish_reason: 'length' })).stop).toBe('truncated');
  });
});

describe('gemini: generateContent', () => {
  it('names the model in the path, keeps the key in a header, and sends turns as user and model', async () => {
    const fake = reply({ candidates: [], usageMetadata: { promptTokenCount: 1 } });
    await PROVIDERS.gemini.complete({ ...call, model: 'gemini-3.1-flash-lite' }, KEY, fake.impl);
    const [sent] = fake.sent;
    expect(sent?.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent',
    );
    expect(sent?.url).not.toContain(KEY);
    expect(sent?.init).toMatchObject({ redirect: 'error', headers: { 'x-goog-api-key': KEY } });
    expect(sent?.body).toEqual({
      systemInstruction: { parts: [{ text: 'Jawab singkat.' }] },
      contents: [
        { role: 'user', parts: [{ text: 'Halo?' }] },
        { role: 'model', parts: [{ text: 'Halo.' }] },
        { role: 'user', parts: [{ text: 'Omzet?' }] },
      ],
      generationConfig: { maxOutputTokens: 500, temperature: 0.2 },
    });
  });

  it('leaves thoughts out of the answer but counts them as output, and reads a block or a safety stop as refused', async () => {
    const done = await PROVIDERS.gemini.complete(
      call,
      KEY,
      reply({
        candidates: [
          {
            content: { role: 'model', parts: [{ text: 'menimbang...', thought: true }, { text: 'Omzet {{omzet}}.' }] },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 40, thoughtsTokenCount: 260 },
      }).impl,
    );
    expect(done).toEqual({ text: 'Omzet {{omzet}}.', tokensIn: 700, tokensOut: 300, stop: 'end', ran: [] });
    const blocked = await PROVIDERS.gemini.complete(
      call,
      KEY,
      reply({ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 700 } }).impl,
    );
    expect(blocked).toEqual({ text: '', tokensIn: 700, tokensOut: 0, stop: 'refused', ran: [] });
    const finish = async (finishReason: string) =>
      (
        await PROVIDERS.gemini.complete(
          call,
          KEY,
          reply({ candidates: [{ content: { parts: [] }, finishReason }], usageMetadata: { promptTokenCount: 1 } }).impl,
        )
      ).stop;
    expect(await finish('SAFETY')).toBe('refused');
    expect(await finish('MAX_TOKENS')).toBe('truncated');
  });
});

describe('every vendor', () => {
  it.each(Object.keys(PROVIDERS) as (keyof typeof PROVIDERS)[])(
    '%s: an error status throws VendorHttpError without reading or quoting the body',
    async (vendor) => {
      const failing = (async () =>
        new Response('{"error":{"message":"your prompt was: Omzet?"}}', { status: 429 })) as typeof fetch;
      const error = await PROVIDERS[vendor].complete(call, KEY, failing).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(VendorHttpError);
      expect(error).toMatchObject({ status: 429 });
      expect(String((error as Error).message)).not.toContain('Omzet');
    },
  );

  it.each(Object.keys(PROVIDERS) as (keyof typeof PROVIDERS)[])(
    '%s: an answer that cannot be read is no answer, never an HTTP error',
    async (vendor) => {
      const notJson = (async () => new Response('<html>', { status: 200 })) as typeof fetch;
      const noUsage = (async () => new Response('{}', { status: 200 })) as typeof fetch;
      for (const impl of [notJson, noUsage]) {
        const error = await PROVIDERS[vendor].complete(call, KEY, impl).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(VendorHttpError);
      }
    },
  );
});

describe('review fixes', () => {
  it('counts a null or absent cache field as no tokens, never NaN', async () => {
    const answer = (usage: unknown) =>
      PROVIDERS.anthropic.complete(
        call,
        KEY,
        reply({ content: [{ type: 'text', text: 'x' }], stop_reason: 'end_turn', usage }).impl,
      );
    expect(await answer({ input_tokens: 900, cache_creation_input_tokens: null, cache_read_input_tokens: null, output_tokens: 7 })).toMatchObject({
      tokensIn: 900,
      tokensOut: 7,
    });
    expect(await answer({ input_tokens: 900, cache_read_input_tokens: 20, output_tokens: 7 })).toMatchObject({ tokensIn: 920 });
    // The main counts are still required: with none, the caller counts the most it could have cost.
    await expect(answer({ input_tokens: null, output_tokens: 7 })).rejects.toThrow();
    await expect(answer({ output_tokens: 7 })).rejects.toThrow();
  });

  it('reports where and how a call ran, as words and never as anything else', async () => {
    const anthropic = await PROVIDERS.anthropic.complete(
      call,
      KEY,
      reply({
        content: [{ type: 'text', text: 'x' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1, service_tier: 'standard', inference_geo: 'us', speed: 'fast' },
      }).impl,
    );
    expect(anthropic.ran).toEqual(['service_tier=standard', 'inference_geo=us', 'speed=fast']);
    const openai = await PROVIDERS.openai.complete(
      call,
      KEY,
      reply({
        choices: [{ message: { content: 'x', refusal: null }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        service_tier: 'flex',
      }).impl,
    );
    expect(openai.ran).toEqual(['service_tier=flex']);
    const odd = await PROVIDERS.openai.complete(
      call,
      KEY,
      reply({
        choices: [{ message: { content: 'x', refusal: null }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        service_tier: 'a string that is long and has spaces in it, so it is not a tier name at all',
      }).impl,
    );
    expect(odd.ran).toEqual([]);
  });

  it.each([
    ['ENOTFOUND', {}],
    ['EAI_AGAIN', {}],
    ['ECONNREFUSED', {}],
    ['UND_ERR_CONNECT_TIMEOUT', {}],
    ['ETIMEDOUT', { syscall: 'connect' }],
    ['ECONNRESET', { syscall: 'connect' }],
    ['ERR_TLS_CERT_ALTNAME_INVALID', {}],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', {}],
  ])('knows %s %j happened before anything was sent', async (code, extra) => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code, ...extra }) });
    }) as typeof fetch;
    await expect(PROVIDERS.anthropic.complete(call, KEY, fetchImpl)).rejects.toBeInstanceOf(VendorUnreachableError);
  });

  it.each([
    ['ECONNRESET', {}],
    ['ETIMEDOUT', {}],
    ['UND_ERR_SOCKET', {}],
    ['UND_ERR_HEADERS_TIMEOUT', {}],
  ])('does not know that of %s %j: the vendor may already hold the request', async (code, extra) => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code, ...extra }) });
    }) as typeof fetch;
    const error = await PROVIDERS.anthropic.complete(call, KEY, fetchImpl).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(VendorUnreachableError);
    expect(error).toBeInstanceOf(TypeError);
  });

  it('never treats a timeout or abort as unreachable', async () => {
    const fetchImpl = (async () => {
      throw new DOMException('slow', 'TimeoutError');
    }) as typeof fetch;
    await expect(PROVIDERS.gemini.complete(call, KEY, fetchImpl)).rejects.not.toBeInstanceOf(VendorUnreachableError);
  });
});

const billing = { type: 'error', error: { type: 'billing_error', message: 'x' } };
const tooLow = { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } };

describe('isOutOfCredit', () => {
  it('is true for a 402 billing_error and a 400 saying the balance is too low', () => {
    expect(isOutOfCredit(402, billing)).toBe(true);
    expect(isOutOfCredit(400, tooLow)).toBe(true);
  });
  it('is false for everything else', () => {
    expect(isOutOfCredit(402, { error: { type: 'other' } })).toBe(false);
    expect(isOutOfCredit(400, { error: { type: 'invalid_request_error', message: 'max_tokens too large' } })).toBe(false);
    for (const status of [401, 403, 429, 500, 529]) expect(isOutOfCredit(status, billing)).toBe(false);
    expect(isOutOfCredit(402, null)).toBe(false);
    expect(isOutOfCredit(400, 'credit balance is too low')).toBe(false);
  });
});
