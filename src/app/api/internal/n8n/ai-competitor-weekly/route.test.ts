import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/llm-guard', () => ({ isSwitchedOff: vi.fn(async () => false) }));
vi.mock('@/lib/agents/registry', () => ({ keyReady: vi.fn(async () => false) }));
vi.mock('@/lib/leads/config', () => ({ leadFormConfig: vi.fn(() => null) }));
vi.mock('@/lib/competitors/summary', () => ({ runWeekly: vi.fn(async (_db: unknown, weekStart: string) => ({ weekStart, new: 1, sightings: 4, kecUp: 2, llm: 0, purged: 0 })) }));
import { keyReady } from '@/lib/agents/registry';
import { runWeekly } from '@/lib/competitors/summary';
import { mondayOf } from '@/lib/crm/queries';
import { n8nConfig } from '@/lib/events/config';
import { leadFormConfig } from '@/lib/leads/config';
import { isSwitchedOff } from '@/lib/llm-guard';
import { wibDate } from '@/lib/read/format';
import { POST } from './route';

const monday = mondayOf(wibDate(new Date()));
const GOOD = { eventId: `ai-competitor-weekly:${monday}` };
const post = (body: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://aiweb:3000/api/internal/n8n/ai-competitor-weekly', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => vi.clearAllMocks());

describe('the n8n route for the competitor weekly', () => {
  it('refuses a call without the n8n token or with a wrong one', async () => {
    expect((await post(GOOD, null)).status).toBe(401);
    expect((await post(GOOD, 'x'.repeat(40))).status).toBe(401);
  });

  it('is 503 when n8n is not configured', async () => {
    vi.mocked(n8nConfig).mockReturnValueOnce(null);
    expect((await post(GOOD)).status).toBe(503);
  });

  it.each([['not JSON', 'nope'], ['an array', '[]'], ['no fields', {}], ['another Monday', { eventId: 'ai-competitor-weekly:2026-01-05' }], ['another event', { eventId: `ai-weekly-targets:${monday}` }]])('refuses %s', async (_n, body) => {
    expect((await post(body)).status).toBe(400);
    expect(runWeekly).not.toHaveBeenCalled();
  });

  it('answers counts only, on templates when there is no key or no legal entity', async () => {
    const res = await post(GOOD);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ weekStart: monday, new: 1, sightings: 4, kecUp: 2, llm: 0, purged: 0 });
    expect(vi.mocked(runWeekly).mock.calls[0]![2]).toMatchObject({ llm: null });
  });

  it('uses the model only with a key and a legal entity for the trail', async () => {
    vi.mocked(leadFormConfig).mockReturnValue({ legalEntityId: '00000000-0000-4000-8000-000000000080', secret: 's'.repeat(32), waNumber: null, origins: [] });
    vi.mocked(keyReady).mockResolvedValueOnce(true);
    await post(GOOD);
    expect(vi.mocked(runWeekly).mock.calls[0]![2]).toMatchObject({ llm: { entityId: '00000000-0000-4000-8000-000000000080' } });
  });

  it('does nothing while the agent is switched off', async () => {
    vi.mocked(isSwitchedOff).mockResolvedValueOnce(true);
    const res = await post(GOOD);
    expect(await res.json()).toEqual({ weekStart: monday, skipped: 'stopped' });
    expect(runWeekly).not.toHaveBeenCalled();
    expect(vi.mocked(isSwitchedOff).mock.calls[0]![1]).toBe('agent:riset-pasar');
  });

  it('is 503 on a database error, saying nothing of it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(runWeekly).mockRejectedValueOnce(new Error('connection lost: secret'));
    const res = await post(GOOD);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('');
  });

  it('repeats safely: the same call answers the same counts', async () => {
    const a = await (await post(GOOD)).json();
    const b = await (await post(GOOD)).json();
    expect(a).toEqual(b);
  });
});
