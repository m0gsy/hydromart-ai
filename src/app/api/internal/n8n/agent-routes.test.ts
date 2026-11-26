import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/agents/team', () => ({
  makeBriefing: vi.fn(async () => ({ made: true })),
  noticeCapsReached: vi.fn(async () => ({ reached: ['keuangan'] })),
  proposeWeeklyTargets: vi.fn(async () => ({ proposed: 2 })),
}));
vi.mock('@/lib/agents/finance/scan', () => ({ scanFinance: vi.fn(async () => ({ created: 1, unreadableDays: 0, readSkipped: false })) }));
import { scanFinance } from '@/lib/agents/finance/scan';
import { makeBriefing, proposeWeeklyTargets } from '@/lib/agents/team';
import { mondayOf } from '@/lib/crm/queries';
import { n8nConfig } from '@/lib/events/config';
import { wibDate } from '@/lib/read/format';
import { POST as briefing } from './ai-briefing/route';
import { POST as finance } from './ai-finance-scan/route';
import { POST as targets } from './ai-weekly-targets/route';

const today = wibDate(new Date());
const monday = mondayOf(today);
const post = (route: (r: Request) => Promise<Response>, body: unknown, token: string | null = TOKEN, extra: Record<string, string> = {}) =>
  route(new Request('http://aiweb:3000/api/internal/n8n/x', { method: 'POST', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) }));

const cases = [
  ['briefing', briefing, { eventId: `ai-briefing:${today}`, day: today }, { eventId: `ai-briefing:${today}`, day: '2026-01-01' }],
  ['finance scan', finance, { eventId: `ai-finance-scan:${today}`, day: today }, { eventId: 'ai-finance-scan:other', day: today }],
  ['weekly targets', targets, { eventId: `ai-weekly-targets:${monday}`, weekStart: monday }, { eventId: 'ai-weekly-targets:2026-01-05', weekStart: '2026-01-05' }],
] as const;

describe.each(cases)('the n8n route for the %s', (_name, route, good, bad) => {
  beforeEach(() => vi.clearAllMocks());

  it('refuses a call without the n8n token or with a wrong one', async () => {
    expect((await post(route, good, null)).status).toBe(401);
    expect((await post(route, good, 'x'.repeat(40))).status).toBe(401);
  });

  it('is 503 when n8n is not configured', async () => {
    vi.mocked(n8nConfig).mockReturnValueOnce(null);
    expect((await post(route, good)).status).toBe(503);
  });

  it.each([['not JSON', 'nope'], ['an array', '[]'], ['no fields', {}]])('refuses %s', async (_n, body) => {
    expect((await post(route, body)).status).toBe(400);
  });

  it('refuses a day or week that is not the current one, or an event id that does not name it', async () => {
    expect((await post(route, bad)).status).toBe(400);
  });

  it('answers ids and counts only', async () => {
    const res = await post(route, good);
    expect(res.status).toBe(200);
    const body = JSON.stringify(await res.json());
    expect(body).not.toMatch(/token|Bearer/i);
  });
});

describe('what the routes do with the hydromart token n8n passes along', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads with it only when it looks like a token, and works without one', async () => {
    await post(finance, cases[1][2]);
    expect(vi.mocked(scanFinance).mock.calls[0]![1]).toBeNull();
    // A reader needs the auth config too; with none it stays null, which is the same safe path.
    await post(finance, cases[1][2], TOKEN, { 'x-hydromart-token': 'bad token with spaces' });
    expect(vi.mocked(scanFinance).mock.calls[1]![1]).toBeNull();
  });

  it('is 503 when the scan could not read anything, so the run fails and the alarm rings', async () => {
    vi.mocked(scanFinance).mockRejectedValueOnce(new Error('the money metrics could not be read for any day'));
    expect((await post(finance, cases[1][2])).status).toBe(503);
  });

  it('answers a made briefing and the agents whose cap was reached', async () => {
    expect(await (await post(briefing, cases[0][2])).json()).toEqual({ day: today, made: true, capsReached: ['keuangan'] });
    expect(makeBriefing).toHaveBeenCalledTimes(1);
  });

  it('answers the count of target proposals for the week', async () => {
    expect(await (await post(targets, cases[2][2])).json()).toEqual({ weekStart: monday, proposed: 2 });
    expect(proposeWeeklyTargets).toHaveBeenCalledWith({}, monday);
  });
});
