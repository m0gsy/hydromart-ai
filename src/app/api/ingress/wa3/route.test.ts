import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { receive, processInbound, afterJobs } = vi.hoisted(() => ({ receive: vi.fn(), processInbound: vi.fn(), afterJobs: [] as (() => Promise<void>)[] }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('next/server', () => ({ after: (job: () => Promise<void>) => afterJobs.push(job) }));
vi.mock('@/lib/wa/inbound', () => ({ receive, processInbound }));
vi.mock('@/lib/http-body', async (orig) => {
  const real = await orig<typeof import('@/lib/http-body')>();
  return { readBody: vi.fn(real.readBody) };
});

import { readBody } from '@/lib/http-body';
import { GET, POST } from './route';

const SECRET = 's3cr3t-app-secret-0000000000000000';
const VERIFY = 'verify-token-0000000000000000000000';
const WABA = '100200300';
const PHONE_ID = '555666777';
let n = 0;

const sign = (raw: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
const envelope = (value: Record<string, unknown>, id = WABA) => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id, changes: [{ field: 'messages', value }] }] });
const textValue = { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID }, contacts: [{ wa_id: '6281234567890', profile: { name: 'Budi' } }], messages: [{ id: 'wamid.A', from: '6281234567890', timestamp: '1795000000', type: 'text', text: { body: 'halo' } }] };
const post = (raw: string, headers: Record<string, string> = {}) =>
  POST(new Request('https://ai.example/api/ingress/wa3', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.0.${++n}`, 'x-hub-signature-256': sign(raw), ...headers }, body: raw }));
const get = (query: string) => GET(new Request(`https://ai.example/api/ingress/wa3?${query}`));

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  afterJobs.length = 0;
  vi.stubEnv('WA3_ENABLED', 'true');
  vi.stubEnv('WA3_ACCESS_TOKEN', 'A'.repeat(40));
  vi.stubEnv('WA3_APP_SECRET', SECRET);
  vi.stubEnv('WA3_APP_SECRET_NEXT', '');
  vi.stubEnv('WA3_VERIFY_TOKEN', VERIFY);
  vi.stubEnv('WA3_PHONE_NUMBER_ID', PHONE_ID);
  vi.stubEnv('WA3_WABA_ID', WABA);
  vi.stubEnv('WA3_GRAPH_VERSION', 'v21.0');
  vi.stubEnv('WA3_GRAPH_URL', '');
  vi.stubEnv('WA3_LEGAL_ENTITY_ID', '33333333-4444-4555-8666-777777777777');
  receive.mockResolvedValue(['00000000-0000-4000-8000-000000000001']);
  processInbound.mockResolvedValue('DONE');
});

describe('while WA3_ENABLED is blank or the key set is incomplete', () => {
  it.each([
    ['blank', { WA3_ENABLED: '' }],
    ['incomplete', { WA3_APP_SECRET: '' }],
  ])('answers 404 with no body to GET and POST, reads nothing (%s)', async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const raw = envelope(textValue);
    const g = await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=123`);
    const p = await post(raw);
    expect([g.status, p.status]).toEqual([404, 404]);
    expect(await g.text()).toBe('');
    expect(readBody).not.toHaveBeenCalled();
    expect(receive).not.toHaveBeenCalled();
  });
});

describe('POST while off', () => {
  it('is a 404 with no body and reads nothing', async () => {
    vi.stubEnv('WA3_ENABLED', '');
    const res = await post(envelope(textValue));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('');
    expect(readBody).not.toHaveBeenCalled();
  });
});

describe('GET (the subscription handshake)', () => {
  it('echoes a numeric challenge for the right token', async () => {
    const res = await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1158201444`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('1158201444');
  });
  it('refuses the wrong token or mode (403) and a challenge that is not digits (400)', async () => {
    expect((await get('hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1')).status).toBe(403);
    expect((await get(`hub.mode=unsubscribe&hub.verify_token=${VERIFY}&hub.challenge=1`)).status).toBe(403);
    expect((await get(`hub.verify_token=${VERIFY}&hub.challenge=1`)).status).toBe(403);
    expect((await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=abc`)).status).toBe(400);
  });
});

describe('POST', () => {
  it('stores a signed delivery, answers 200 first, then answers the customer after the response', async () => {
    const res = await post(envelope(textValue));
    expect(res.status).toBe(200);
    expect(receive).toHaveBeenCalledOnce();
    expect(processInbound).not.toHaveBeenCalled();
    for (const job of afterJobs) await job();
    expect(processInbound).toHaveBeenCalledWith(expect.objectContaining({ cfg: expect.objectContaining({ ready: true }) }), '00000000-0000-4000-8000-000000000001');
  });
  it('answers 401 for an unsigned, wrong or re-serialised body, before parsing it', async () => {
    const raw = envelope(textValue);
    expect((await post(raw, { 'x-hub-signature-256': '' })).status).toBe(401);
    expect((await post(raw, { 'x-hub-signature-256': sign(raw, 'x'.repeat(40)) })).status).toBe(401);
    expect((await post(raw, { 'x-hub-signature-256': sign(raw).toUpperCase().replace('SHA256=', 'sha256=') })).status).toBe(401);
    expect((await post(JSON.stringify(JSON.parse(raw), null, 1), { 'x-hub-signature-256': sign(raw) })).status).toBe(401);
    expect(receive).not.toHaveBeenCalled();
  });
  it('accepts a body signed by the next secret during a rotation', async () => {
    vi.stubEnv('WA3_APP_SECRET_NEXT', 'next-app-secret-00000000000000000000');
    const raw = envelope(textValue);
    expect((await post(raw, { 'x-hub-signature-256': sign(raw, 'next-app-secret-00000000000000000000') })).status).toBe(200);
  });
  it('answers 415 and 413 before the signature, and 429 before any body is read', async () => {
    expect((await post(envelope(textValue), { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post('x'.repeat(262_145))).status).toBe(413);
    const ip = { 'x-forwarded-for': '10.9.9.9' };
    const body = envelope(textValue);
    for (let i = 0; i < 600; i += 1) await post(body, ip);
    vi.mocked(readBody).mockClear();
    const refused = await post(body, ip);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(readBody).not.toHaveBeenCalled();
  });
  it('answers 200 for a signed body that is not JSON, not ours, or for another WABA or number', async () => {
    expect((await post('{nope')).status).toBe(200);
    expect((await post(JSON.stringify({ object: 'page' }))).status).toBe(200);
    expect((await post(envelope(textValue, '999'))).status).toBe(200);
    expect((await post(envelope({ ...textValue, metadata: { phone_number_id: '1' } }))).status).toBe(200);
    expect(receive.mock.calls.every(([, , parsed]) => parsed.messages.length === 0)).toBe(true);
  });
  it('answers 500 when storing throws (Meta retries; the dedupe row went with the transaction) and answers nobody', async () => {
    receive.mockRejectedValue(new Error('db down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await post(envelope(textValue));
    expect(res.status).toBe(500);
    expect(afterJobs).toHaveLength(0);
    expect(JSON.stringify(spy.mock.calls)).not.toContain('6281234567890');
    spy.mockRestore();
  });
  it('is not starved by unsigned traffic: 3,000 unsigned posts from other addresses do not use up the global bucket', async () => {
    const raw = envelope(textValue);
    for (let i = 0; i < 3000; i += 1) await post(raw, { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) });
    expect((await post(raw)).status).toBe(200);
  });
  it('sets no-store and never a body', async () => {
    const res = await post(envelope(textValue));
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toBe('');
  });
});

describe('number 3 is its own line', () => {
  it('stays closed on number 2 settings alone (404, nothing read)', async () => {
    for (const k of ['ENABLED', 'ACCESS_TOKEN', 'APP_SECRET', 'VERIFY_TOKEN', 'PHONE_NUMBER_ID', 'WABA_ID', 'GRAPH_VERSION', 'LEGAL_ENTITY_ID']) vi.stubEnv(`WA3_${k}`, '');
    vi.stubEnv('WA2_ENABLED', 'true');
    vi.stubEnv('WA2_APP_SECRET', SECRET);
    const res = await post(envelope(textValue));
    expect(res.status).toBe(404);
    expect(readBody).not.toHaveBeenCalled();
  });
  it('is closed while its entity is number 2 entity (the lines must not share one)', async () => {
    vi.stubEnv('WA2_LEGAL_ENTITY_ID', '33333333-4444-4555-8666-777777777777');
    expect((await post(envelope(textValue))).status).toBe(404);
    expect(receive).not.toHaveBeenCalled();
  });
  it('stores and answers with the SALES line config, so the flow and not the CS menu runs', async () => {
    await post(envelope(textValue));
    expect(receive.mock.calls[0]![1]).toMatchObject({ line: 'SALES', phoneNumberId: PHONE_ID });
    for (const job of afterJobs) await job();
    expect(processInbound.mock.calls[0]![0]).toMatchObject({ cfg: { line: 'SALES' } });
  });
  it('has its own limit buckets: number 2 traffic from one address does not use up number 3', async () => {
    const wa = await import('../wa/route');
    const ip = { 'x-forwarded-for': '10.8.8.8' };
    const raw = envelope(textValue);
    vi.stubEnv('WA2_ENABLED', 'true');
    vi.stubEnv('WA2_APP_SECRET', SECRET);
    vi.stubEnv('WA2_VERIFY_TOKEN', VERIFY);
    vi.stubEnv('WA2_ACCESS_TOKEN', 'A'.repeat(40));
    vi.stubEnv('WA2_PHONE_NUMBER_ID', '123123123');
    vi.stubEnv('WA2_WABA_ID', '200300400');
    vi.stubEnv('WA2_GRAPH_VERSION', 'v21.0');
    vi.stubEnv('WA2_LEGAL_ENTITY_ID', '99999999-4444-4555-8666-777777777777');
    for (let i = 0; i < 601; i += 1) await wa.POST(new Request('https://ai.example/api/ingress/wa', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(raw), ...ip }, body: raw }));
    expect((await post(raw, ip)).status).toBe(200);
  });
});
