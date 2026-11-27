import { describe, expect, it, vi } from 'vitest';
import { FORM_QUEUE_ACCOUNT } from '@/lib/leads/queue';
import { picCandidates, picName } from './pics';

const A = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
const B = '4f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b91';
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const ask = (fetchImpl: unknown, apiUrl = 'https://api.example.test') => picCandidates('tok', { apiUrl, fetchImpl: fetchImpl as typeof fetch });

describe('picCandidates', () => {
  it('asks the pic-candidates route once with the person token, keeping a path prefix', async () => {
    const f = answer(200, { people: [] });
    await ask(f, 'https://api.example.test/prefix/');
    const [url, init] = f.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('https://api.example.test/prefix/auth/api/v1/ai/crm/pic-candidates');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('reads the people, lowercases ids and drops a malformed entry alone', async () => {
    const people = [{ id: A.toUpperCase(), fullName: ' Sari ' }, { id: 'x', fullName: 'Bad id' }, { id: B }, { id: B, fullName: 7 }, null, { id: B, fullName: 'y'.repeat(121) }, { id: B, fullName: 'Budi' }];
    expect(await ask(answer(200, { people }))).toEqual([{ id: A, fullName: 'Sari' }, { id: B, fullName: 'Budi' }]);
  });

  it('keeps at most 500', async () => {
    const people = Array.from({ length: 600 }, (_, i) => ({ id: `${String(i).padStart(8, '0')}-5b7d-4e8a-9c21-7d4e5f6a8b90`, fullName: `P ${i}` }));
    expect(await ask(answer(200, { people }))).toHaveLength(500);
  });

  it('fails soft to an empty list on 4xx, 5xx, a bad body, a network error, a timeout and no address', async () => {
    for (const status of [400, 401, 403, 404, 500, 503]) expect(await ask(answer(status, { people: [{ id: A, fullName: 'x' }] }))).toEqual([]);
    for (const body of ['not json', {}, { people: 'all' }, []]) expect(await ask(answer(200, body))).toEqual([]);
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await ask(down)).toEqual([]);
    expect(down).toHaveBeenCalledTimes(1);
    const slow = (_u: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    expect(await picCandidates('t', { apiUrl: 'https://api.example.test', fetchImpl: slow as never, timeoutMs: 10 })).toEqual([]);
    expect(await picCandidates('t', { apiUrl: '' })).toEqual([]);
  });
});

describe('picName', () => {
  const people = [{ id: A, fullName: 'Sari' }];
  it('says Anda for the caller, the name for a listed person, a short id for anyone else', () => {
    expect(picName(people, A, A)).toBe('Anda');
    expect(picName(people, A, B)).toBe('Sari');
    expect(picName(people, B, A)).toBe(B.slice(0, 8));
    expect(picName([], A)).toBe(A.slice(0, 8));
  });
});

describe('the form queue (AI-14)', () => {
  it('is shown by its name, never as Anda or a short id', () => {
    expect(picName([], FORM_QUEUE_ACCOUNT, A)).toBe('Antrean formulir');
    expect(picName([], FORM_QUEUE_ACCOUNT, FORM_QUEUE_ACCOUNT)).toBe('Antrean formulir');
  });
});
