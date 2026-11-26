import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetMachineToken, machineConfigured, machineReader, machineToken, withTokenRetry } from './machine';

const ENV = { HYDROMART_API_URL: 'https://api.example.test', HYDROMART_MACHINE_ID: '00000000-0000-4000-8000-0000000000a1', HYDROMART_MACHINE_SECRET: 's'.repeat(40) };
const TOKEN = 'eyJ.' + 'a'.repeat(60);
const exchange = (expiresIn = 900, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(status === 200 ? { tokenType: 'Bearer', accessToken: TOKEN, expiresIn } : { message: 'no' }), { status }));

describe('the machine account of the AI web', () => {
  beforeEach(() => forgetMachineToken());
  afterEach(() => vi.restoreAllMocks());

  it('is off while either variable is blank or missing', () => {
    expect(machineConfigured(ENV)).toBe(true);
    expect(machineConfigured({ ...ENV, HYDROMART_MACHINE_SECRET: '  ' })).toBe(false);
    expect(machineConfigured({ ...ENV, HYDROMART_MACHINE_ID: undefined })).toBe(false);
    expect(machineConfigured({ ...ENV, HYDROMART_API_URL: undefined })).toBe(false);
  });

  it('exchanges the id and secret the way n8n does, and keeps the token until shortly before it ends', async () => {
    const f = exchange(900);
    expect(await machineToken(ENV, f as never, 1_000)).toBe(TOKEN);
    const [url, init] = f.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('https://api.example.test/auth/api/v1/auth/machine/token');
    expect(JSON.parse(init.body as string)).toEqual({ accountId: ENV.HYDROMART_MACHINE_ID, secret: ENV.HYDROMART_MACHINE_SECRET });
    expect(await machineToken(ENV, f as never, 1_000 + 839_000)).toBe(TOKEN);
    expect(f).toHaveBeenCalledTimes(1);
    expect(await machineToken(ENV, f as never, 1_000 + 841_000)).toBe(TOKEN);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('does nothing while off, and answers null on a refusal or an answer it does not understand, saying nothing of the secret or the token', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const never = exchange();
    expect(await machineToken({ ...ENV, HYDROMART_MACHINE_ID: '' }, never as never)).toBeNull();
    expect(never).not.toHaveBeenCalled();
    expect(await machineToken(ENV, exchange(900, 401) as never)).toBeNull();
    expect(await machineToken(ENV, vi.fn(async () => new Response(JSON.stringify({ accessToken: 'short', expiresIn: 900 }))) as never)).toBeNull();
    expect(await machineToken(ENV, vi.fn(async () => Promise.reject(new Error(`down ${ENV.HYDROMART_MACHINE_SECRET}`))) as never)).toBeNull();
    const said = log.mock.calls.flat().join(' ');
    expect(said).not.toContain(ENV.HYDROMART_MACHINE_SECRET);
    expect(said).not.toContain(TOKEN);
  });

  it('never logs the token it got', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await machineToken(ENV, exchange() as never);
    expect([...log.mock.calls, ...info.mock.calls].flat().join(' ')).not.toContain(TOKEN);
  });

  it('gives a reader of the read API only when it holds a token', async () => {
    expect(await machineReader({ ...ENV, HYDROMART_MACHINE_ID: '' })).toBeNull();
    expect(await machineReader(ENV, exchange() as never)).not.toBeNull();
  });

  it('forgets the kept token on a 401 from the read API and asks once more with a new one', async () => {
    const second = 'eyJ.' + 'b'.repeat(60);
    let tokens = 0;
    const calls: { url: string; auth: string | null }[] = [];
    const base = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/api/v1/auth/machine/token')) return new Response(JSON.stringify({ tokenType: 'Bearer', accessToken: tokens++ === 0 ? TOKEN : second, expiresIn: 900 }));
      const auth = new Headers(init?.headers).get('authorization');
      calls.push({ url, auth });
      return new Response('{}', { status: auth === `Bearer ${second}` ? 200 : 401 });
    });
    expect(await machineToken(ENV, base as never)).toBe(TOKEN);
    const res = await withTokenRetry(ENV, base as never)('https://api.example.test/x', { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(200);
    expect(calls.map((c) => c.auth)).toEqual([`Bearer ${TOKEN}`, `Bearer ${second}`]);
    expect(await machineToken(ENV, base as never)).toBe(second);
  });

  it('keeps the other headers when the caller gave a Headers instance or an array', async () => {
    const seen: (string | null)[][] = [];
    const base = vi.fn(async (input: unknown, init?: RequestInit) => {
      if (String(input).endsWith('/token')) return new Response(JSON.stringify({ tokenType: 'Bearer', accessToken: TOKEN, expiresIn: 900 }));
      const h = new Headers(init?.headers);
      seen.push([h.get('x-a'), h.get('authorization')]);
      return new Response('{}', { status: seen.length === 1 || seen.length === 3 ? 401 : 200 });
    });
    await withTokenRetry(ENV, base as never)('https://api.example.test/x', { headers: new Headers({ 'x-a': '1', authorization: 'Bearer old' }) });
    await withTokenRetry(ENV, base as never)('https://api.example.test/x', { headers: [['x-a', '2'], ['authorization', 'Bearer old']] });
    expect(seen).toEqual([['1', 'Bearer old'], ['1', `Bearer ${TOKEN}`], ['2', 'Bearer old'], ['2', `Bearer ${TOKEN}`]]);
  });

  it('asks only once more, and hands the 401 on when no new token can be had', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const base = vi.fn(async (input: unknown) => (String(input).endsWith('/token') ? new Response('{}', { status: 500 }) : new Response('{}', { status: 401 })));
    const res = await withTokenRetry(ENV, base as never)('https://api.example.test/x', { headers: { authorization: 'Bearer old' } });
    expect(res.status).toBe(401);
  });
});
