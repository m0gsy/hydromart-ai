import { beforeEach, describe, expect, it, vi } from 'vitest';

const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const BILL = '7c7c7c7c-7c7c-4c7c-8c7c-7c7c7c7c7c7c';
const P = '6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b';
const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';

const tx = vi.hoisted(() => ({
  prospect: { findMany: vi.fn() },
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

import { forgetMachineToken } from '@/lib/agents/machine';
import { waConfig } from '@/lib/wa/config';
import { fetchOpenBills, runPartnerReminders } from './partner-reminders';
import { planBillKinds } from './reminder-rules';

const cfg = waConfig({ WA3_ENABLED: 'true', WA3_ACCESS_TOKEN: 'A'.repeat(40), WA3_APP_SECRET: 's'.repeat(40), WA3_VERIFY_TOKEN: 'v'.repeat(40), WA3_PHONE_NUMBER_ID: '888999000', WA3_WABA_ID: '300400500', WA3_GRAPH_VERSION: 'v21.0', WA3_LEGAL_ENTITY_ID: ENTITY }, 'SALES');
if (!cfg.ready) throw new Error('config');
const env = { INVOICES_ENABLED: 'true', PARTNER_REMINDERS_ENABLED: 'true', HYDROMART_API_URL: 'https://api.example.test', HYDROMART_MACHINE_ID: 'ai-web', HYDROMART_MACHINE_SECRET: 'x'.repeat(30) };
// Wednesday 16 Dec 2026, 10:00 WIB. A bill due Tuesday 15 Dec: D-3 (12 Dec) is too old, D+1 is today.
const wed = new Date('2026-12-16T03:00:00Z');
const bill = (over: Record<string, unknown> = {}) => ({ id: BILL, month: '2026-11', monthLabel: 'November 2026', legalEntityName: 'PT Mitra', totalIdr: 2_500_000, dueOn: '2026-12-15', depotCodes: ['HKP-01'], ...over });

let open: () => Response;
const hd = vi.fn(async (url: URL | string, ...rest: unknown[]) => {
  const u = String(url) + (rest.length ? "" : "");
  if (u.endsWith('/auth/api/v1/auth/machine/token')) return Response.json({ tokenType: 'Bearer', accessToken: 'T'.repeat(30), expiresIn: 900 });
  return open();
});
const run = (now = wed, e: Record<string, string> = env) => runPartnerReminders({ db: {} as never, cfg, now: () => now }, e, hd as never);
const rows = () => tx.docReminder.create.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data);

beforeEach(() => {
  vi.clearAllMocks();
  forgetMachineToken();
  open = () => Response.json([bill()]);
  tx.prospect.findMany.mockResolvedValue([{ id: P }]);
  tx.docReminder.findMany.mockResolvedValue([]);
  tx.docReminder.create.mockResolvedValue({});
  crm.lockProspect.mockResolvedValue({ id: P, stage: 'WON' });
  tx.prospectPhone.count.mockResolvedValue(1);
  tx.prospectPhone.findFirst.mockResolvedValue({ e164: '+6281200000001' });
  tx.waConversation.findFirst.mockResolvedValue({ id: CHAT, contact: { id: 'c1' }, salesState: { automationPaused: false, consentDataAt: wed } });
  optout.ledgerOf.mockResolvedValue({ UTILITY: true });
  gate.automatedHistory.mockResolvedValue({ sentAt: [], unansweredTemplates: 0 });
  gate.salesPauseUntil.mockResolvedValue(null);
  send.queueOutbound.mockResolvedValue({ ok: true, messageId: 'm1' });
  send.deliver.mockResolvedValue('SENT');
});

describe('planBillKinds', () => {
  it('is D-3, D+1, D+7 with the catch-up and Sunday rules', () => {
    const k = (today: string) => planBillKinds('2026-12-15', today).map((p) => `${p.kind}${p.missed ? '!' : ''}`);
    expect(k('2026-12-11')).toEqual([]);
    expect(k('2026-12-14')).toEqual(['BEFORE3']);
    expect(k('2026-12-16')).toEqual(['BEFORE3!', 'LATE1']);
    expect(k('2026-12-22')).toEqual(['BEFORE3!', 'LATE1!', 'LATE7']);
    expect(k('2026-12-20')).toEqual([]);
  });
});

describe('fetchOpenBills', () => {
  it('reads the list with the machine token and drops malformed bills', async () => {
    open = () => Response.json([bill(), bill({ id: 'nope' }), bill({ totalIdr: '5' }), { x: 1 }]);
    const r = await fetchOpenBills(env, hd as never);
    expect(r).toMatchObject({ kind: 'ok' });
    expect(r.kind === 'ok' && r.bills.map((b) => b.id)).toEqual([BILL]);
    const call = hd.mock.calls.find(([u]) => String(u).includes('partner-bills/open'))!;
    expect(String(call[0])).toBe('https://api.example.test/payout/api/v1/external/partner-bills/open');
    expect((call[1] as RequestInit).headers).toMatchObject({ authorization: `Bearer ${'T'.repeat(30)}` });
  });
});

describe('runPartnerReminders', () => {
  it('is off without the switches or the machine account: HD is not called', async () => {
    expect(await run(wed, { ...env, PARTNER_REMINDERS_ENABLED: '' })).toBeNull();
    expect(await run(wed, { ...env, INVOICES_ENABLED: '' })).toBeNull();
    expect(hd).not.toHaveBeenCalled();
    expect(await run(wed, { ...env, HYDROMART_MACHINE_ID: '' })).toMatchObject({ hd: 'UNAVAILABLE', errors: 1 });
  });

  it('asks HD nothing on a Sunday', async () => {
    expect(await run(new Date('2026-12-20T03:00:00Z'))).toMatchObject({ hd: 'IDLE', planned: 0 });
    expect(hd).not.toHaveBeenCalled();
  });

  it('sends D+1 with the month label, amount and HD due day, and writes PARTNER_BILL rows', async () => {
    expect(await run()).toMatchObject({ hd: 'OK', bills: 1, matched: 1, unmatched: 0, planned: 2, sent: 1, missed: 1, errors: 0 });
    expect(send.queueOutbound.mock.calls[0]![1]).toMatchObject({ conversationId: CHAT, template: 'sales_pengingat_tagihan', params: ['November 2026', '2.500.000', 'Selasa, 15 Desember 2026'] });
    expect(rows()).toEqual([
      expect.objectContaining({ source: 'PARTNER_BILL', refId: BILL, kind: 'BEFORE3', status: 'SKIPPED', reason: 'MISSED' }),
      expect.objectContaining({ source: 'PARTNER_BILL', refId: BILL, kind: 'LATE1', status: 'SENT', waMessageId: 'm1', prospectId: P }),
    ]);
    expect(send.deliver).toHaveBeenCalledTimes(1);
  });

  it('does not repeat a kind that has a row', async () => {
    tx.docReminder.findMany.mockResolvedValue([{ kind: 'BEFORE3' }, { kind: 'LATE1' }]);
    expect(await run()).toMatchObject({ planned: 0, sent: 0, matched: 1 });
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });

  it('a bill paid between two runs is gone from HD, so the second run sends nothing', async () => {
    expect(await run()).toMatchObject({ sent: 1 });
    send.queueOutbound.mockClear();
    open = () => Response.json([]);
    expect(await run()).toMatchObject({ hd: 'OK', bills: 0, sent: 0 });
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });

  it('counts a bill with no prospect as unmatched and writes no row (the slots stay usable)', async () => {
    tx.prospect.findMany.mockResolvedValue([]);
    expect(await run()).toMatchObject({ matched: 0, unmatched: 1, ambiguous: 0, planned: 0, sent: 0 });
    expect(tx.docReminder.create).not.toHaveBeenCalled();
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });

  it('drops LOST prospects in the query, and two live matches are ambiguous: nothing sent, no row', async () => {
    await run();
    expect(tx.prospect.findMany.mock.calls[0]![0]).toMatchObject({ where: { onboardedDepotCode: { in: ['HKP-01'] }, stage: { not: 'LOST' } } });
    tx.prospect.findMany.mockResolvedValue([{ id: P }, { id: 'x' }]);
    tx.docReminder.create.mockClear();
    send.queueOutbound.mockClear();
    expect(await run()).toMatchObject({ matched: 0, unmatched: 0, ambiguous: 1, planned: 0, sent: 0 });
    expect(tx.docReminder.create).not.toHaveBeenCalled();
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });

  it('counts a prospect without a consented number as unmatched (NO_CONTACT)', async () => {
    tx.prospectPhone.count.mockResolvedValue(0);
    tx.prospectPhone.findFirst.mockResolvedValue(null);
    expect(await run()).toMatchObject({ matched: 0, unmatched: 1, sent: 0 });
    expect(rows().find((r) => r.kind === 'LATE1')).toMatchObject({ reason: 'NO_CONTACT' });
  });

  it('drops a bill with an impossible date, a bad month, an oversize amount or a control character, and counts it', async () => {
    open = () => Response.json([bill(), bill({ dueOn: '2026-02-31' }), bill({ month: 'Nov' }), bill({ totalIdr: 2e12 }), bill({ monthLabel: 'Nov'+String.fromCharCode(10)+'2026' }), bill({ depotCodes: ['A'+String.fromCharCode(9)+'B'] })]);
    expect(await run()).toMatchObject({ hd: 'OK', bills: 1, invalid: 5, errors: 0 });
  });

  it('403 = NOT_GRANTED: counted, no error, nothing written', async () => {
    open = () => new Response(null, { status: 403 });
    expect(await run()).toMatchObject({ hd: 'NOT_GRANTED', errors: 0, bills: 0 });
    expect(tx.docReminder.create).not.toHaveBeenCalled();
  });

  it('5xx = UNAVAILABLE after exactly one attempt, no write', async () => {
    open = () => new Response(null, { status: 503 });
    expect(await run()).toMatchObject({ hd: 'UNAVAILABLE', errors: 1 });
    expect(hd.mock.calls.filter(([u]) => String(u).includes('partner-bills/open'))).toHaveLength(1);
    expect(tx.docReminder.create).not.toHaveBeenCalled();
  });

  it('a quiet-hours wait writes nothing', async () => {
    expect(await run(new Date('2026-12-16T14:00:00Z'))).toMatchObject({ waited: 1, sent: 0 });
    expect(rows().map((r) => r.kind)).toEqual(['BEFORE3']);
  });
});
