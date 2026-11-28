import { beforeEach, describe, expect, it, vi } from 'vitest';

const { acceptQuote, sendAlarm } = vi.hoisted(() => ({ acceptQuote: vi.fn(), sendAlarm: vi.fn(async () => true) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/docs/public', () => ({ acceptQuote }));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));

import { signToken } from '@/lib/docs/link';

import { POST } from './route';

const SECRET = 's'.repeat(40);
const ID = '00000000-0000-4000-8000-000000000001';
let n = 0;
const token = () => signToken(ID, 1, { DOC_LINK_SECRET: SECRET })!;
const post = (body: string, type = 'application/json', ip = `10.1.0.${++n}`) =>
  POST(new Request('https://ai.example/api/public/dok/terima', { method: 'POST', headers: { 'content-type': type, 'x-forwarded-for': ip }, body }));
const json = (over: Record<string, unknown> = {}) => JSON.stringify({ token: token(), name: 'Budi Santoso', last4: '7890', ...over });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('DOC_LINKS_MODE', 'on');
  vi.stubEnv('DOC_LINK_SECRET', SECRET);
  acceptQuote.mockResolvedValue('OK');
});

describe('POST /api/public/dok/terima', () => {
  it('is a 404 page while the links are off', async () => {
    vi.stubEnv('DOC_LINKS_MODE', '');
    const r = await post(json());
    expect(r.status).toBe(404);
    expect(acceptQuote).not.toHaveBeenCalled();
  });
  it('refuses a wrong content type and a body over 4 KB', async () => {
    expect((await post(json(), 'text/plain')).status).toBe(415);
    expect((await post(json({ name: 'x'.repeat(5000) }))).status).toBe(413);
  });
  it('refuses malformed JSON, and answers a bad token with the 404 page', async () => {
    expect((await post('{')).status).toBe(400);
    expect((await post('[]')).status).toBe(400);
    const r = await post(json({ token: 'nope' }));
    expect(r.status).toBe(404);
    expect(acceptQuote).not.toHaveBeenCalled();
  });
  it('answers JSON statuses', async () => {
    expect((await post(json())).status).toBe(200);
    acceptQuote.mockResolvedValueOnce('WRONG');
    expect((await post(json())).status).toBe(422);
    acceptQuote.mockResolvedValueOnce('INVALID');
    expect((await post(json())).status).toBe(422);
    acceptQuote.mockResolvedValueOnce('GONE');
    expect((await post(json())).status).toBe(404);
  });
  it('redirects a page form back to the page, and alarms when a link locks', async () => {
    const t = token();
    acceptQuote.mockResolvedValueOnce('OK');
    const r = await post(new URLSearchParams({ token: t, name: 'Budi Santoso', last4: '7890' }).toString(), 'application/x-www-form-urlencoded');
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe(`/dok/p/${t}?s=ok`);
    acceptQuote.mockResolvedValueOnce('LOCKED');
    const l = await post(new URLSearchParams({ token: t, name: 'Budi Santoso', last4: '0000' }).toString(), 'application/x-www-form-urlencoded');
    expect(l.headers.get('location')).toBe(`/dok/p/${t}?s=salah`);
    expect(sendAlarm).toHaveBeenCalledTimes(1);
  });
  it('limits one address: 30 posts an hour', async () => {
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await post('{', 'application/json', '10.9.9.9')).status;
    expect(last).toBe(429);
  });
});
