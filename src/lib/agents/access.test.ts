import { describe, expect, it, vi } from 'vitest';
import { teamAccess } from './access';

const answer = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const ask = (fetchImpl: unknown) => teamAccess('tok', { apiUrl: 'https://api.example.test', fetchImpl: fetchImpl as typeof fetch });

describe('teamAccess', () => {
  it('asks the access route with the token, once', async () => {
    const f = answer(200, { read: true, manage: false, stop: true, role: 'HEAD_OFFICE' });
    expect(await ask(f)).toEqual({ kind: 'ok', read: true, manage: false, stop: true, role: 'HEAD_OFFICE' });
    const [url, init] = f.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('https://api.example.test/depot/api/v1/ai/team/access');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('is none on 403 and when read is false, whatever else is claimed', async () => {
    expect(await ask(answer(403, {}))).toEqual({ kind: 'none' });
    expect(await ask(answer(200, { read: false, manage: true, stop: true, role: 'X' }))).toEqual({ kind: 'none' });
  });

  it.each([
    ['a server error', answer(500, {})],
    ['an answer that is not JSON', answer(200, 'nope')],
    ['a missing field', answer(200, { read: true, manage: false, role: 'DIREKTUR' })],
    ['a role that is not a key', answer(200, { read: true, manage: false, stop: false, role: 'a b' })],
    ['no answer at all', vi.fn(async () => Promise.reject(new Error('down')))],
  ])('is unavailable on %s: fail closed', async (_n, f) => {
    expect(await ask(f)).toEqual({ kind: 'unavailable' });
  });

  it('is unavailable with no address configured', async () => {
    const saved = process.env.HYDROMART_API_URL;
    delete process.env.HYDROMART_API_URL;
    expect(await teamAccess('tok')).toEqual({ kind: 'unavailable' });
    if (saved !== undefined) process.env.HYDROMART_API_URL = saved;
  });
});
