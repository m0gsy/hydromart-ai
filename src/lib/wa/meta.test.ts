import { describe, expect, it, vi } from 'vitest';
import { sendToMeta } from './meta';

const cfg = { accessToken: 'TOKEN-ABCDEFGHIJKLMNOPQRSTUV', graphUrl: 'https://graph.example', graphVersion: 'v21.0', phoneNumberId: '555666777' };
const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('sendToMeta', () => {
  it('posts a text to the phone number id with the bearer token and answers the wamid', async () => {
    const f = reply(200, { messages: [{ id: 'wamid.OK' }] });
    expect(await sendToMeta(cfg, { to: '6281234567890', type: 'text', text: 'halo' }, f)).toEqual({ kind: 'sent', wamid: 'wamid.OK' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.example/v21.0/555666777/messages');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${cfg.accessToken}`);
    expect(JSON.parse(init.body as string)).toMatchObject({ messaging_product: 'whatsapp', to: '6281234567890', type: 'text', text: { body: 'halo', preview_url: false } });
  });
  it('posts the approved template by name and language with no parameter', async () => {
    const f = reply(200, { messages: [{ id: 'wamid.T' }] });
    await sendToMeta(cfg, { to: '6281234567890', type: 'template', template: 'cs_lanjutan' }, f);
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toMatchObject({ type: 'template', template: { name: 'cs_lanjutan', language: { code: 'id' } } });
  });
  it.each([
    [400, { error: { code: 131026 } }, { kind: 'permanent', code: '131026' }],
    [400, { error: { code: 132001 } }, { kind: 'permanent', code: '132001' }],
    [400, {}, { kind: 'permanent', code: 'HTTP_400' }],
    [404, null, { kind: 'permanent', code: 'HTTP_404' }],
    [429, { error: { code: 130429 } }, { kind: 'retry', why: 'HTTP_429' }],
    [500, null, { kind: 'retry', why: 'HTTP_500' }],
    [503, null, { kind: 'retry', why: 'HTTP_503' }],
    [401, { error: { code: 190 } }, { kind: 'retry', why: 'HTTP_401' }],
    [200, { messages: [] }, { kind: 'retry', why: 'ANSWER' }],
  ])('HTTP %i %j is %j', async (status, body, expected) => {
    expect(await sendToMeta(cfg, { to: '62', type: 'text', text: 'x' }, reply(status, body))).toEqual(expected);
  });
  it('treats a network error and a timeout as a retry, naming the error only, and never logs the token, number or text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const out = await sendToMeta(cfg, { to: '6281234567890', type: 'text', text: 'rahasia' }, vi.fn(async () => Promise.reject(Object.assign(new Error('connect to 6281234567890 TOKEN-ABCDEFGHIJKLMNOPQRSTUV failed'), { name: 'TimeoutError' }))));
    expect(out).toEqual({ kind: 'retry', why: 'TimeoutError' });
    expect(JSON.stringify([log.mock.calls, out])).not.toMatch(/TOKEN-ABC|6281234567890|rahasia/);
    log.mockRestore();
  });
});
