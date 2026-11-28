import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/wa/sla', () => ({ sweepCs: vi.fn(async () => ({ reminded: 1, escalated: 0 })) }));
import { sweepCs } from '@/lib/wa/sla';
import { POST } from './route';

const READY = {
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'A'.repeat(40),
  WA2_APP_SECRET: 's'.repeat(40),
  WA2_VERIFY_TOKEN: 'v'.repeat(40),
  WA2_PHONE_NUMBER_ID: '555666777',
  WA2_WABA_ID: '100200300',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777777',
};
const EVENT = 'ai-cs-sla:2026-11-30T10:20';
const post = (body: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://aiweb:3000/api/internal/n8n/ai-cs-sla', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));

describe('the CS SLA route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const [k, v] of Object.entries(READY)) vi.stubEnv(k, v);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('refuses a missing or wrong token, and an event id that is not a ten-minute slot', async () => {
    expect((await post({ eventId: EVENT }, null)).status).toBe(401);
    expect((await post({ eventId: EVENT }, 'x'.repeat(40))).status).toBe(401);
    expect((await post({})).status).toBe(400);
    expect((await post({ eventId: 'ai-cs-sla:2026-11-30T10:25' })).status).toBe(400);
    expect((await post({ eventId: 'ai-lead-sla:2026-11-30T10:00' })).status).toBe(400);
    expect(sweepCs).not.toHaveBeenCalled();
  });

  it('answers the counts only, and 503 when the work fails', async () => {
    const res = await post({ eventId: EVENT });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reminded: 1, escalated: 0 });
    vi.mocked(sweepCs).mockRejectedValueOnce(new Error('x'));
    expect((await post({ eventId: 'ai-cs-sla:2026-11-30T10:30' })).status).toBe(503);
  });

  it('reads nothing while number 2 is off or its keys are incomplete: an empty 200, so the schedule never alarms for nothing', async () => {
    vi.stubEnv('WA2_ENABLED', '');
    expect(await (await post({ eventId: EVENT })).json()).toEqual({});
    vi.stubEnv('WA2_ENABLED', 'true');
    vi.stubEnv('WA2_WABA_ID', '');
    expect(await (await post({ eventId: EVENT })).json()).toEqual({});
    expect(sweepCs).not.toHaveBeenCalled();
  });
});
