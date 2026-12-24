import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { leadPlaceOf, parseDelivery } from '@/lib/events/contract';

import { FORM_CONSENT_TEXT, FORM_CONSENT_VERSION } from './consent-text';
import { leadFormConfig } from './config';
import { clientIp, holdUntil, ipWait, Limits } from './limits';
import { FORM_QUEUE_ACCOUNT } from './queue';
import { parseLead, PLACE_NAME } from './schema';
import { ESCALATE_MINUTES, REMIND_MINUTES, workingMinutesBetween } from './sla';
import { checkToken, issueToken, MAX_AGE_MS, MIN_FILL_MS } from './token';

const good = {
  fullName: 'Budi Santoso',
  phone: '0812 3456 7890',
  city: 'Bekasi',
  province: 'Jawa Barat',
  consent: true,
  consentVersion: FORM_CONSENT_VERSION,
};

describe('the form fields', () => {
  it('accepts a good lead and fills the defaults', () => {
    const r = parseLead(good);
    expect(r).toMatchObject({ ok: true, value: { phone: '+6281234567890', capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', src: null } });
  });
  it('takes 08, 628 and +628 as one number', () => {
    for (const phone of ['081234567890', '6281234567890', '+6281234567890']) expect(parseLead({ ...good, phone })).toMatchObject({ ok: true, value: { phone: '+6281234567890' } });
  });
  it('names every field that is wrong', () => {
    const r = parseLead({ fullName: 'x', phone: '12', city: 'http://evil.com', province: '', capitalRange: 'MANY', locationOwnership: 'x', startPlan: 'x', src: 'A B', consent: false, consentVersion: 'old' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['capitalRange', 'city', 'consent', 'consentVersion', 'fullName', 'locationOwnership', 'phone', 'province', 'src', 'startPlan']);
  });
  it('takes the one place field of the site form: 3 to 120 characters, no link, and a Lokasi depot answer', () => {
    const site = { fullName: 'Budi Santoso', phone: '0812 3456 7890', locationText: ' Setu, Kab. Bekasi ', locationOwnership: 'RENTED', consent: true, consentVersion: FORM_CONSENT_VERSION };
    expect(parseLead(site)).toMatchObject({ ok: true, value: { locationText: 'Setu, Kab. Bekasi', city: 'Kab. Bekasi', locationOwnership: 'RENTED' } });
    for (const locationText of ['ab', 'x'.repeat(121), 'setu.com', '']) expect(parseLead({ ...site, locationText })).toMatchObject({ ok: false, errors: { locationText: expect.any(String) } });
    expect(parseLead({ ...site, locationOwnership: undefined })).toMatchObject({ ok: false, errors: { locationOwnership: expect.any(String) } });
    // the older forms still send city and province
    expect(parseLead(good)).toMatchObject({ ok: true, value: { locationText: null, city: 'Bekasi' } });
  });
  it('lower-cases a campaign code and refuses a link or control characters in a name', () => {
    expect(parseLead({ ...good, src: 'IG-Nov' })).toMatchObject({ ok: true, value: { src: 'ig-nov' } });
    expect(parseLead({ ...good, fullName: 'Budi www.x.id' }).ok).toBe(false);
    expect(parseLead({ ...good, fullName: 'Bu\u0000di' }).ok).toBe(false);
  });
  it('holds the place-name rule of hydromart-digital: letters, no link', () => {
    expect(PLACE_NAME.test("Kota Bandar Lampung (Teluk)")).toBe(true);
    expect(PLACE_NAME.test('O’Brien')).toBe(true);
    for (const bad of ['a.com', 'Bekasi.id', '12345', 'Bekasi/Jakarta']) expect(PLACE_NAME.test(bad), bad).toBe(false);
  });
});

describe('the consent text', () => {
  it('is pinned to its version: change the words, bump the version, then update this hash', () => {
    expect(createHash('sha256').update(FORM_CONSENT_TEXT).digest('hex')).toBe('e1a320c205922614421e95da5037f4d0c1d4006746cc017768b693a8a6ff592f');
    expect(FORM_CONSENT_VERSION).toBe('2026-11-28');
  });
});

describe('the form token', () => {
  const secret = 's'.repeat(40);
  const t0 = 1_800_000_000_000;
  const token = issueToken(secret, t0, 'a1b2c3d4e5f60718');
  it('checks out between 3 seconds and 2 hours', () => {
    expect(checkToken(secret, token, t0 + MIN_FILL_MS)).toBe('OK');
    expect(checkToken(secret, token, t0 + MAX_AGE_MS)).toBe('OK');
  });
  it('is too fast before 3 seconds and expired after 2 hours', () => {
    expect(checkToken(secret, token, t0 + MIN_FILL_MS - 1)).toBe('TOO_FAST');
    expect(checkToken(secret, token, t0 + MAX_AGE_MS + 1)).toBe('EXPIRED');
  });
  it('refuses a tampered, foreign or malformed token', () => {
    expect(checkToken(secret, token.replace(/^\d/, '9'), t0 + 5000)).toBe('TOKEN');
    expect(checkToken('o'.repeat(40), token, t0 + 5000)).toBe('TOKEN');
    for (const bad of [undefined, 5, '', 'a.b.c', `${token}0`]) expect(checkToken(secret, bad, t0 + 5000)).toBe('TOKEN');
  });
});

describe('the per-IP limits', () => {
  it('reads the last hop of X-Forwarded-For', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }))).toBe('2.2.2.2');
    expect(clientIp(new Headers())).toBe('unknown');
  });
  it('lets 5 valid posts an hour through and holds the 6th with a wait', () => {
    let now = 0;
    const l = new Limits(() => now);
    for (let i = 0; i < 5; i++) {
      expect(ipWait(l, 'ip')).toBe(0);
      l.add('any:ip');
      l.add('valid:ip');
      now += 1000;
    }
    expect(ipWait(l, 'ip')).toBe(3600 - 5);
    expect(ipWait(l, 'other')).toBe(0);
    now += 3_600_000;
    expect(ipWait(l, 'ip')).toBe(0);
  });
  it('caps any post at 30 an hour', () => {
    const l = new Limits(() => 0);
    for (let i = 0; i < 30; i++) l.add('any:ip');
    expect(ipWait(l, 'ip')).toBeGreaterThan(0);
  });
  it('holds a fast answer until the floor and leaves a slow one alone', async () => {
    const slept: number[] = [];
    const sleep = async (ms: number) => void slept.push(ms);
    await holdUntil(1000, 1000, () => 1300, sleep);
    await holdUntil(1000, 1000, () => 2500, sleep);
    expect(slept).toEqual([700]);
  });
});

describe('the config', () => {
  it('is closed until both the entity and the secret are set', () => {
    expect(leadFormConfig({})).toBeNull();
    expect(leadFormConfig({ LEAD_FORM_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777777' })).toBeNull();
    expect(leadFormConfig({ LEAD_FORM_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777777', LEAD_FORM_SECRET: 's'.repeat(40), LEAD_FORM_WA_NUMBER: '+62 812-0000-1111', LEAD_FORM_ORIGINS: 'https://hydromart.id/x, bad' })).toMatchObject({
      waNumber: '6281200001111',
      origins: ['https://hydromart.id'],
    });
  });
});

// 2026-11-23 is a Monday (WIB).
const wib = (day: string, clock: string) => new Date(`${day}T${clock}:00+07:00`);
describe('working minutes', () => {
  it('counts inside the day, and nothing before 08:00 or after 17:00', () => {
    expect(workingMinutesBetween(wib('2026-11-23', '09:00'), wib('2026-11-23', '11:00'))).toBe(120);
    expect(workingMinutesBetween(wib('2026-11-23', '06:00'), wib('2026-11-23', '08:30'))).toBe(30);
    expect(workingMinutesBetween(wib('2026-11-23', '16:30'), wib('2026-11-23', '23:00'))).toBe(30);
  });
  it('carries over 17:00 to the next morning', () => {
    expect(workingMinutesBetween(wib('2026-11-23', '16:00'), wib('2026-11-24', '09:00'))).toBe(120);
  });
  it('skips Sunday: Saturday evening to Monday morning', () => {
    expect(workingMinutesBetween(wib('2026-11-28', '16:00'), wib('2026-11-30', '09:00'))).toBe(120);
    expect(workingMinutesBetween(wib('2026-11-29', '10:00'), wib('2026-11-29', '15:00'))).toBe(0);
  });
  it('reaches REMIND at 120 and ESCALATE at 240', () => {
    const from = wib('2026-11-23', '08:00');
    expect(workingMinutesBetween(from, wib('2026-11-23', '10:00'))).toBe(REMIND_MINUTES);
    expect(workingMinutesBetween(from, wib('2026-11-23', '12:00'))).toBe(ESCALATE_MINUTES);
    expect(workingMinutesBetween(from, from)).toBe(0);
  });
});

describe('the lead events', () => {
  const PID = '11111111-2222-4333-8444-555555555555';
  const EID = '33333333-4444-4555-8666-777777777777';
  const body = (event: string, eventId: string, data: object) =>
    JSON.stringify({ id: '99999999-aaaa-4bbb-8ccc-dddddddddddd', event, eventId, occurredAt: '2026-11-28T03:00:00.000Z', data });
  const place = { city: 'Bekasi', province: 'Jawa Barat' };

  it('reads ai.lead_submitted from this app only, ids and place', () => {
    const raw = body('ai.lead_submitted', `ai-lead:${PID}`, { prospectId: PID, legalEntityId: EID, ...place, fullName: 'Budi' });
    expect(parseDelivery(raw, 'internal')).toMatchObject({ kind: 'known', payload: { prospectId: PID, legalEntityId: EID, ...place } });
    expect((parseDelivery(raw, 'internal') as { payload: object }).payload).not.toHaveProperty('fullName');
    expect(parseDelivery(raw)).toMatchObject({ kind: 'ignored' });
  });
  it('refuses a wrong eventId and a city that is a link', () => {
    expect(parseDelivery(body('ai.lead_submitted', 'ai-lead:x', { prospectId: PID, legalEntityId: EID, ...place }), 'internal').kind).toBe('ignored');
    expect(parseDelivery(body('ai.lead_submitted', `ai-lead:${PID}`, { prospectId: PID, legalEntityId: EID, city: 'bit.ly/x', province: 'Jawa' }), 'internal').kind).toBe('ignored');
  });
  it('writes a place hydromart-digital takes, whatever staff typed or a chat left out', () => {
    expect(leadPlaceOf('Bekasi', 'Jawa Barat')).toEqual(place);
    expect(leadPlaceOf(' Kota  Bekasi 17510 ', null)).toEqual({ city: 'Kota Bekasi', province: 'Kota Bekasi' });
    expect(leadPlaceOf('Kab.Bekasi', 'D.I. Yogyakarta')).toEqual({ city: 'Kab. Bekasi', province: 'D.I. Yogyakarta' });
    expect(leadPlaceOf('Bekasi', ' \u200b ')).toEqual({ city: 'Bekasi', province: 'Bekasi' });
    expect(leadPlaceOf('-', 'Jabar 2')).toEqual({ city: 'kota tidak diketahui', province: 'Jabar' });
    for (const [city, province] of [['', ''], ['bit.ly/x', 'a.com'], ["Ujung'berung (Bandung)", '12'], ['x'.repeat(300), undefined]] as const) {
      const p = leadPlaceOf(city, province);
      for (const v of [p.city, p.province]) expect(PLACE_NAME.test(v) && v.length <= 80).toBe(true);
    }
  });
  it('reads ai.lead_overdue with its level, a real PIC kept and the queue constant dropped', () => {
    const real = '22222222-3333-4444-8555-666666666666';
    const mk = (picAccountId: string | undefined, level = 'REMIND') =>
      parseDelivery(body('ai.lead_overdue', `ai-lead-overdue:${PID}:${level}`, { prospectId: PID, legalEntityId: EID, level, ...place, picAccountId }), 'internal');
    expect(mk(real)).toMatchObject({ kind: 'known', payload: { level: 'REMIND', picAccountId: real } });
    expect((mk(FORM_QUEUE_ACCOUNT) as { payload: object }).payload).not.toHaveProperty('picAccountId');
    expect((mk(undefined, 'ESCALATE') as { payload: object }).payload).not.toHaveProperty('picAccountId');
    expect(parseDelivery(body('ai.lead_overdue', `ai-lead-overdue:${PID}:REMIND`, { prospectId: PID, legalEntityId: EID, level: 'ESCALATE', ...place }), 'internal').kind).toBe('ignored');
  });
});
