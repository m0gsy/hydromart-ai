import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/llm-guard', () => ({ isSwitchedOff: vi.fn(async () => false) }));
vi.mock('@/lib/agents/registry', () => ({ keyReady: vi.fn(async () => false) }));
vi.mock('@/lib/leads/config', () => ({ leadFormEntityId: vi.fn(() => null) }));
vi.mock('@/lib/ads/rules', () => ({ adsOn: vi.fn(() => true) }));
vi.mock('@/lib/ads/agent', () => ({ writeWeekly: vi.fn(async (_db: unknown, weekStart: string) => ({ weekStart, campaigns: 1, made: 3, submitted: 2 })) }));
import { writeWeekly } from '@/lib/ads/agent';
import { adsOn } from '@/lib/ads/rules';
import { keyReady } from '@/lib/agents/registry';
import { mondayOf } from '@/lib/crm/queries';
import { n8nConfig } from '@/lib/events/config';
import { leadFormEntityId } from '@/lib/leads/config';
import { isSwitchedOff } from '@/lib/llm-guard';
import { wibDate } from '@/lib/read/format';
import { POST } from './route';

const monday = mondayOf(wibDate(new Date()));
const GOOD = { eventId: `ai-ads-weekly:${monday}` };
const post = (body: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://aiweb:3000/api/internal/n8n/ai-ads-weekly', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => vi.clearAllMocks());

describe('the n8n route for the weekly ad variants', () => {
  it('refuses a call without the n8n token or with a wrong one, and is 503 without n8n', async () => {
    expect((await post(GOOD, null)).status).toBe(401);
    expect((await post(GOOD, 'x'.repeat(40))).status).toBe(401);
    vi.mocked(n8nConfig).mockReturnValueOnce(null);
    expect((await post(GOOD)).status).toBe(503);
    expect(writeWeekly).not.toHaveBeenCalled();
  });

  it.each([['not JSON', 'nope'], ['no fields', {}], ['another Monday', { eventId: 'ai-ads-weekly:2026-01-05' }], ['another event', { eventId: `ai-content-plan:${monday}` }]])('refuses %s', async (_n, body) => {
    expect((await post(body)).status).toBe(400);
    expect(writeWeekly).not.toHaveBeenCalled();
  });

  it('answers counts, on templates without a key and with the legal entity with one', async () => {
    expect(await (await post(GOOD)).json()).toEqual({ weekStart: monday, campaigns: 1, made: 3, submitted: 2 });
    expect(vi.mocked(writeWeekly).mock.calls[0]![2]).toMatchObject({ stopped: false, llm: null });
    vi.mocked(keyReady).mockResolvedValueOnce(true);
    vi.mocked(leadFormEntityId).mockReturnValueOnce('00000000-0000-4000-8000-000000000080');
    await post(GOOD);
    expect(vi.mocked(writeWeekly).mock.calls[1]![2]).toMatchObject({ llm: { entityId: '00000000-0000-4000-8000-000000000080' } });
  });

  it('writes nothing while the ads feature is off or the agent is switched off, and says which', async () => {
    vi.mocked(adsOn).mockReturnValueOnce(false);
    expect(await (await post(GOOD)).json()).toEqual({ weekStart: monday, skipped: 'off' });
    vi.mocked(isSwitchedOff).mockResolvedValueOnce(true);
    expect(await (await post(GOOD)).json()).toEqual({ weekStart: monday, skipped: 'stopped' });
    expect(vi.mocked(isSwitchedOff).mock.calls[0]![1]).toBe('agent:iklan');
    expect(writeWeekly).not.toHaveBeenCalled();
  });

  it('is 503 on an error, saying nothing of it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(writeWeekly).mockRejectedValueOnce(new Error('connection lost: secret'));
    const res = await post(GOOD);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('');
  });
});
