import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/llm-guard', () => ({ isSwitchedOff: vi.fn(async () => false) }));
vi.mock('@/lib/agents/registry', () => ({ keyReady: vi.fn(async () => false) }));
vi.mock('@/lib/leads/config', () => ({ leadFormConfig: vi.fn(() => null), leadFormEntityId: vi.fn(() => null) }));
vi.mock('@/lib/content/plan', () => ({ planContent: vi.fn(async (_db: unknown, weekStart: string) => ({ weekStart, slots: 6, drafts: 4, llm: 0, skippedNoClaim: 2 })) }));
import { keyReady } from '@/lib/agents/registry';
import { planContent } from '@/lib/content/plan';
import { mondayOf } from '@/lib/crm/queries';
import { n8nConfig } from '@/lib/events/config';
import { leadFormConfig, leadFormEntityId } from '@/lib/leads/config';
import { isSwitchedOff } from '@/lib/llm-guard';
import { wibDate } from '@/lib/read/format';
import { POST } from './route';

const monday = mondayOf(wibDate(new Date()));
const GOOD = { eventId: `ai-content-plan:${monday}` };
const post = (body: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://aiweb:3000/api/internal/n8n/ai-content-plan', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(keyReady).mockResolvedValue(false);
  vi.mocked(leadFormEntityId).mockReturnValue(null);
});

describe('the n8n route for the content plan', () => {
  it('refuses a call without the n8n token or with a wrong one', async () => {
    expect((await post(GOOD, null)).status).toBe(401);
    expect((await post(GOOD, 'x'.repeat(40))).status).toBe(401);
  });

  it('is 503 when n8n is not configured', async () => {
    vi.mocked(n8nConfig).mockReturnValueOnce(null);
    expect((await post(GOOD)).status).toBe(503);
  });

  it.each([['not JSON', 'nope'], ['an array', '[]'], ['no fields', {}], ['another Monday', { eventId: 'ai-content-plan:2026-01-05' }], ['another event', { eventId: `ai-weekly-targets:${monday}` }]])('refuses %s', async (_n, body) => {
    expect((await post(body)).status).toBe(400);
    expect(planContent).not.toHaveBeenCalled();
  });

  it('answers counts only, on templates when there is no key or no open form', async () => {
    const res = await post(GOOD);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ weekStart: monday, slots: 6, drafts: 4, llm: 0, skippedNoClaim: 2 });
    expect(vi.mocked(planContent).mock.calls[0]![2]).toMatchObject({ formOpen: false, llm: null });
  });

  it('uses the model with a key, whether or not the lead form is open, and tells the plan the form state apart', async () => {
    vi.mocked(leadFormEntityId).mockReturnValue('00000000-0000-4000-8000-000000000080');
    vi.mocked(keyReady).mockResolvedValue(true);
    await post(GOOD);
    expect(vi.mocked(planContent).mock.calls[0]![2]).toMatchObject({ formOpen: false, llm: { entityId: '00000000-0000-4000-8000-000000000080' } });
    vi.mocked(leadFormConfig).mockReturnValueOnce({ legalEntityId: '00000000-0000-4000-8000-000000000080', secret: 's'.repeat(32), waNumber: null, origins: [] });
    await post(GOOD);
    expect(vi.mocked(planContent).mock.calls[1]![2]).toMatchObject({ formOpen: true });
  });

  it('passes a key with no legal entity on as such, so the plan says so and runs on templates', async () => {
    vi.mocked(leadFormEntityId).mockReturnValue(null);
    vi.mocked(keyReady).mockResolvedValue(true);
    await post(GOOD);
    expect(vi.mocked(planContent).mock.calls[0]![2]).toMatchObject({ llm: { entityId: null } });
  });

  it('plans nothing while the agent is switched off', async () => {
    vi.mocked(isSwitchedOff).mockResolvedValueOnce(true);
    const res = await post(GOOD);
    expect(await res.json()).toEqual({ weekStart: monday, skipped: 'stopped' });
    expect(planContent).not.toHaveBeenCalled();
    expect(vi.mocked(isSwitchedOff).mock.calls[0]![1]).toBe('agent:konten');
  });

  it('is 503 on a database error, saying nothing of it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(planContent).mockRejectedValueOnce(new Error('connection lost: secret'));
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
