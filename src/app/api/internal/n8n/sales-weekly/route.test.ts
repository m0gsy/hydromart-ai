import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/sales-weekly', () => ({ runSalesWeekly: vi.fn() }));
import { n8nConfig } from '@/lib/events/config';
import { lastWeekStart } from '@/lib/crm/weekly';
import { runSalesWeekly } from '@/lib/sales-weekly';
import { POST } from './route';

const WEEK = lastWeekStart(new Date());
const post = (body: unknown, token: string | null = TOKEN) =>
  POST(
    new Request('http://aiweb:3000/api/internal/n8n/sales-weekly', {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
const good = { eventId: `sales-weekly:${WEEK}`, weekStart: WEEK };
const ID = '00000000-0000-4000-8000-000000000001';

describe('POST /api/internal/n8n/sales-weekly', () => {
  beforeEach(() => {
    vi.mocked(runSalesWeekly).mockReset();
    vi.mocked(runSalesWeekly).mockResolvedValue({ weekStart: WEEK, legalEntityIds: [ID], made: 1, skipped: 0, failed: 0 });
  });

  it('refuses a call without n8n token, or with a wrong one', async () => {
    expect((await post(good, null)).status).toBe(401);
    expect((await post(good, 'x'.repeat(40))).status).toBe(401);
    expect(runSalesWeekly).not.toHaveBeenCalled();
  });

  it('is 503 when n8n is not configured', async () => {
    vi.mocked(n8nConfig).mockReturnValueOnce(null);
    expect((await post(good)).status).toBe(503);
  });

  it.each([
    ['not JSON', 'nope'],
    ['no body fields', {}],
    ['a week that is not a Monday', { eventId: 'sales-weekly:2026-11-24', weekStart: '2026-11-24' }],
    ['a Monday that is not the one just ended', { eventId: 'sales-weekly:2026-01-05', weekStart: '2026-01-05' }],
    ['an event id of another week', { eventId: 'sales-weekly:2026-01-05', weekStart: WEEK }],
    ['an impossible date', { eventId: 'sales-weekly:2026-02-30', weekStart: '2026-02-30' }],
  ])('refuses %s', async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(runSalesWeekly).not.toHaveBeenCalled();
  });

  it('answers ids and counts of runs, never a number of the report', async () => {
    const res = await post(good);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ weekStart: WEEK, legalEntityIds: [ID], made: 1, skipped: 0, failed: 0 });
  });

  it('still answers the entities made when only some failed, with the count that failed', async () => {
    vi.mocked(runSalesWeekly).mockResolvedValue({ weekStart: WEEK, legalEntityIds: [ID], made: 1, skipped: 0, failed: 2 });
    const res = await post(good);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ legalEntityIds: [ID], failed: 2 });
  });

  it('is 503 when every legal entity failed, or nothing could be read', async () => {
    vi.mocked(runSalesWeekly).mockResolvedValue({ weekStart: WEEK, legalEntityIds: [], made: 0, skipped: 0, failed: 1 });
    expect((await post(good)).status).toBe(503);
    vi.mocked(runSalesWeekly).mockRejectedValue(new Error('db'));
    expect((await post(good)).status).toBe(503);
  });
});
