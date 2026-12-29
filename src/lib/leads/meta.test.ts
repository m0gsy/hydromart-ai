import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createIntake, sendAlarm } = vi.hoisted(() => ({ createIntake: vi.fn(), sendAlarm: vi.fn() }));
vi.mock('./intake', () => ({ createIntake }));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: async (db: { tx: unknown }, _e: unknown, work: (tx: unknown) => unknown) => work(db.tx) }));

import { LEADADS_CONSENT_TEXT, LEADADS_CONSENT_VERSION } from './consent-text';
import { fetchLead, mapLead, parseLeadgen, processLead } from './meta';
import { formAllowed, metaLeadsConfig } from './meta-config';

const ENTITY = '33333333-4444-4555-8666-777777777777';
const env = {
  META_LEADS_ENABLED: 'true',
  META_LEADS_APP_SECRET: 's3cr3t-app-secret-0000000000000000',
  META_LEADS_VERIFY_TOKEN: 'verify-token-0000000000000000000000',
  META_LEADS_PAGE_ID: '100200300',
  META_LEADS_PAGE_TOKEN: 'P'.repeat(40),
  META_LEADS_FORM_IDS: `70001=${LEADADS_CONSENT_VERSION}, 70002=2020-01-01`,
  META_LEADS_GRAPH_VERSION: 'v21.0',
  LEAD_FORM_LEGAL_ENTITY_ID: ENTITY.toUpperCase(),
};
const ready = (over: Record<string, string> = {}) => {
  const c = metaLeadsConfig({ ...env, ...over });
  if (!c.ready) throw new Error(`not ready: ${c.missing.join()}`);
  return c;
};

describe('the pinned disclaimer', () => {
  it('is pinned to its version: change the words, bump the version, then update this hash', () => {
    expect(createHash('sha256').update(LEADADS_CONSENT_TEXT).digest('hex')).toBe('4adaba3e4e92de5604bcc524082524cc79c9b51fa861bdb4252226865b5c1aef');
    expect(LEADADS_CONSENT_VERSION).toBe('2026-11-28');
    expect(LEADADS_CONSENT_TEXT).not.toMatch(/whatsapp/i);
  });
});

describe('metaLeadsConfig', () => {
  it('is off when blank, not ready (names only) when a key is missing or malformed', () => {
    expect(metaLeadsConfig({})).toEqual({ ready: false, enabled: false, missing: [] });
    const r = metaLeadsConfig({ ...env, META_LEADS_PAGE_TOKEN: '', META_LEADS_FORM_IDS: '70001' });
    expect(r).toEqual({ ready: false, enabled: true, missing: ['META_LEADS_PAGE_TOKEN', 'META_LEADS_FORM_IDS'] });
  });
  it('takes the lead form entity (lowercased), is not ready while it is blank or not a UUID, and allows a rotation secret', () => {
    expect(ready().legalEntityId).toBe(ENTITY);
    expect(metaLeadsConfig({ ...env, LEAD_FORM_LEGAL_ENTITY_ID: '' })).toMatchObject({ ready: false, missing: ['LEAD_FORM_LEGAL_ENTITY_ID'] });
    expect(metaLeadsConfig({ ...env, LEAD_FORM_LEGAL_ENTITY_ID: 'nope' })).toMatchObject({ ready: false, missing: ['LEAD_FORM_LEGAL_ENTITY_ID'] });
    expect(ready({ META_LEADS_APP_SECRET_NEXT: 'n3xt-app-secret-00000000000000000000' }).appSecrets).toHaveLength(2);
  });
  it('takes a graph URL only as https (http only outside production)', () => {
    expect(ready({ META_LEADS_GRAPH_URL: 'https://mock.example/x' }).graphUrl).toBe('https://mock.example');
    expect(metaLeadsConfig({ ...env, META_LEADS_GRAPH_URL: 'http://mock.example', NODE_ENV: 'production' }).ready).toBe(false);
    expect(ready({ META_LEADS_GRAPH_URL: 'http://mock.example' }).graphUrl).toBe('http://mock.example');
    expect(metaLeadsConfig({ ...env, META_LEADS_GRAPH_URL: 'ftp://x' }).ready).toBe(false);
  });
  it('allows a form only while its confirmed version equals the pinned one', () => {
    const c = ready();
    expect([formAllowed(c, '70001'), formAllowed(c, '70002'), formAllowed(c, '70003')]).toEqual([true, false, false]);
  });
});

describe('parseLeadgen', () => {
  const body = (value: object, field = 'leadgen', object = 'page') => ({ object, entry: [{ changes: [{ field, value }] }] });
  it('keeps ids of our page only', () => {
    expect(parseLeadgen(body({ leadgen_id: 9001, page_id: '100200300', form_id: '70001', ad_id: '8001' }), '100200300')).toEqual([{ leadgenId: '9001', pageId: '100200300', formId: '70001', adId: '8001' }]);
    expect(parseLeadgen(body({ leadgen_id: '9001', page_id: '100200300', form_id: '70001' }), '100200300')[0]!.adId).toBeNull();
  });
  it('ignores another page, field, object, or a malformed id', () => {
    expect(parseLeadgen(body({ leadgen_id: '1', page_id: '5', form_id: '2' }), '100200300')).toEqual([]);
    expect(parseLeadgen(body({ leadgen_id: '1', page_id: '100200300', form_id: '2' }, 'feed'), '100200300')).toEqual([]);
    expect(parseLeadgen(body({ leadgen_id: '1', page_id: '100200300', form_id: '2' }, 'leadgen', 'user'), '100200300')).toEqual([]);
    expect(parseLeadgen(body({ leadgen_id: '1/../x', page_id: '100200300', form_id: '2' }), '100200300')).toEqual([]);
    expect(parseLeadgen(null, '1')).toEqual([]);
    expect(parseLeadgen({ object: 'page', entry: 'x' }, '1')).toEqual([]);
  });
});

describe('mapLead', () => {
  const ok = { full_name: 'Budi Santoso', phone_number: '+6281234567890', city: 'Bekasi', province: 'Jawa Barat', capital: 'R100_250M', location: 'OWNED', start_plan: 'SOON' };
  it('maps the question keys into the form input', () => {
    const r = mapLead(ok, 'Promo Waralaba 2026', '70001');
    expect(r.ok && r.input).toMatchObject({ fullName: 'Budi Santoso', phone: '+6281234567890', city: 'Bekasi', province: 'Jawa Barat', src: 'promo-waralaba-2026' });
  });
  it('sends an unknown enum answer to UNKNOWN / UNDECIDED and an odd campaign name to meta-<form>', () => {
    const r = mapLead({ ...ok, capital: 'banyak', location: '?', start_plan: '', province: 'http://x.co' }, '!!!', '70001');
    expect(r.ok && r.input).toMatchObject({ capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', province: '', src: 'meta-70001' });
  });
  it.each([
    [{ ...ok, phone_number: '12345' }, 'PHONE_INVALID'],
    [{ ...ok, full_name: 'x' }, 'NAME_INVALID'],
    [{ ...ok, full_name: 'see http://evil.example' }, 'NAME_INVALID'],
    [{ ...ok, city: '' }, 'CITY_INVALID'],
    [{ ...ok, city: 'a.com' }, 'CITY_INVALID'],
  ])('rejects with a code, not a value: %#', (fields, reason) => {
    expect(mapLead(fields, null, '70001')).toEqual({ ok: false, reason });
  });
});

describe('fetchLead', () => {
  const cfg = { pageToken: 'PAGE-TOKEN-SECRET', graphUrl: 'https://graph.example', graphVersion: 'v21.0' };
  const answer = (status: number, json?: unknown) => vi.fn(async () => new Response(json === undefined ? null : JSON.stringify(json), { status }));
  it('sends the page token in a header only, does not follow redirects, and reads field_data', async () => {
    const f = answer(200, { campaign_name: 'C1', form_id: '70001', field_data: [{ name: 'Full_Name', values: [' Budi '] }, { name: 'city', values: ['Bekasi'] }, { name: 'x', values: [] }] });
    const r = await fetchLead(cfg, '9001', f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, fields: { full_name: 'Budi', city: 'Bekasi' }, campaign: 'C1', formId: '70001' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.example/v21.0/9001?fields=field_data,campaign_name,form_id');
    expect(url).not.toContain('PAGE-TOKEN');
    expect(init).toMatchObject({ redirect: 'manual', headers: { authorization: 'Bearer PAGE-TOKEN-SECRET' } });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
  it.each([
    [401, 'auth'], [403, 'auth'], [429, 'retry'], [500, 'retry'], [302, 'retry'], [400, 'permanent'], [404, 'permanent'],
  ])('classifies HTTP %i as %s', async (status, kind) => {
    expect(await fetchLead(cfg, '9001', answer(status, {}) as unknown as typeof fetch)).toMatchObject({ ok: false, kind });
  });
  it('retries on a network error, a bad answer, and refuses an id that is not digits', async () => {
    expect(await fetchLead(cfg, '9001', (async () => { throw new TypeError('x'); }) as unknown as typeof fetch)).toEqual({ ok: false, kind: 'retry', why: 'TypeError' });
    expect(await fetchLead(cfg, '9001', answer(200, { nope: 1 }) as unknown as typeof fetch)).toMatchObject({ ok: false, kind: 'retry' });
    expect(await fetchLead(cfg, '9001', (async () => new Response('x'.repeat(70_000), { status: 200 })) as unknown as typeof fetch)).toEqual({ ok: false, kind: 'permanent', why: 'ANSWER_SIZE' });
    expect(await fetchLead(cfg, '9001', (async () => new Response('{not json', { status: 200 })) as unknown as typeof fetch)).toMatchObject({ ok: false, kind: 'retry' });
    expect(await fetchLead(cfg, '1/../me', answer(200, {}) as unknown as typeof fetch)).toMatchObject({ ok: false, kind: 'permanent' });
  });
});

describe('processLead', () => {
  const NOW = new Date('2026-11-30T03:00:00Z');
  const fields = [{ name: 'full_name', values: ['Budi Santoso'] }, { name: 'phone_number', values: ['081234567890'] }, { name: 'city', values: ['Bekasi'] }];
  let claimedRow: Record<string, unknown> | null;
  const update = vi.fn();
  const tx = { $queryRaw: vi.fn(async () => (claimedRow ? [claimedRow] : [])), metaLead: { update } };
  const count = vi.fn();
  const db = { tx, killSwitch: { count } } as never;
  const run = (fetchImpl: typeof fetch, form = '70001') => {
    claimedRow = { leadgen_id: '9001', form_id: form, ad_id: '123456789', attempts: 1 };
    return processLead({ db, cfg: ready(), now: () => NOW, fetchImpl }, '9001');
  };
  const graph = (status = 200, json: unknown = { campaign_name: 'C1', form_id: '70001', field_data: fields }) => (async () => new Response(JSON.stringify(json), { status })) as unknown as typeof fetch;
  beforeEach(() => {
    vi.clearAllMocks();
    sendAlarm.mockResolvedValue(true);
    count.mockResolvedValue(0);
    createIntake.mockResolvedValue({ status: 'created', eventId: 'ai-lead:p', prospectId: 'p1' });
  });

  it('is skipped when another worker holds the lease or it is settled', async () => {
    claimedRow = null;
    expect(await processLead({ db, cfg: ready(), now: () => NOW }, '9001')).toBe('SKIPPED');
    expect(createIntake).not.toHaveBeenCalled();
  });
  it('leaves the lead untouched while Penerima Lead is stopped, or when that switch cannot be read (the webhook and the sweep both come here)', async () => {
    const f = vi.fn();
    count.mockResolvedValueOnce(1);
    expect(await run(f as unknown as typeof fetch)).toBe('SKIPPED');
    expect(count).toHaveBeenCalledWith({ where: { scope: 'agent:penerima-lead', engaged: true } });
    count.mockRejectedValueOnce(new Error('down'));
    await expect(run(f as unknown as typeof fetch)).rejects.toThrow('down');
    for (const used of [f, tx.$queryRaw, update, createIntake]) expect(used).not.toHaveBeenCalled();
  });
  it('rejects a form outside the allowlist (or at another disclaimer version) without calling Meta', async () => {
    const f = vi.fn();
    expect(await run(f as unknown as typeof fetch, '70002')).toBe('DONE');
    expect(f).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({ where: { leadgenId: '9001' }, data: expect.objectContaining({ state: 'REJECTED', rejectReason: 'FORM_NOT_ALLOWED' }) });
    expect(createIntake).not.toHaveBeenCalled();
  });
  it('creates through createIntake with source LEAD_ADS, the pinned consent, the campaign code in the note, and never messages', async () => {
    expect(await run(graph())).toBe('DONE');
    expect(createIntake).toHaveBeenCalledOnce();
    const [, entity, input, now, via] = createIntake.mock.calls[0]!;
    expect([entity, now]).toEqual([ENTITY, NOW]);
    expect(input).toMatchObject({ fullName: 'Budi Santoso', phone: '+6281234567890', src: 'c1' });
    expect(via).toMatchObject({ source: 'LEAD_ADS', consent: { source: 'LEAD_ADS', version: LEADADS_CONSENT_VERSION }, formConsentVersion: LEADADS_CONSENT_VERSION, createNote: 'iklan Meta; kode: c1' });
    expect(update).toHaveBeenCalledWith({ where: { leadgenId: '9001' }, data: expect.objectContaining({ state: 'CREATED', prospectId: 'p1' }) });
  });
  it('hands the campaign slug and the ad ids to attribution only while ATTRIBUTION_ENABLED is set', async () => {
    await run(graph());
    expect(createIntake.mock.calls[0]![4]).not.toHaveProperty('attribution');
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    await run(graph());
    expect(createIntake.mock.calls[1]![4]).toMatchObject({ createNote: 'iklan Meta; kode: c1', attribution: { channel: 'LEAD_ADS', srcCode: 'c1', metaFormId: '70001', metaAdId: '123456789' } });
    vi.unstubAllEnvs();
  });
  it('settles a repeat phone as DUPLICATE', async () => {
    createIntake.mockResolvedValue({ status: 'repeat', prospectId: 'p0' });
    await run(graph());
    expect(update).toHaveBeenCalledWith({ where: { leadgenId: '9001' }, data: expect.objectContaining({ state: 'DUPLICATE', prospectId: 'p0' }) });
  });
  it('rejects an invalid phone with a code and creates nothing', async () => {
    await run(graph(200, { form_id: '70001', field_data: [{ name: 'full_name', values: ['Budi'] }, { name: 'phone_number', values: ['12'] }, { name: 'city', values: ['Bekasi'] }] }));
    expect(update).toHaveBeenCalledWith({ where: { leadgenId: '9001' }, data: expect.objectContaining({ state: 'REJECTED', rejectReason: 'PHONE_INVALID' }) });
    expect(createIntake).not.toHaveBeenCalled();
  });
  it('retries later on a Graph 5xx or an intake error, and alarms (throttled) on an auth refusal', async () => {
    expect(await run(graph(503, {}))).toBe('RETRY');
    expect(update).toHaveBeenLastCalledWith({ where: { leadgenId: '9001' }, data: expect.objectContaining({ claimedAt: null, nextTryAt: new Date(NOW.getTime() + 60_000) }) });
    createIntake.mockRejectedValueOnce(new Error('boom'));
    expect(await run(graph())).toBe('RETRY');
    expect(await run(graph(401, {}))).toBe('RETRY');
    expect(await run(graph(403, {}))).toBe('RETRY');
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    expect(String(sendAlarm.mock.calls[0]![0])).not.toContain('PPPP');
  });
  it('keeps a lead waiting on an auth refusal: 30 min, no attempt used, never FAILED, created once the token works', async () => {
    claimedRow = { leadgen_id: '9001', form_id: '70001', attempts: 5 };
    expect(await processLead({ db, cfg: ready(), now: () => NOW, fetchImpl: graph(401, {}) }, '9001')).toBe('RETRY');
    expect(update).toHaveBeenLastCalledWith({ where: { leadgenId: '9001' }, data: { claimedAt: null, attempts: { decrement: 1 }, nextTryAt: new Date(NOW.getTime() + 30 * 60_000), updatedAt: NOW } });
    expect(update).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ state: 'FAILED' }) }));
    expect(await processLead({ db, cfg: ready(), now: () => NOW, fetchImpl: graph() }, '9001')).toBe('DONE');
    expect(update).toHaveBeenLastCalledWith({ where: { leadgenId: '9001' }, data: expect.objectContaining({ state: 'CREATED' }) });
  });
  it('rejects a lead whose Graph form_id differs from the stored one', async () => {
    expect(await run(graph(200, { form_id: '70009', field_data: fields }))).toBe('DONE');
    expect(update).toHaveBeenLastCalledWith({ where: { leadgenId: '9001' }, data: expect.objectContaining({ state: 'REJECTED', rejectReason: 'FORM_MISMATCH' }) });
    expect(createIntake).not.toHaveBeenCalled();
  });
  it('gives up as FAILED after 5 tries, however old the lead is (one alarm, no ids) and at once on another 4xx', async () => {
    claimedRow = { leadgen_id: '9001', form_id: '70001', attempts: 5 };
    expect(await processLead({ db, cfg: ready(), now: () => NOW, fetchImpl: graph(500, {}) }, '9001')).toBe('DONE');
    expect(update).toHaveBeenLastCalledWith({ where: { leadgenId: '9001' }, data: expect.objectContaining({ state: 'FAILED', rejectReason: 'HTTP_500' }) });
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    expect(String(sendAlarm.mock.calls[0]![0])).not.toContain('9001');
    await run(graph(404, {}));
    expect(update).toHaveBeenLastCalledWith({ where: { leadgenId: '9001' }, data: expect.objectContaining({ state: 'FAILED', rejectReason: 'HTTP_404' }) });
  });
});
