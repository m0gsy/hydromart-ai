import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/docs/reminders', () => ({ runInvoiceReminders: vi.fn() }));
vi.mock('@/lib/docs/partner-reminders', () => ({ runPartnerReminders: vi.fn() }));
import { runPartnerReminders } from '@/lib/docs/partner-reminders';
import { runInvoiceReminders } from '@/lib/docs/reminders';
import { n8nConfig } from '@/lib/events/config';
import { wibDate } from '@/lib/read/format';
import { POST } from './route';

const post = (body: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://aiweb:3000/api/internal/n8n/doc-reminders', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const good = () => ({ eventId: `doc-reminders:${wibDate(new Date())}` });
const counts = { day: '2026-12-02', planned: 1, sent: 1, skipped: 0, missed: 0, waited: 0, errors: 0, failed: 0 };

describe('POST /api/internal/n8n/doc-reminders', () => {
  beforeEach(() => {
    vi.mocked(runInvoiceReminders).mockReset();
    vi.mocked(runInvoiceReminders).mockResolvedValue(counts);
    vi.mocked(runPartnerReminders).mockReset();
    vi.mocked(runPartnerReminders).mockResolvedValue(null);
  });

  it('refuses a call without the n8n token, or with a wrong one', async () => {
    expect((await post(good(), null)).status).toBe(401);
    expect((await post(good(), 'x'.repeat(40))).status).toBe(401);
    expect(runInvoiceReminders).not.toHaveBeenCalled();
  });

  it('is 503 when n8n is not configured', async () => {
    vi.mocked(n8nConfig).mockReturnValueOnce(null);
    expect((await post(good())).status).toBe(503);
  });

  it('is 413 for a body over 4 KB', async () => {
    expect((await post({ eventId: 'x'.repeat(5000) })).status).toBe(413);
    expect(runInvoiceReminders).not.toHaveBeenCalled();
  });

  it.each([
    ['not JSON', 'nope'],
    ['no event id', {}],
    ['yesterday', { eventId: 'doc-reminders:2026-01-05' }],
    ['another workflow', { eventId: `sales-weekly:${new Date().toISOString().slice(0, 10)}` }],
  ])('refuses %s with 400', async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(runInvoiceReminders).not.toHaveBeenCalled();
  });

  it('answers counts only', async () => {
    const res = await post(good());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(counts);
  });

  it('answers its off shape when the switch is off', async () => {
    vi.mocked(runInvoiceReminders).mockResolvedValue(null);
    const res = await post(good());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ off: true });
  });

  it('is 503 when the legal entity failed or the run threw, and still 200 with the count of invoices that failed', async () => {
    vi.mocked(runInvoiceReminders).mockResolvedValue({ ...counts, failed: 1 });
    expect((await post(good())).status).toBe(503);
    vi.mocked(runInvoiceReminders).mockRejectedValue(new Error('db'));
    expect((await post(good())).status).toBe(503);
    vi.mocked(runInvoiceReminders).mockResolvedValue({ ...counts, errors: 2 });
    const res = await post(good());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ errors: 2 });
  });

  it('adds the partner counts (AI-25d), and HD trouble there is never a 503', async () => {
    const partner = { ...counts, hd: 'NOT_GRANTED', bills: 0, matched: 0, unmatched: 0 };
    vi.mocked(runPartnerReminders).mockResolvedValue(partner as never);
    expect(await (await post(good())).json()).toEqual({ ...counts, partner });
    vi.mocked(runPartnerReminders).mockRejectedValue(new Error('hd'));
    const res = await post(good());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ partner: { hd: 'UNAVAILABLE' } });
    vi.mocked(runInvoiceReminders).mockResolvedValue(null);
    vi.mocked(runPartnerReminders).mockResolvedValue(partner as never);
    expect(await (await post(good())).json()).toEqual({ off: true, partner });
  });
});
