import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { storeLeads, processLead, afterJobs } = vi.hoisted(() => ({ storeLeads: vi.fn(), processLead: vi.fn(), afterJobs: [] as (() => Promise<void>)[] }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('next/server', () => ({ after: (job: () => Promise<void>) => afterJobs.push(job) }));
vi.mock('@/lib/leads/meta', async (orig) => ({ ...(await orig<typeof import('@/lib/leads/meta')>()), storeLeads, processLead }));
vi.mock('@/lib/http-body', async (orig) => {
  const real = await orig<typeof import('@/lib/http-body')>();
  return { readBody: vi.fn(real.readBody) };
});

import { readBody } from '@/lib/http-body';
import { GET, POST } from './route';

const SECRET = 's3cr3t-app-secret-0000000000000000';
const VERIFY = 'verify-token-0000000000000000000000';
const PAGE = '100200300';
let n = 0;

const sign = (raw: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
const ping = (over: Record<string, unknown> = {}, page = PAGE) =>
  JSON.stringify({ object: 'page', entry: [{ id: page, time: 1, changes: [{ field: 'leadgen', value: { leadgen_id: '9001', page_id: page, form_id: '70001', ad_id: '8001', created_time: 1, ...over } }] }] });
const post = (raw: string, headers: Record<string, string> = {}) =>
  POST(new Request('https://ai.example/api/ingress/meta-leads', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.2.0.${++n}`, 'x-hub-signature-256': sign(raw), ...headers }, body: raw }));
const get = (query: string) => GET(new Request(`https://ai.example/api/ingress/meta-leads?${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  afterJobs.length = 0;
  vi.stubEnv('META_LEADS_ENABLED', 'true');
  vi.stubEnv('META_LEADS_APP_SECRET', SECRET);
  vi.stubEnv('META_LEADS_APP_SECRET_NEXT', '');
  vi.stubEnv('META_LEADS_VERIFY_TOKEN', VERIFY);
  vi.stubEnv('META_LEADS_PAGE_ID', PAGE);
  vi.stubEnv('META_LEADS_PAGE_TOKEN', 'P'.repeat(40));
  vi.stubEnv('META_LEADS_FORM_IDS', '70001=2026-11-28');
  vi.stubEnv('META_LEADS_GRAPH_VERSION', 'v21.0');
  vi.stubEnv('META_LEADS_GRAPH_URL', '');
  vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', '33333333-4444-4555-8666-777777777777');
  storeLeads.mockResolvedValue(['9001']);
  processLead.mockResolvedValue('DONE');
});

describe('while META_LEADS_ENABLED is blank or the key set is incomplete', () => {
  it.each([
    ['blank', { META_LEADS_ENABLED: '' }],
    ['incomplete', { META_LEADS_PAGE_TOKEN: '' }],
    ['form list malformed', { META_LEADS_FORM_IDS: '70001' }],
  ])('answers 404 with no body to GET and POST, reads nothing (%s)', async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const g = await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=123`);
    const p = await post(ping());
    expect([g.status, p.status]).toEqual([404, 404]);
    expect(await g.text()).toBe('');
    expect(readBody).not.toHaveBeenCalled();
    expect(storeLeads).not.toHaveBeenCalled();
  });
});

describe('GET, the subscription handshake', () => {
  it('echoes a numeric challenge for the right token', async () => {
    const r = await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1158201444`);
    expect([r.status, await r.text()]).toEqual([200, '1158201444']);
  });
  it('refuses a wrong token or mode with 403 and a non-numeric challenge with 400', async () => {
    expect((await get(`hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status).toBe(403);
    expect((await get(`hub.mode=unsubscribe&hub.verify_token=${VERIFY}&hub.challenge=1`)).status).toBe(403);
    expect((await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=<x>`)).status).toBe(400);
  });
});

describe('POST, signature test vectors over the raw bytes', () => {
  const raw = ping();
  it('accepts a valid signature, stores the ids, then works the lead after the 200', async () => {
    const r = await post(raw);
    expect(r.status).toBe(200);
    expect(storeLeads).toHaveBeenCalledWith(expect.anything(), expect.anything(), [{ leadgenId: '9001', pageId: PAGE, formId: '70001', adId: '8001' }]);
    expect(processLead).not.toHaveBeenCalled();
    for (const job of afterJobs) await job();
    expect(processLead).toHaveBeenCalledWith(expect.objectContaining({ db: expect.anything() }), '9001');
  });
  it('accepts the rotation secret', async () => {
    vi.stubEnv('META_LEADS_APP_SECRET_NEXT', 'n3xt-app-secret-00000000000000000000');
    expect((await post(raw, { 'x-hub-signature-256': sign(raw, 'n3xt-app-secret-00000000000000000000') })).status).toBe(200);
  });
  it.each([
    ['tampered body', () => ({ 'x-hub-signature-256': sign(raw.replace('9001', '9002')) })],
    ['wrong secret', () => ({ 'x-hub-signature-256': sign(raw, 'other-secret-000000000000000000000000') })],
    ['wrong prefix', () => ({ 'x-hub-signature-256': sign(raw).replace('sha256=', 'sha1=') })],
    ['no prefix', () => ({ 'x-hub-signature-256': sign(raw).replace('sha256=', '') })],
    ['missing header', () => ({ 'x-hub-signature-256': '' })],
  ])('answers 401 and stores nothing: %s', async (_name, headers) => {
    expect((await post(raw, headers())).status).toBe(401);
    expect(storeLeads).not.toHaveBeenCalled();
  });
  it.each([
    ['tampered body', raw.replace('9001', '9002'), sign(raw)],
    ['wrong sha256= prefix', raw, `sha512=${sign(raw).slice(7)}`],
    ['missing header', raw, ''],
    ['wrong-length signature', raw, sign(raw).slice(0, -2)],
    ['uppercase hex', raw, `sha256=${sign(raw).slice(7).toUpperCase()}`],
    ['non-hex signature', raw, `sha256=${'z'.repeat(64)}`],
  ])('signature vector answers 401 and stores nothing: %s', async (_name, body, header) => {
    expect((await post(body, { 'x-hub-signature-256': header })).status).toBe(401);
    expect(storeLeads).not.toHaveBeenCalled();
  });
  it('answers 415 for another content type, 413 for a body over the limit', async () => {
    expect((await post(raw, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post(JSON.stringify({ pad: 'x'.repeat(70_000) }))).status).toBe(413);
  });
  it('answers 200 and stores nothing for a signed body that is not ours, not JSON, or another page', async () => {
    for (const body of ['not json', JSON.stringify({ object: 'whatsapp_business_account' }), ping({}, '555555')]) {
      expect((await post(body)).status).toBe(200);
    }
    expect(storeLeads).not.toHaveBeenCalled();
  });
  it('answers 500 when storage fails, so Meta retries', async () => {
    storeLeads.mockRejectedValueOnce(new Error('db down'));
    expect((await post(raw)).status).toBe(500);
  });
  it('answers 200 for a repeat (nothing new to work)', async () => {
    storeLeads.mockResolvedValueOnce([]);
    expect((await post(raw)).status).toBe(200);
    for (const job of afterJobs) await job();
    expect(processLead).not.toHaveBeenCalled();
  });
  it('limits one address before reading any body', async () => {
    const make = () => new Request('https://ai.example/api/ingress/meta-leads', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' }, body: raw });
    let last = 0;
    for (let i = 0; i < 305; i += 1) last = (await POST(make())).status;
    expect(last).toBe(429);
  });
});
