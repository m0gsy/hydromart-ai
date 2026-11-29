import { beforeEach, describe, expect, it, vi } from 'vitest';

const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const INV = '7c7c7c7c-7c7c-4c7c-8c7c-7c7c7c7c7c7c';
const P = '6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b';
const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';

const tx = vi.hoisted(() => ({
  invoice: { findUnique: vi.fn() },
  docReminder: { findMany: vi.fn(), create: vi.fn() },
  prospectPhone: { findFirst: vi.fn(), count: vi.fn() },
  waConversation: { findFirst: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (t: typeof tx) => unknown) => work(tx) }));
const crm = vi.hoisted(() => ({ lockProspect: vi.fn() }));
vi.mock('@/lib/crm/service', () => crm);
const send = vi.hoisted(() => ({ queueOutbound: vi.fn(), deliver: vi.fn() }));
vi.mock('@/lib/wa/send', () => send);
const optout = vi.hoisted(() => ({ ledgerOf: vi.fn() }));
vi.mock('@/lib/wa/optout-sync', () => optout);
const gate = vi.hoisted(() => ({ automatedHistory: vi.fn(), lockLine: vi.fn(), salesPauseUntil: vi.fn() }));
vi.mock('@/lib/wa/sales/gate', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/sales/gate')>()), ...gate }));

import { waConfig } from '@/lib/wa/config';
import { runInvoiceReminders } from './reminders';

const cfg = waConfig({ WA3_ENABLED: 'true', WA3_ACCESS_TOKEN: 'A'.repeat(40), WA3_APP_SECRET: 's'.repeat(40), WA3_VERIFY_TOKEN: 'v'.repeat(40), WA3_PHONE_NUMBER_ID: '888999000', WA3_WABA_ID: '300400500', WA3_GRAPH_VERSION: 'v21.0', WA3_LEGAL_ENTITY_ID: ENTITY }, 'SALES');
if (!cfg.ready) throw new Error('config');
const env = { INVOICES_ENABLED: 'true', INVOICE_REMINDERS_ENABLED: 'true' };
// Wednesday 16 Dec 2026, 10:00 WIB: the due day of the invoice below, inside the sending hours.
const wed = new Date('2026-12-16T03:00:00Z');
const run = (now = wed, e: Record<string, string> = env) => runInvoiceReminders({ db: {} as never, cfg, now: () => now }, e);
const invoice = (over: Record<string, unknown> = {}) => ({ status: 'ISSUED', number: 'HKP/INV/2026/00007', totalIdr: 15_000_000n, dueOn: '2026-12-16', issueDate: '2026-12-02', prospectId: P, ...over });
const rows = () => tx.docReminder.create.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data);

beforeEach(() => {
  vi.clearAllMocks();
  // The candidate list is the one query that names the invoices table; the row locks answer nothing.
  tx.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => (strings.join('').includes('FROM "invoices" i') ? [{ id: INV }] : []));
  tx.invoice.findUnique.mockResolvedValue(invoice());
  tx.docReminder.findMany.mockResolvedValue([]);
  tx.docReminder.create.mockResolvedValue({});
  crm.lockProspect.mockResolvedValue({ id: P, stage: 'NEGOTIATION' });
  tx.prospectPhone.findFirst.mockResolvedValue({ e164: '+6281200000001' });
  tx.prospectPhone.count.mockResolvedValue(0);
  tx.waConversation.findFirst.mockResolvedValue({ id: CHAT, contact: { id: 'c1' }, salesState: { automationPaused: false, consentDataAt: wed } });
  optout.ledgerOf.mockResolvedValue({ UTILITY: true });
  gate.automatedHistory.mockResolvedValue({ sentAt: [], unansweredTemplates: 0 });
  gate.salesPauseUntil.mockResolvedValue(null);
  send.queueOutbound.mockResolvedValue({ ok: true, messageId: 'm1' });
  send.deliver.mockResolvedValue('SENT');
});

describe('runInvoiceReminders', () => {
  it('is off without both switches: nothing read, written or sent', async () => {
    expect(await run(wed, {})).toBeNull();
    expect(await run(wed, { INVOICE_REMINDERS_ENABLED: 'true' })).toBeNull();
    expect(await run(wed, { INVOICES_ENABLED: 'true' })).toBeNull();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });

  it('plans nothing on a Sunday', async () => {
    expect(await run(new Date('2026-12-20T03:00:00Z'))).toMatchObject({ day: '2026-12-20', planned: 0, sent: 0 });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('sends the due-day reminder as the UTILITY template with number, amount and date, writes the row and delivers once', async () => {
    expect(await run()).toMatchObject({ planned: 2, sent: 1, missed: 1, errors: 0 });
    expect(send.queueOutbound).toHaveBeenCalledTimes(1);
    expect(send.queueOutbound.mock.calls[0]![1]).toMatchObject({ conversationId: CHAT, sender: 'SYSTEM', sequence: 'INVOICE_REMINDER', kind: 'TEMPLATE', template: 'sales_pengingat_tagihan', params: ['HKP/INV/2026/00007', '15.000.000', 'Rabu, 16 Desember 2026'] });
    expect(rows()).toEqual([
      expect.objectContaining({ kind: 'BEFORE3', status: 'SKIPPED', reason: 'MISSED' }),
      expect.objectContaining({ kind: 'DUE', status: 'SENT', reason: null, waMessageId: 'm1', dueDay: '2026-12-16', source: 'INVOICE', refId: INV }),
    ]);
    expect(send.deliver).toHaveBeenCalledTimes(1);
  });

  it('does not repeat a kind that has a row', async () => {
    tx.docReminder.findMany.mockResolvedValue([{ kind: 'BEFORE3' }, { kind: 'DUE' }]);
    expect(await run()).toMatchObject({ planned: 0, sent: 0 });
    expect(send.queueOutbound).not.toHaveBeenCalled();
    expect(tx.docReminder.create).not.toHaveBeenCalled();
  });

  it('stops for a PAID or VOID invoice (read again inside the transaction)', async () => {
    tx.invoice.findUnique.mockResolvedValue(invoice({ status: 'PAID' }));
    await run();
    expect(rows().map((r) => [r.kind, r.status, r.reason])).toEqual([['BEFORE3', 'SKIPPED', 'PAID'], ['DUE', 'SKIPPED', 'PAID']]);
    tx.docReminder.create.mockClear();
    tx.invoice.findUnique.mockResolvedValue(invoice({ status: 'VOID' }));
    await run();
    expect(rows().map((r) => r.reason)).toEqual(['VOID', 'VOID']);
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });

  it.each([
    ['a LOST stage', () => crm.lockProspect.mockResolvedValue({ id: P, stage: 'LOST' }), 'STOPPED'],
    ['a revoked UTILITY ledger', () => optout.ledgerOf.mockResolvedValue({ UTILITY: false }), 'STOPPED'],
    ['no consented number', () => tx.prospectPhone.findFirst.mockResolvedValue(null), 'NO_CONTACT'],
    ['a withdrawn number', () => (tx.prospectPhone.findFirst.mockResolvedValue(null), tx.prospectPhone.count.mockResolvedValue(1)), 'NO_CONSENT'],
    ['no chat of the person', () => tx.waConversation.findFirst.mockResolvedValue(null), 'NO_CONTACT'],
    ['no data consent', () => tx.waConversation.findFirst.mockResolvedValue({ id: CHAT, contact: { id: 'c1' }, salesState: { automationPaused: false, consentDataAt: null } }), 'NO_CONSENT'],
  ])('skips with a code for %s and sends nothing', async (_name, arrange, reason) => {
    arrange();
    await run();
    expect(rows().find((r) => r.kind === 'DUE')).toMatchObject({ status: 'SKIPPED', reason });
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });

  it('waits without a row outside the sending hours and inside the 24 h limit (a later run tries again)', async () => {
    expect(await run(new Date('2026-12-16T14:30:00Z'))).toMatchObject({ waited: 1, sent: 0 }); // 21:30 WIB
    gate.automatedHistory.mockResolvedValue({ sentAt: [new Date('2026-12-16T01:00:00Z')], unansweredTemplates: 0 });
    expect(await run()).toMatchObject({ waited: 1, sent: 0 });
    expect(rows().filter((r) => r.kind === 'DUE')).toEqual([]);
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });

  it('waits (no row) while a Sales person is handling the chat, and goes once the 72 h pause is over', async () => {
    gate.salesPauseUntil.mockResolvedValue(new Date(wed.getTime() + 3_600_000));
    expect(await run()).toMatchObject({ waited: 1, sent: 0 });
    expect(rows().filter((r) => r.kind === 'DUE')).toEqual([]);
    expect(send.queueOutbound).not.toHaveBeenCalled();
    gate.salesPauseUntil.mockResolvedValue(new Date(wed.getTime() - 1000));
    expect(await run()).toMatchObject({ sent: 1 });
  });

  it('writes MISSED for every kind dated before the issue day, so a late-issued invoice reaches LATE7', async () => {
    tx.invoice.findUnique.mockResolvedValue(invoice({ dueOn: '2026-12-02', issueDate: '2026-12-16' }));
    expect(await run()).toMatchObject({ planned: 4, missed: 4, sent: 0 });
    expect(rows().map((r) => [r.kind, r.status, r.reason])).toEqual([
      ['BEFORE3', 'SKIPPED', 'MISSED'],
      ['DUE', 'SKIPPED', 'MISSED'],
      ['LATE3', 'SKIPPED', 'MISSED'],
      ['LATE7', 'SKIPPED', 'MISSED'],
    ]);
  });

  it('is exempt from the 3/7 d limit: three messages this week do not hold it back', async () => {
    gate.automatedHistory.mockResolvedValue({ sentAt: [new Date('2026-12-15T03:00:00Z'), new Date('2026-12-14T03:00:00Z'), new Date('2026-12-12T03:00:00Z')], unansweredTemplates: 0 });
    expect(await run()).toMatchObject({ sent: 1 });
  });

  it('waits when the category cap refuses, writes a FAILED row for an invalid message, and a STOP in the queue skips', async () => {
    send.queueOutbound.mockResolvedValue({ ok: false, refusal: 'CAP' });
    expect(await run()).toMatchObject({ waited: 1, sent: 0 });
    expect(rows().filter((r) => r.kind === 'DUE')).toEqual([]);
    send.queueOutbound.mockResolvedValue({ ok: false, refusal: 'STOPPED' });
    await run();
    expect(rows().find((r) => r.kind === 'DUE')).toMatchObject({ status: 'SKIPPED', reason: 'STOPPED' });
    send.queueOutbound.mockResolvedValue({ ok: false, refusal: 'INVALID' });
    expect(await run()).toMatchObject({ errors: 1 });
    expect(rows().filter((r) => r.kind === 'DUE').at(-1)).toMatchObject({ status: 'FAILED', reason: 'GATE' });
  });

  it('counts an invoice that rolled back as an error and goes on; a failed list is a failed entity', async () => {
    tx.invoice.findUnique.mockRejectedValue(new Error('db'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await run()).toMatchObject({ errors: 1, sent: 0, failed: 0 });
    tx.$queryRaw.mockReset().mockRejectedValue(new Error('db'));
    expect(await run()).toMatchObject({ failed: 1 });
  });
});
