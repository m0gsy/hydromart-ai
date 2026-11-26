import { describe, expect, it, vi } from 'vitest';
import { crmAccess } from './access';

const E = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
const entities = [{ id: E.toUpperCase(), name: 'PT Indowater' }];
const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const ask = (fetchImpl: typeof fetch) => crmAccess('tok', { apiUrl: 'https://api.example.test', fetchImpl });

describe('crmAccess', () => {
  it('sends the token to the access route, once', async () => {
    const fetchImpl = answer(200, { full: true, settings: false, legalEntities: entities });
    await ask(fetchImpl as unknown as typeof fetch);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('https://api.example.test/depot/api/v1/ai/crm/access');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reads full, aggregate and none', async () => {
    expect(await ask(answer(200, { full: true, settings: true, legalEntities: entities }) as never)).toEqual({
      kind: 'full',
      settings: true,
      legalEntities: [{ id: E, name: 'PT Indowater' }],
    });
    expect(await ask(answer(200, { full: false, settings: false, legalEntities: entities }) as never)).toEqual({
      kind: 'aggregate',
      legalEntities: [{ id: E, name: 'PT Indowater' }],
    });
    expect(await ask(answer(403, {}) as never)).toEqual({ kind: 'none', reason: 'no-capability' });
  });

  it('says none, with its own reason, when there is no legal entity, and fails closed on any malformed entry', async () => {
    for (const full of [true, false]) {
      expect(await ask(answer(200, { full, settings: false, legalEntities: [] }) as never)).toEqual({ kind: 'none', reason: 'no-legal-entity' });
    }
    const long = { id: E, name: 'x'.repeat(121) };
    const fine = { id: '4f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b91', name: 'x'.repeat(120) };
    for (const bad of [long, { id: E }, { id: E, name: 5 }, { id: 'nope', name: 'x' }, null]) {
      expect(await ask(answer(200, { full: false, legalEntities: [fine, bad] }) as never)).toEqual({ kind: 'unavailable' });
    }
    expect(await ask(answer(200, { full: false, legalEntities: [fine] }) as never)).toMatchObject({ kind: 'aggregate' });
  });

  it('keeps a path prefix of the API address', async () => {
    for (const apiUrl of ['https://api.example.test/prefix', 'https://api.example.test/prefix/']) {
      const fetchImpl = answer(403, {});
      await crmAccess('t', { apiUrl, fetchImpl: fetchImpl as never });
      expect((fetchImpl.mock.calls[0] as unknown as [URL])[0].href).toBe('https://api.example.test/prefix/depot/api/v1/ai/crm/access');
    }
  });

  it('fails closed on 4xx, 5xx, a network error, a timeout and a body it does not understand', async () => {
    for (const status of [400, 401, 404, 429, 500, 503]) {
      expect(await ask(answer(status, {}) as never)).toEqual({ kind: 'unavailable' });
    }
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await ask(fetchImpl as never)).toEqual({ kind: 'unavailable' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const slow = (_u: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    expect(await crmAccess('t', { apiUrl: 'https://api.example.test', fetchImpl: slow as never, timeoutMs: 10 })).toEqual({
      kind: 'unavailable',
    });
    for (const body of [
      'not json',
      {},
      { full: 'yes', legalEntities: [] },
      { full: true, legalEntities: entities },
      { full: false, legalEntities: 'all' },
      { full: false, legalEntities: [{ id: 'nope', name: 'x' }] },
      { full: false, legalEntities: [{ id: E }] },
    ]) {
      expect(await ask(answer(200, body) as never)).toEqual({ kind: 'unavailable' });
    }
  });

  it('is unavailable with no API address', async () => {
    const fetchImpl = vi.fn();
    expect(await crmAccess('t', { apiUrl: '', fetchImpl: fetchImpl as never })).toEqual({ kind: 'unavailable' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
