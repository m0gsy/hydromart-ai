import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FORM_CONSENT_VERSION } from '@/lib/leads/consent-text';
import { issueToken } from '@/lib/leads/token';

const { createIntake, count, sendAlarm } = vi.hoisted(() => ({ createIntake: vi.fn(), count: vi.fn(), sendAlarm: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (tx: unknown) => unknown) => work({ prospect: { count } }) }));
vi.mock('@/lib/leads/intake', () => ({ createIntake }));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));
vi.mock('next/server', () => ({ after: () => undefined }));

import { OPTIONS, POST } from './route';

const SECRET = 's'.repeat(40);
const ENTITY = '33333333-4444-4555-8666-777777777777';
let n = 0;
const fresh = () => issueToken(SECRET, Date.now() - 10_000);
const lead = (over: Record<string, unknown> = {}) => ({
  fullName: 'Budi Santoso',
  phone: '081234567890',
  city: 'Bekasi',
  province: 'Jawa Barat',
  consent: true,
  consentVersion: FORM_CONSENT_VERSION,
  formToken: fresh(),
  ...over,
});
const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request('https://ai.example/api/public/leads', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++n}`, ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', ENTITY);
  vi.stubEnv('LEAD_FORM_SECRET', SECRET);
  vi.stubEnv('LEAD_FORM_ORIGINS', 'https://hydromart.id');
  vi.stubEnv('AI_WEB_URL', 'https://ai.example');
  createIntake.mockResolvedValue({ status: 'created', eventId: 'ai-lead:x' });
  count.mockResolvedValue(0);
});

describe('POST /api/public/leads', () => {
  it('is closed (503) until configured', async () => {
    vi.stubEnv('LEAD_FORM_SECRET', '');
    const res = await post(lead());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'CLOSED' });
  });
  it('answers 415, 413 and 400 for the wrong type, a big body and not JSON', async () => {
    expect((await post(lead(), { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post({ ...lead(), pad: 'x'.repeat(9000) })).status).toBe(413);
    expect((await post('{nope')).status).toBe(400);
    expect((await post('[1]')).status).toBe(400);
  });
  it('refuses a foreign Origin and answers a listed one with its own CORS header', async () => {
    expect((await post(lead(), { origin: 'https://evil.example' })).status).toBe(403);
    const ok = await post(lead(), { origin: 'https://hydromart.id' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://hydromart.id');
    expect((await post(lead(), { origin: 'https://ai.example' })).headers.get('access-control-allow-origin')).toBeNull();
  });
  it('answers the preflight only for a listed origin', async () => {
    const pre = (origin: string) => OPTIONS(new Request('https://ai.example/api/public/leads', { method: 'OPTIONS', headers: { origin } }));
    expect((await pre('https://hydromart.id')).status).toBe(204);
    expect((await pre('https://evil.example')).status).toBe(403);
  });
  it('limits one IP to 5 valid posts an hour (429 with Retry-After)', async () => {
    const same = { 'x-forwarded-for': '9.9.9.9' };
    for (let i = 0; i < 5; i++) expect((await post(lead(), same)).status).toBe(200);
    const sixth = await post(lead(), same);
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThan(0);
  });
  it('counts junk against the address before reading it: the 31st request in an hour is 429 even when every one was refused', async () => {
    const same = { 'x-forwarded-for': '8.8.8.8', 'content-type': 'text/plain' };
    for (let i = 0; i < 30; i++) expect((await post('x', same)).status).toBe(415);
    expect((await post(lead(), { 'x-forwarded-for': '8.8.8.8' })).status).toBe(429);
  });
  it('answers a filled honeypot 200 and writes nothing', async () => {
    const res = await post(lead({ kantor_url: 'http://spam' }));
    expect(res.status).toBe(200);
    expect(createIntake).not.toHaveBeenCalled();
  });
  it('refuses a tampered token (400), a too fast one (422) and an expired one (410)', async () => {
    expect((await post(lead({ formToken: 'abc' }))).status).toBe(400);
    expect((await post(lead({ formToken: issueToken(SECRET, Date.now()) }))).status).toBe(422);
    const old = await post(lead({ formToken: issueToken(SECRET, Date.now() - 3 * 3_600_000) }));
    expect(old.status).toBe(410);
    expect(createIntake).not.toHaveBeenCalled();
  });
  it('answers 400 with a message for each wrong field, and echoes nothing back', async () => {
    const res = await post(lead({ phone: '123', consent: false, fullName: 'Rahasia@x.id' }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; errors: Record<string, string> };
    expect(body.code).toBe('INVALID');
    expect(Object.keys(body.errors).sort()).toEqual(['consent', 'fullName', 'phone']);
    expect(JSON.stringify(body)).not.toContain('Rahasia');
  });
  it('takes a new lead and a repeat the same way: 200 {status: ok}, no-store', async () => {
    const first = await post(lead());
    expect(await first.json()).toEqual({ status: 'ok' });
    expect(first.headers.get('cache-control')).toBe('no-store');
    createIntake.mockResolvedValue({ status: 'repeat' });
    const again = await post(lead());
    expect([again.status, await again.json()]).toEqual([200, { status: 'ok' }]);
    expect(createIntake).toHaveBeenCalledWith(expect.anything(), ENTITY, expect.objectContaining({ phone: '+6281234567890' }));
  });
  it('stops at 200 new leads a day with 503 BUSY and one alarm an hour', async () => {
    count.mockResolvedValue(200);
    expect((await post(lead())).status).toBe(503);
    expect((await post(lead())).status).toBe(503);
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    expect(createIntake).not.toHaveBeenCalled();
  });
  it('answers 503 RETRY without leaking the error', async () => {
    createIntake.mockRejectedValue(new Error('password=hunter2 refused'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await post(lead());
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('hunter2');
    expect(err.mock.calls.flat().join(' ')).not.toContain('hunter2');
    err.mockRestore();
  });
});
