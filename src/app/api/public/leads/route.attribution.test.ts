import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FORM_CONSENT_VERSION } from '@/lib/leads/consent-text';
import { issueToken } from '@/lib/leads/token';

const { createIntake, count } = vi.hoisted(() => ({ createIntake: vi.fn(), count: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (tx: unknown) => unknown) => work({ prospect: { count } }) }));
vi.mock('@/lib/leads/intake', async (orig) => ({ ...(await orig<typeof import('@/lib/leads/intake')>()), createIntake }));
vi.mock('@/lib/alarm', () => ({ sendAlarm: vi.fn() }));
vi.mock('next/server', () => ({ after: () => undefined }));

import { POST } from './route';

const SECRET = 's'.repeat(40);
const ENTITY = '33333333-4444-4555-8666-777777777777';
let n = 100;
const lead = (over: Record<string, unknown> = {}) => ({
  fullName: 'Budi Santoso',
  phone: '081234567890',
  city: 'Bekasi',
  province: 'Jawa Barat',
  consent: true,
  consentVersion: FORM_CONSENT_VERSION,
  formToken: issueToken(SECRET, Date.now() - 10_000),
  ...over,
});
const post = (body: unknown) =>
  POST(new Request('https://ai.example/api/public/leads', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.0.${++n}` }, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', ENTITY);
  vi.stubEnv('LEAD_FORM_SECRET', SECRET);
  vi.stubEnv('LEAD_FORM_ORIGINS', 'https://hydromart.id');
  vi.stubEnv('AI_WEB_URL', 'https://ai.example');
  createIntake.mockResolvedValue({ status: 'created', eventId: 'ai-lead:x' });
  count.mockResolvedValue(0);
});
afterEach(() => vi.unstubAllEnvs());

describe('the public lead route and attribution', () => {
  it('calls createIntake exactly as before while ATTRIBUTION_ENABLED is blank, even when the page sends tracking fields', async () => {
    expect((await post(lead({ src: 'meta-nov', utmCampaign: 'x', ref: 'ab2cde' }))).status).toBe(200);
    expect(createIntake.mock.calls[0]).toHaveLength(3);
  });
  it('passes the tracking fields as first-touch attribution when it is on', async () => {
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    expect((await post(lead({ src: 'Meta-Nov', utmCampaign: 'camp1', utmContent: 'v1', ref: 'REF-ab2cde' }))).status).toBe(200);
    const via = createIntake.mock.calls[0]![4];
    expect(via).toMatchObject({ createNote: 'formulir publik; kode: meta-nov', attribution: { channel: 'FORM', srcCode: 'meta-nov', utmCampaign: 'camp1', utmContent: 'v1', ref: 'ab2cde' } });
  });
  it('drops a bad tag silently: the lead is still taken', async () => {
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    expect((await post(lead({ utmCampaign: 'bad tag!', utmContent: 5, ref: 'zzzz' }))).status).toBe(200);
    expect(createIntake.mock.calls[0]![4]).toMatchObject({ attribution: { utmCampaign: null, utmContent: null, ref: null } });
  });
  it('still refuses a bad src with the error it always gave', async () => {
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    expect((await post(lead({ src: 'A B' }))).status).toBe(400);
    expect(createIntake).not.toHaveBeenCalled();
  });
});
