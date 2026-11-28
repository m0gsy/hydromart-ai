import { describe, expect, it, vi } from 'vitest';
import { csAccess, displayName, waOn } from './access';

const ME = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const ask = (fetchImpl: typeof fetch) => csAccess('jwt', { apiUrl: 'https://hd.example', fetchImpl });

describe('csAccess', () => {
  it("reads what hydromart-digital says, with the person's own token, once", async () => {
    const f = answer(200, { read: true, reply: false, manage: true, accountId: ME, role: 'DIREKTUR' });
    expect(await ask(f)).toEqual({ kind: 'ok', read: true, reply: false, manage: true, accountId: ME, role: 'DIREKTUR', name: `DIREKTUR ${ME.slice(0, 8)}` });
    expect(f).toHaveBeenCalledOnce();
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe('https://hd.example/depot/api/v1/ai/cs/access');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer jwt');
  });
  it('is none for a 403 and for read false, whatever else is claimed', async () => {
    expect(await ask(answer(403, {}))).toEqual({ kind: 'none' });
    expect(await ask(answer(200, { read: false, reply: true, manage: true, accountId: ME, role: 'X' }))).toEqual({ kind: 'none' });
  });
  it('fails closed on anything it cannot read', async () => {
    for (const f of [answer(500, {}), answer(200, { read: true }), answer(200, { read: true, reply: true, manage: true, accountId: 'nope', role: 'X' }), answer(200, { read: true, reply: true, manage: true, accountId: ME, role: 'bad role' })]) {
      expect(await ask(f)).toEqual({ kind: 'unavailable' });
    }
    expect(await ask(vi.fn(async () => { throw new Error('down'); }) as unknown as typeof fetch)).toEqual({ kind: 'unavailable' });
    expect(await csAccess('jwt', { apiUrl: '' })).toEqual({ kind: 'unavailable' });
  });
  it('writes a name the person can be told apart by, without control characters', () => {
    expect(displayName('HEAD_OFFICE', ME)).toBe(`HEAD OFFICE ${ME.slice(0, 8)}`);
    expect(displayName('X', ME, '  Ani\x00  Putri ')).toBe('Ani Putri');
    expect(displayName('X', ME, 'a'.repeat(200))).toHaveLength(80);
  });
});

describe('waOn', () => {
  it('is on for an enabled number whether or not its keys are complete, and off otherwise', () => {
    expect(waOn({})).toBe(false);
    expect(waOn({ WA2_ENABLED: 'false' })).toBe(false);
    expect(waOn({ WA2_ENABLED: 'true' })).toBe(true);
  });
});
