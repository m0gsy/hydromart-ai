import { beforeEach, describe, expect, it, vi } from 'vitest';

import { checkToken, MIN_FILL_MS } from '@/lib/leads/token';

import { GET } from './route';

const SECRET = 's'.repeat(40);
const ENTITY = '33333333-4444-4555-8666-777777777777';
let n = 0;
const get = (headers: Record<string, string> = {}, ip = `10.1.0.${++n}`) => GET(new Request('https://ai.example/api/public/lead-token', { headers: { 'x-forwarded-for': ip, ...headers } }));

beforeEach(() => {
  vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', ENTITY);
  vi.stubEnv('LEAD_FORM_SECRET', SECRET);
  vi.stubEnv('LEAD_FORM_ORIGINS', 'https://hydromart.id');
  vi.stubEnv('AI_WEB_URL', 'https://ai.example');
});

describe('GET /api/public/lead-token', () => {
  it('issues the AI-14 token the leads route checks, never cached', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { token } = (await res.json()) as { token: string };
    expect(checkToken(SECRET, token)).toBe('TOO_FAST');
    expect(checkToken(SECRET, token, Date.now() + MIN_FILL_MS + 1000)).toBe('OK');
  });

  it('answers 503 CLOSED and issues nothing while the form is not configured', async () => {
    vi.stubEnv('LEAD_FORM_SECRET', '');
    const res = await get({ origin: 'https://hydromart.id' });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'CLOSED' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('allows CORS for a listed origin only, by echo', async () => {
    const ok = await get({ origin: 'https://hydromart.id' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://hydromart.id');
    const blocked = await get({ origin: 'https://evil.example' });
    expect(blocked.status).toBe(403);
    expect(blocked.headers.get('access-control-allow-origin')).toBeNull();
    expect(await blocked.text()).not.toContain('token');
  });

  it('serves its own origin and a request without Origin, with no CORS header', async () => {
    for (const headers of [{ origin: 'https://ai.example' }, {}] as Record<string, string>[]) {
      const res = await get(headers);
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('limits one address to 60 tokens an hour', async () => {
    for (let i = 0; i < 60; i++) expect((await get({}, '10.9.9.9')).status).toBe(200);
    const res = await get({}, '10.9.9.9');
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await get({}, '10.9.9.8')).status).toBe(200);
  });
});
