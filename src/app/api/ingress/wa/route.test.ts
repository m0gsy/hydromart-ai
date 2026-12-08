import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  POST(new Request('https://ai.example/api/ingress/wa', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.0.${++n}`, 'x-hub-signature-256': sign(raw), ...headers }, body: raw }));
const get = (query: string) => GET(new Request(`https://ai.example/api/ingress/wa?${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  afterJobs.length = 0;
  vi.stubEnv('WA2_ENABLED', 'true');
  vi.stubEnv('WA2_ACCESS_TOKEN', 'A'.repeat(40));
  vi.stubEnv('WA2_APP_SECRET', SECRET);
  vi.stubEnv('WA2_APP_SECRET_NEXT', '');
  vi.stubEnv('WA2_VERIFY_TOKEN', VERIFY);
  vi.stubEnv('WA2_PHONE_NUMBER_ID', PHONE_ID);
  vi.stubEnv('WA2_WABA_ID', WABA);
  vi.stubEnv('WA2_GRAPH_VERSION', 'v21.0');
  vi.stubEnv('WA2_GRAPH_URL', '');
  vi.stubEnv('WA2_LEGAL_ENTITY_ID', '33333333-4444-4555-8666-777777777777');
  receive.mockResolvedValue(['00000000-0000-4000-8000-000000000001']);
  processInbound.mockResolvedValue('DONE');
});

describe('while WA2_ENABLED is blank or the key set is incomplete', () => {
  it.each([
    ['blank', { WA2_ENABLED: '' }],
    ['incomplete', { WA2_APP_SECRET: '' }],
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
    vi.stubEnv('WA2_ENABLED', '');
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
    vi.stubEnv('WA2_APP_SECRET_NEXT', 'next-app-secret-00000000000000000000');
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

describe('POST on a number shared with HD (WA2_HD_FORWARD_URL)', () => {
  const HD = 'https://hd.example/crm/api/v1/whatsapp/webhook';
  let fetchMock: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubEnv('WA2_HD_FORWARD_URL', HD);
  });
  afterEach(() => fetchMock.mockRestore());

  it('forwards the exact raw bytes with Meta\'s own signature header, redirects refused', async () => {
    const raw = `${envelope(textValue)}\n `; // odd whitespace: bytes must survive untouched
    const sig = sign(raw);
    expect((await post(raw, { 'x-hub-signature-256': sig })).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(HD);
    expect(Buffer.from(init.body as Uint8Array).toString('utf8')).toBe(raw);
    expect(init.headers).toEqual({ 'content-type': 'application/json', 'x-hub-signature-256': sig });
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
  it('forwards a template-status body (WABA-level) and a status-only body too', async () => {
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'message_template_status_update', value: { event: 'APPROVED', message_template_name: 't', message_template_language: 'id', message_template_id: 1 } }] }] });
    expect((await post(raw)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it('forwards nothing while the env is blank', async () => {
    vi.stubEnv('WA2_HD_FORWARD_URL', '');
    expect((await post(envelope(textValue))).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('does not forward a body that is not ours, not JSON, or badly signed', async () => {
    await post(envelope(textValue, '999'));
    await post(envelope({ ...textValue, metadata: { phone_number_id: '1' } }));
    await post('{nope');
    await post(JSON.stringify({ object: 'page' }));
    expect((await post(envelope(textValue), { 'x-hub-signature-256': sign(envelope(textValue), 'x'.repeat(40)) })).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('a bad WA2_HD_FORWARD_URL makes the line not ready: 404, nothing forwarded', async () => {
    vi.stubEnv('WA2_HD_FORWARD_URL', 'http://hd.example/x');
    expect((await post(envelope(textValue))).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([
    ['non-2xx', () => fetchMock.mockResolvedValue(new Response(null, { status: 503 }))],
    ['network error', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
    ['timeout', () => fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'))],
  ])('answers 500 when the forward fails (%s), logs no body or number, and the retry once HD is back is forwarded without answering twice', async (_name, fail) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fail();
    const raw = envelope(textValue);
    // first delivery: stored (new id), forward fails
    expect((await post(raw)).status).toBe(500);
    expect(receive).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/6281234567890|halo/);
    // the first delivery's answers still run although the route said 500
    for (const job of afterJobs) await job();
    expect(processInbound).toHaveBeenCalledOnce();
    afterJobs.length = 0;
    // Meta's retry: receive() dedupes (no new ids), HD is back
    receive.mockResolvedValue([]);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    expect((await post(raw)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledOnce();
    for (const job of afterJobs) await job();
    // the message is answered exactly once across both deliveries
    expect(processInbound).toHaveBeenCalledOnce();
    spy.mockRestore();
  });
});
