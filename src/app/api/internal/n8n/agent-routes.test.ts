import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/agents/team', () => ({
  noticeCapsReached: vi.fn(async () => ({ reached: ['keuangan'] })),
  proposeWeeklyTargets: vi.fn(async () => ({ proposed: 2 })),
}));
vi.mock('@/lib/agents/status-daily', () => ({ writeDailyStatus: vi.fn(async (_db: unknown, day: string) => ({ day, written: 15 })) }));
vi.mock('@/lib/agents/briefing', () => ({ composeAndStore: vi.fn(async (_db: unknown, now: Date) => ({ day: now.toISOString().slice(0, 10), reverted: 0, caps: 1, playbooks: 0 })) }));
vi.mock('@/lib/agents/finance/scan', () => ({ scanFinance: vi.fn(async () => ({ created: 1, unreadableDays: 0 })) }));
vi.mock('@/lib/llm-guard', () => ({ isSwitchedOff: vi.fn(async () => false) }));
vi.mock('@/lib/agents/machine', () => ({ machineConfigured: vi.fn(() => true), machineReader: vi.fn(async () => ({ answer: vi.fn() })) }));
vi.mock('@/lib/crm/suggestion-service', () => ({ makeSuggestions: vi.fn(async () => ({ created: 2, withdrawn: 1 })) }));
vi.mock('@/lib/agents/ops/scan', () => ({ morningRound: vi.fn(async () => ({ done: ['stok-depot'], skipped: {}, failed: [] })) }));
import { morningRound } from '@/lib/agents/ops/scan';
import { composeAndStore } from '@/lib/agents/briefing';
import { scanFinance } from '@/lib/agents/finance/scan';
import { machineConfigured, machineReader } from '@/lib/agents/machine';
import { noticeCapsReached, proposeWeeklyTargets } from '@/lib/agents/team';
import { mondayOf } from '@/lib/crm/queries';
import { n8nConfig } from '@/lib/events/config';
import { isSwitchedOff } from '@/lib/llm-guard';
import { wibDate } from '@/lib/read/format';
import { POST as finance } from './ai-finance-scan/route';
import { POST as suggest } from './ai-crm-suggest/route';
import { POST as targets } from './ai-weekly-targets/route';
import { POST as status } from './ai-agent-status/route';
import { POST as briefing } from './ai-briefing/route';
import { POST as round } from './ai-agent-scan/route';
import { snapshotDay } from '@/lib/agents/angka';

const today = wibDate(new Date());
const monday = mondayOf(today);
const yesterday = snapshotDay(new Date());
const post = (route: (r: Request) => Promise<Response>, body: unknown, token: string | null = TOKEN, extra: Record<string, string> = {}) =>
  route(new Request('http://aiweb:3000/api/internal/n8n/x', { method: 'POST', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) }));

const cases = [
  ['finance scan', finance, { eventId: `ai-finance-scan:${today}`, day: today }, { eventId: 'ai-finance-scan:other', day: today }],
  ['weekly targets', targets, { eventId: `ai-weekly-targets:${monday}`, weekStart: monday }, { eventId: 'ai-weekly-targets:2026-01-05', weekStart: '2026-01-05' }],
  ['crm suggestions', suggest, { eventId: `ai-crm-suggest:${today}`, day: today }, { eventId: 'ai-crm-suggest:2026-01-05', day: '2026-01-05' }],
  ['briefing', briefing, { eventId: `ai-briefing:${today}`, day: today }, { eventId: `ai-briefing:${yesterday}`, day: yesterday }],
  ['morning round', round, { eventId: `ai-agent-scan:${today}`, day: today }, { eventId: `ai-agent-scan:${yesterday}`, day: yesterday }],
  ['agent status', status, { eventId: `ai-agent-status:${yesterday}`, day: yesterday }, { eventId: `ai-agent-status:${today}`, day: today }],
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
    expect(JSON.stringify(await res.json())).not.toMatch(/token|Bearer/i);
  });
});

describe('the finance scan route and the read identity of the AI web', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(machineConfigured).mockReturnValue(true);
  });

  it('never looks at a hydromart token header: n8n hands over no credential', async () => {
    await post(finance, cases[0][2], TOKEN, { 'x-hydromart-token': 'a'.repeat(40) });
    expect(machineReader).toHaveBeenCalledWith();
  });

  it('is skipped with 200, not 503, while the AI web has no machine account, and still notices caps', async () => {
    vi.mocked(machineConfigured).mockReturnValue(false);
    const res = await post(finance, cases[0][2]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ day: today, capsReached: ['keuangan'], skipped: 'no-read-identity' });
    expect(scanFinance).not.toHaveBeenCalled();
  });

  it('scans with the machine reader and answers the counts', async () => {
    expect(await (await post(finance, cases[0][2])).json()).toEqual({ day: today, capsReached: ['keuangan'], created: 1, unreadableDays: 0 });
  });

  it('is 503 when the machine token could not be had, or the metrics could not be read, so the alarm rings', async () => {
    vi.mocked(machineReader).mockResolvedValueOnce(null);
    expect((await post(finance, cases[0][2])).status).toBe(503);
    vi.mocked(scanFinance).mockRejectedValueOnce(new Error('the money metrics could not be read for any day'));
    expect((await post(finance, cases[0][2])).status).toBe(503);
  });
});

describe('the morning round route', () => {
  it('is 503 when an agent failed, so the alarm rings, and names it', async () => {
    vi.mocked(morningRound).mockResolvedValueOnce({ done: ['penjadwal'], skipped: {}, failed: ['kepatuhan'] });
    const res = await post(round, { eventId: `ai-agent-scan:${today}`, day: today });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ day: today, done: ['penjadwal'], skipped: {}, failed: ['kepatuhan'] });
  });
});

describe('the weekly targets route', () => {
  beforeEach(() => vi.clearAllMocks());

  it('answers the count of target proposals for the week', async () => {
    expect(await (await post(targets, cases[1][2])).json()).toEqual({ weekStart: monday, proposed: 2 });
    expect(proposeWeeklyTargets).toHaveBeenCalledWith({}, monday);
  });
});

describe('an agent that is switched off', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(machineConfigured).mockReturnValue(true);
    vi.mocked(isSwitchedOff).mockResolvedValue(true);
  });

  it('is not scanned: 200 skipped stopped, no read, no flag, no notice', async () => {
    const res = await post(finance, cases[0][2]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ day: today, skipped: 'stopped' });
    expect(isSwitchedOff).toHaveBeenCalledWith({}, 'agent:keuangan');
    expect([scanFinance, machineReader, noticeCapsReached].map((f) => vi.mocked(f).mock.calls.length)).toEqual([0, 0, 0]);
  });

  it('proposes and stores nothing for the briefing while Kepala Tim is stopped', async () => {
    const res = await post(briefing, { eventId: `ai-briefing:${today}`, day: today });
    expect(await res.json()).toEqual({ day: today, skipped: 'stopped' });
    expect(isSwitchedOff).toHaveBeenCalledWith({}, 'agent:kepala-tim');
    expect(composeAndStore).not.toHaveBeenCalled();
  });

  it('proposes no targets while Kepala Tim is stopped', async () => {
    const res = await post(targets, cases[1][2]);
    expect(await res.json()).toEqual({ weekStart: monday, skipped: 'stopped' });
    expect(isSwitchedOff).toHaveBeenCalledWith({}, 'agent:kepala-tim');
    expect(proposeWeeklyTargets).not.toHaveBeenCalled();
  });
});
