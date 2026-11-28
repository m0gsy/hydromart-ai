import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ $executeRaw: vi.fn(async () => 1) }));
vi.mock('@/lib/db', () => ({ prisma: db }));
const data = vi.hoisted(() => ({ loadSitemap: vi.fn(async () => [{ slug: 'beranda', lastmod: null }]) }));
vi.mock('./data', () => data);

import { POST } from '@/app/situs/%5Fhit/route';

let n = 0;
const post = (body: unknown, headers: Record<string, string> = {}, ip = `10.2.0.${++n}`) =>
  POST(
    new Request('https://staging.example/situs/_hit', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://staging.example', host: 'staging.example', 'x-forwarded-for': ip, ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('SITE_MODE', 'preview');
});

describe('POST /situs/_hit', () => {
  it('counts a page view by upsert in the WIB day and answers 204, no cookie', async () => {
    const res = await post({ p: 'peluang', k: 'VIEW' });
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, day, path, kind] = db.$executeRaw.mock.calls[0] as unknown as [string[], string, string, string];
    expect(strings.join('?')).toContain('ON CONFLICT (day, path, kind, referrer_host, device) DO UPDATE SET hits = site_daily_hits.hits + 1');
    expect([day, path, kind]).toEqual([expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), '/peluang', 'VIEW']);
    expect((await post({ p: 'beranda', k: 'WA_CLICK' })).status).toBe(204);
    expect((await post({ p: 'konsultasi', k: 'FORM_SENT' })).status).toBe(204);
    expect((db.$executeRaw.mock.calls[1] as unknown[])[2]).toBe('/');
  });

  it('is a 404 while SITE_MODE is blank, and writes nothing', async () => {
    vi.stubEnv('SITE_MODE', '');
    expect((await post({ p: 'faq', k: 'VIEW' })).status).toBe(404);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it('refuses another origin, a missing Origin, a wrong type and a body over 1 KB', async () => {
    expect((await post({ p: 'faq', k: 'VIEW' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ p: 'faq', k: 'VIEW' }, { origin: '' })).status).toBe(403);
    expect((await post({ p: 'faq', k: 'VIEW', x: 'x'.repeat(1100) })).status).toBe(413);
    expect((await post({ p: 'faq', k: 'VIEW' }, { 'content-type': 'text/plain' })).status).toBe(415);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it('writes no row for an unknown page, an unknown kind or junk', async () => {
    for (const body of [{ p: '../etc', k: 'VIEW' }, { p: 'tidak-ada', k: 'VIEW' }, { p: 'faq', k: 'MYSTERY' }, { p: 'faq' }, { k: 'VIEW' }, '{nope', '[]', 'null']) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it('on the live site counts only pages that have a live version', async () => {
    vi.stubEnv('SITE_MODE', 'live');
    expect((await post({ p: 'faq', k: 'VIEW' })).status).toBe(400);
    expect((await post({ p: 'beranda', k: 'VIEW' })).status).toBe(204);
    expect(data.loadSitemap).toHaveBeenCalledWith('live');
  });

  it('holds 60 a minute per address', async () => {
    for (let i = 0; i < 60; i++) expect((await post({ p: 'faq', k: 'VIEW' }, {}, '10.8.8.8')).status).toBe(204);
    expect((await post({ p: 'faq', k: 'VIEW' }, {}, '10.8.8.8')).status).toBe(429);
    expect((await post({ p: 'faq', k: 'VIEW' }, {}, '10.8.8.7')).status).toBe(204);
  });

  it('answers 503 when the count cannot be written', async () => {
    db.$executeRaw.mockRejectedValueOnce(new Error('down'));
    expect((await post({ p: 'faq', k: 'VIEW' })).status).toBe(503);
  });
});
