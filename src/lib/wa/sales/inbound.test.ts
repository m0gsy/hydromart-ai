import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const tx = {
  waSalesState: { upsert: vi.fn(), findUniqueOrThrow: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  waOptout: { createMany: vi.fn(), count: vi.fn() },
  prospectPhone: { findFirst: vi.fn() },
  prospect: { findUnique: vi.fn() },
  waConversation: { updateMany: vi.fn() },
  waSequenceRun: { updateMany: vi.fn() },
  waMessage: { count: vi.fn(), update: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
};
const stopped = vi.fn(async () => 0);
const db = { killSwitch: { count: stopped } } as unknown as PrismaClient;
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (t: unknown) => unknown) => work(tx) }));
const { queueOutbound, deliver, recordStop, recordResume, ledgerOf, withdrawConsent, createIntake, bookingTurn } = vi.hoisted(() => ({
  bookingTurn: vi.fn(),
  queueOutbound: vi.fn(),
  deliver: vi.fn(),
  recordStop: vi.fn(),
  recordResume: vi.fn(),
  ledgerOf: vi.fn(),
  withdrawConsent: vi.fn(),
  createIntake: vi.fn(),
}));
vi.mock('./booking', async (original) => ({ ...(await original<typeof import('./booking')>()), bookingTurn }));
vi.mock('../send', () => ({ queueOutbound, deliver }));
vi.mock('../optout-sync', () => ({ recordStop, recordResume, ledgerOf }));
vi.mock('@/lib/crm/service', () => ({ withdrawConsent }));
vi.mock('@/lib/leads/intake', () => ({ createIntake }));

import { waConfig } from '../config';
import { SALES_CONSENT_SOURCE, SALES_CONSENT_VERSION, SALES_COPY as C } from './copy';
import { finishDue, finishProspect, processSales, purgeAbandoned, SALES_SYSTEM_ACTOR } from './inbound';

const ENTITY = '33333333-4444-4555-8666-777777777778';
const cfgR = waConfig(
  {
    WA3_ENABLED: 'true',
    WA3_ACCESS_TOKEN: 'A'.repeat(40),
    WA3_APP_SECRET: 's'.repeat(40),
    WA3_VERIFY_TOKEN: 'v'.repeat(40),
    WA3_PHONE_NUMBER_ID: '555666777',
    WA3_WABA_ID: '100200300',
    WA3_GRAPH_VERSION: 'v21.0',
    WA3_LEGAL_ENTITY_ID: ENTITY,
  },
  'SALES',
);
if (!cfgR.ready) throw new Error('test config');
const cfg = cfgR;
// Tuesday 2026-12-01 10:00 WIB: Sales at work.
const now = new Date('2026-12-01T03:00:00Z');
const CONV = '00000000-0000-4000-8000-0000000000c1';
const CONTACT = '00000000-0000-4000-8000-0000000000d1';
const PROSPECT = '00000000-0000-4000-8000-0000000000e1';
const QUEUE = '00000000-0000-4000-8000-000000000014';
const PIC = '00000000-0000-4000-8000-0000000000f1';
const deps = (over: Record<string, unknown> = {}) => ({ db, cfg, now: () => now, n8n: null, ...over });
const claimed = (body: string | null, kind: 'TEXT' | 'UNSUPPORTED' | 'INTERACTIVE' = 'TEXT') => ({ id: '00000000-0000-4000-8000-0000000000a1', conversation_id: CONV, kind, body, meta_message_id: 'wamid.IN' });
const conv = (state: 'BOT' | 'WAITING_CS' = 'BOT') => ({ id: CONV, state, contactId: CONTACT, contact: { phone: '6281234567890' } });
const row = (over: Record<string, unknown> = {}) => ({
  conversationId: CONV,
  legalEntityId: ENTITY,
  step: 'NEW',
  strikes: 0,
  name: null,
  city: null,
  capitalRange: null,
  locationOwnership: null,
  startPlan: null,
  consentDataAt: null,
  consentMarketingAt: null,
  prospectId: null,
  automationPaused: false,
  lastRef: null,
  updatedAt: new Date(now.getTime() - 60_000),
  ...over,
});
const sent = () => queueOutbound.mock.calls.map((c) => c[1] as { kind: string; text?: string; interactive?: { text: string } });

beforeEach(() => {
  vi.resetAllMocks();
  tx.waSalesState.findUniqueOrThrow.mockResolvedValue(row());
  tx.waMessage.count.mockResolvedValue(0);
  tx.waConversation.updateMany.mockResolvedValue({ count: 1 });
  tx.waSequenceRun.updateMany.mockResolvedValue({ count: 0 });
  tx.prospectPhone.findFirst.mockResolvedValue(null);
  queueOutbound.mockResolvedValue({ ok: true, messageId: 'out-1' });
  deliver.mockResolvedValue('SENT');
  ledgerOf.mockResolvedValue({});
  withdrawConsent.mockResolvedValue({ ok: true });
  createIntake.mockResolvedValue({ status: 'created', eventId: `ai-lead:${PROSPECT}`, prospectId: PROSPECT });
});

describe('processSales: the flow', () => {
  it('does nothing while off', async () => {
    expect(await processSales({ db, cfg: waConfig({}, 'SALES'), n8n: null }, claimed('halo'), conv(), now)).toBe('SKIPPED');
    expect(queueOutbound).not.toHaveBeenCalled();
  });
  it('greets a first message with buttons, stores the step, queues before it marks the message answered, then sends', async () => {
    const order: string[] = [];
    queueOutbound.mockImplementation(async () => (order.push('queue'), { ok: true, messageId: 'out-1' }));
    tx.waMessage.update.mockImplementation(async () => order.push('processed'));
    expect(await processSales(deps(), claimed('halo'), conv(), now)).toBe('DONE');
    expect(order).toEqual(['queue', 'processed']);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ kind: 'INTERACTIVE', sender: 'BOT', interactive: { type: 'buttons', text: C.greeting } });
    expect(tx.waSalesState.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ step: 'GREET', lastRef: 'wamid.IN', consentDataAt: null }) }));
    expect(tx.$queryRaw).toHaveBeenCalled(); // the row lock
    expect(deliver).toHaveBeenCalledWith(expect.anything(), 'out-1');
  });
  it('applies a tapped Lanjut: consent stamped, the name asked', async () => {
    tx.waSalesState.findUniqueOrThrow.mockResolvedValue(row({ step: 'GREET' }));
    await processSales(deps(), claimed('opt:go', 'INTERACTIVE'), conv(), now);
    expect(sent()[0]).toMatchObject({ kind: 'TEXT', text: C.askName });
    expect(tx.waSalesState.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ step: 'NAME', consentDataAt: now }) }));
  });
  it('does not apply a message twice (a re-run after a crash), and still counts it answered', async () => {
    tx.waSalesState.findUniqueOrThrow.mockResolvedValue(row({ step: 'NAME', lastRef: 'wamid.IN', consentDataAt: now }));
    await processSales(deps(), claimed('Lanjut'), conv(), now);
    expect(tx.waSalesState.update).not.toHaveBeenCalled();
    expect(queueOutbound).not.toHaveBeenCalled();
    expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: claimed('x').id }, data: { processedAt: now } });
  });
  it('stays silent while Sales holds the chat', async () => {
    await processSales(deps(), claimed('halo?'), conv('WAITING_CS'), now);
    expect(queueOutbound).not.toHaveBeenCalled();
    expect(tx.waSalesState.upsert).not.toHaveBeenCalled();
    expect(tx.waMessage.update).toHaveBeenCalled();
  });
  it('says "text only" once an hour for an image or audio', async () => {
    await processSales(deps(), claimed(null, 'UNSUPPORTED'), conv(), now);
    expect(sent()[0]).toMatchObject({ text: C.unsupported });
    queueOutbound.mockClear();
    tx.waMessage.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    await processSales(deps(), claimed(null, 'UNSUPPORTED'), conv(), now);
    expect(queueOutbound).not.toHaveBeenCalled();
  });
  it('past 20 bot lines an hour says "too many" once and does not move the flow', async () => {
    tx.waMessage.count.mockResolvedValueOnce(20).mockResolvedValueOnce(0);
    await processSales(deps(), claimed('Budi'), conv(), now);
    expect(sent().map((m) => m.text)).toEqual([C.tooMany]);
    expect(tx.waSalesState.upsert).not.toHaveBeenCalled();
    queueOutbound.mockClear();
    tx.waMessage.count.mockResolvedValueOnce(20).mockResolvedValueOnce(1);
    await processSales(deps(), claimed('Budi'), conv(), now);
    expect(queueOutbound).not.toHaveBeenCalled();
  });
});

describe('processSales: STOP and MULAI', () => {
  it.each([['STOP'], [' stop. '], ['Berhenti'], ['UNSUB']])('%j writes the local ledger (both purposes, number 3 rows), confirms, and syncs nothing', async (word) => {
    await processSales(deps(), claimed(word), conv(), now);
    expect(recordStop).toHaveBeenCalledWith(tx, ENTITY, '6281234567890', 'wamid.IN', now, 'SALES');
    // SA-5: every live sequence of the chat ends with the STOP, in the same transaction.
    expect(tx.waSequenceRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { conversationId: CONV, state: 'ACTIVE' }, data: expect.objectContaining({ state: 'STOPPED', stopReason: 'STOP' }) }));
    expect(sent().map((m) => m.text)).toEqual([C.stopped]);
    expect(tx.waSalesState.upsert).not.toHaveBeenCalled();
  });
  it('forgets a chat with no prospect yet (answers and both consents) in the same transaction as the ledger rows', async () => {
    await processSales(deps(), claimed('stop'), conv(), now);
    expect(tx.waSalesState.updateMany).toHaveBeenCalledWith({
      where: { conversationId: CONV, prospectId: null },
      data: expect.objectContaining({ step: 'NEW', name: null, city: null, consentDataAt: null, consentMarketingAt: null, lastRef: null }),
    });
  });
  it('withdraws the consent of the prospect that holds the phone, once, under the system actor', async () => {
    tx.prospectPhone.findFirst.mockResolvedValue({ id: 'phone-1' });
    await processSales(deps(), claimed('stop'), conv('WAITING_CS'), now);
    expect(tx.prospectPhone.findFirst).toHaveBeenCalledWith({ where: { e164: '+6281234567890', consent: true, withdrawnAt: null }, select: { id: true } });
    expect(withdrawConsent).toHaveBeenCalledWith({ db, legalEntityIds: [ENTITY], actor: SALES_SYSTEM_ACTOR, now }, 'phone-1');
    expect(SALES_SYSTEM_ACTOR).toBe('00000000-0000-4000-8000-000000000023');
  });
  it('still records the STOP when the bot is over its hourly limit, with no reply', async () => {
    tx.waMessage.count.mockResolvedValue(20);
    await processSales(deps(), claimed('stop'), conv(), now);
    expect(recordStop).toHaveBeenCalled();
    expect(queueOutbound).not.toHaveBeenCalled();
  });
  it('MULAI restores only what was revoked; a number that never stopped gets the flow', async () => {
    ledgerOf.mockResolvedValue({ UTILITY: false, MARKETING: false });
    recordResume.mockResolvedValue(true);
    tx.waOptout.count.mockResolvedValue(1); // once said Boleh
    await processSales(deps(), claimed('mulai'), conv(), now);
    expect(tx.waOptout.count).toHaveBeenCalledWith({ where: { phone: '6281234567890', purpose: 'MARKETING', granted: true, source: 'BUTTON' } });
    expect(recordResume).toHaveBeenCalledWith(tx, ENTITY, '6281234567890', 'wamid.IN', now, ['UTILITY', 'MARKETING'], 'SALES');
    expect(sent().map((m) => m.text)).toEqual([C.resumed]);
    // never said Boleh (Tidak usah, or never asked): MULAI brings back the service purpose only, no marketing opt-in out of thin air
    tx.waOptout.count.mockResolvedValue(0);
    recordResume.mockClear();
    await processSales(deps(), claimed('mulai'), conv(), now);
    expect(recordResume.mock.calls[0]![5]).toEqual(['UTILITY']);
    queueOutbound.mockClear();
    queueOutbound.mockClear();
    recordResume.mockResolvedValue(false);
    ledgerOf.mockResolvedValue({});
    await processSales(deps(), claimed('mulai'), conv(), now);
    expect(sent()[0]).toMatchObject({ kind: 'INTERACTIVE' }); // the greeting
  });
});

describe('processSales: the end of the flow', () => {
  const answered = { step: 'MARKETING', consentDataAt: new Date('2026-12-01T02:50:00Z'), name: 'Budi Santoso', city: 'Bekasi', capitalRange: 'R100_250M', locationOwnership: 'RENTED', startPlan: 'M1_3' };
  const done = (over: Record<string, unknown> = {}) => row({ ...answered, step: 'DONE', lastRef: 'wamid.IN', ...over });
  beforeEach(() => {
    // the state after the flow step; finishProspect reads it again
    tx.waSalesState.findUnique.mockResolvedValue({ ...done(), conversation: { contact: { phone: '6281234567890' } } });
    tx.waSalesState.findUniqueOrThrow.mockResolvedValue(row(answered));
  });

  it('Boleh: a marketing opt-in row born pushed, the prospect through the intake (WA_NUMBER_3, phone consent), the chat to Sales, then the thank-you', async () => {
    tx.waSalesState.findUnique.mockResolvedValue({ ...done({ consentMarketingAt: now }), conversation: { contact: { phone: '6281234567890' } } }); // the step wrote it
    const order: string[] = [];
    createIntake.mockImplementation(async () => (order.push('intake'), { status: 'created', eventId: 'e', prospectId: PROSPECT }));
    queueOutbound.mockImplementation(async () => (order.push('queue'), { ok: true, messageId: 'out-1' }));
    await processSales(deps(), claimed('opt:mkt:yes', 'INTERACTIVE'), conv(), now);
    expect(tx.waOptout.createMany).toHaveBeenCalledWith({
      data: [{ legalEntityId: ENTITY, phone: '6281234567890', purpose: 'MARKETING', granted: true, source: 'BUTTON', sourceRef: 'wamid.IN:MARKETING', recordedAt: now, pushedAt: now }],
      skipDuplicates: true,
    });
    expect(createIntake).toHaveBeenCalledWith(
      db,
      ENTITY,
      { fullName: 'Budi Santoso', phone: '+6281234567890', city: 'Bekasi', province: '', capitalRange: 'R100_250M', locationOwnership: 'RENTED', startPlan: 'M1_3', src: null },
      now,
      expect.objectContaining({ source: 'WA_NUMBER_3', consent: { source: SALES_CONSENT_SOURCE, version: SALES_CONSENT_VERSION }, formConsentVersion: SALES_CONSENT_VERSION, formConsentAt: answered.consentDataAt, createNote: 'WhatsApp nomor 3' }),
    );
    // only the pointer stays
    expect(tx.waSalesState.update).toHaveBeenLastCalledWith({ where: { conversationId: CONV }, data: expect.objectContaining({ prospectId: PROSPECT, name: null, city: null, capitalRange: null, locationOwnership: null, startPlan: null }) });
    expect(tx.waConversation.updateMany).toHaveBeenCalledWith({ where: { id: CONV, state: 'BOT' }, data: { state: 'WAITING_CS', handoffAt: now } });
    expect(sent().map((m) => m.text)).toEqual([C.doneInHours]);
    expect(order).toEqual(['intake', 'queue']);
  });
  it('Tidak usah: no ledger row and no consent on the phone (only being answered by Sales)', async () => {
    await processSales(deps(), claimed('opt:mkt:no', 'INTERACTIVE'), conv(), now);
    expect(tx.waOptout.createMany).not.toHaveBeenCalled();
    expect(createIntake.mock.calls[0]![4]).toMatchObject({ source: 'WA_NUMBER_3', consent: null });
  });
  it('a phone that already belongs to a prospect is linked, not edited, and the chat goes to that prospect PIC', async () => {
    createIntake.mockResolvedValue({ status: 'repeat', prospectId: PROSPECT });
    tx.prospect.findUnique.mockResolvedValue({ picAccountId: PIC });
    await processSales(deps(), claimed('opt:mkt:yes', 'INTERACTIVE'), conv(), now);
    expect(tx.waConversation.updateMany).toHaveBeenCalledWith({ where: { id: CONV, state: 'BOT' }, data: { state: 'WAITING_CS', handoffAt: now, assignedTo: PIC } });
    tx.waConversation.updateMany.mockClear();
    tx.prospect.findUnique.mockResolvedValue({ picAccountId: QUEUE });
    await processSales(deps(), claimed('opt:mkt:yes', 'INTERACTIVE'), conv(), now);
    expect(tx.waConversation.updateMany).toHaveBeenCalledWith({ where: { id: CONV, state: 'BOT' }, data: { state: 'WAITING_CS', handoffAt: now } });
  });
  it('a failed prospect keeps the message unanswered and the state DONE for the sweep to finish', async () => {
    createIntake.mockRejectedValue(new Error('boom'));
    await expect(processSales(deps(), claimed('opt:mkt:yes', 'INTERACTIVE'), conv(), now)).rejects.toThrow('boom');
    expect(tx.waMessage.update).not.toHaveBeenCalled();
    expect(queueOutbound).not.toHaveBeenCalled();
  });
  it('two wrong answers before a name or city only hand the chat over: no prospect', async () => {
    tx.waSalesState.findUniqueOrThrow.mockResolvedValue(row({ step: 'NAME', strikes: 1, consentDataAt: now }));
    await processSales(deps(), claimed('@@'), conv(), now);
    expect(createIntake).not.toHaveBeenCalled();
    expect(tx.waConversation.updateMany).toHaveBeenCalledWith({ where: { id: CONV, state: 'BOT' }, data: { state: 'WAITING_CS', handoffAt: now } });
    expect(sent().map((m) => m.text)).toEqual([C.secondStrike]);
  });
});

describe('AI-17: the Kode line of the first message', () => {
  const first = 'Halo, saya tertarik jadi calon mitra Hydromart. Kode: Meta-Nov';
  it('is stored from the very first message when ATTRIBUTION_ENABLED is set', async () => {
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    await processSales(deps(), claimed(first), conv(), now);
    expect(tx.waSalesState.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ step: 'GREET', srcCode: 'meta-nov' }) }));
    vi.unstubAllEnvs();
  });
  it('is not stored while it is blank, and not from a later message', async () => {
    await processSales(deps(), claimed(first), conv(), now);
    expect(tx.waSalesState.update.mock.calls[0]![0].data).not.toHaveProperty('srcCode');
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    tx.waSalesState.findUniqueOrThrow.mockResolvedValue(row({ step: 'GREET' }));
    tx.waSalesState.update.mockClear();
    await processSales(deps(), claimed(first), conv(), now);
    expect(tx.waSalesState.update.mock.calls[0]![0].data).not.toHaveProperty('srcCode');
    vi.unstubAllEnvs();
  });
});

describe('finishProspect, finishDue and purgeAbandoned', () => {
  it.each([
    ['not finished yet', { step: 'CITY' }],
    ['already a prospect', { prospectId: PROSPECT }],
    ['no consent', { consentDataAt: null }],
    ['no name', { name: null }],
  ])('does nothing when the state is %s', async (_n, over) => {
    tx.waSalesState.findUnique.mockResolvedValue({ ...row({ step: 'DONE', consentDataAt: now, name: 'Budi', city: 'Bekasi', ...over }), conversation: { contact: { phone: '6281234567890' } } });
    expect(await finishProspect(deps(), CONV, now)).toBeNull();
    expect(createIntake).not.toHaveBeenCalled();
  });
  it('the sweep finishes what is DONE with no prospect, and does nothing while off', async () => {
    tx.$queryRaw.mockResolvedValue([{ conversation_id: CONV }]);
    tx.waSalesState.findUnique.mockResolvedValue({ ...row({ step: 'DONE', consentDataAt: now, name: 'Budi', city: 'Bekasi' }), conversation: { contact: { phone: '6281234567890' } } });
    expect(await finishDue(deps())).toBe(1);
    expect(createIntake).toHaveBeenCalledOnce();
    expect(await finishDue({ db, cfg: waConfig({}, 'SALES'), n8n: null })).toBe(0);
    expect((tx.$queryRaw.mock.calls[0]![0] as string[]).join('?')).toContain('SET "updated_at" = now()'); // claimed with a backoff
  });
  it.each([[{ MARKETING: false }], [{ UTILITY: false }]])('makes no prospect when the newest ledger row is a STOP %j (STOP between DONE and the sweep)', async (ledger) => {
    tx.waSalesState.findUnique.mockResolvedValue({ ...row({ step: 'DONE', consentDataAt: now, name: 'Budi', city: 'Bekasi' }), conversation: { contact: { phone: '6281234567890' } } });
    ledgerOf.mockResolvedValue(ledger);
    expect(await finishProspect(deps(), CONV, now)).toBeNull();
    expect(createIntake).not.toHaveBeenCalled();
  });
  it('AI-17: hands the Kode tag to attribution as a WhatsApp lead, and only while ATTRIBUTION_ENABLED is set', async () => {
    const done = { ...row({ step: 'DONE', consentDataAt: now, name: 'Budi', city: 'Bekasi', srcCode: 'meta-nov' }), conversation: { contact: { phone: '6281234567890' } } };
    tx.waSalesState.findUnique.mockResolvedValue(done);
    await finishProspect(deps(), CONV, now);
    expect(createIntake.mock.calls[0]![4]).not.toHaveProperty('attribution');
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    await finishProspect(deps(), CONV, now);
    expect(createIntake.mock.calls[1]![4]).toMatchObject({ attribution: { channel: 'WHATSAPP', srcCode: 'meta-nov' } });
    expect(tx.waSalesState.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ srcCode: null, prospectId: PROSPECT }) }));
    vi.unstubAllEnvs();
  });
  it('deletes an unfinished answer set after 30 days, never a DONE one', async () => {
    tx.$executeRaw.mockResolvedValue(2);
    expect(await purgeAbandoned(deps())).toBe(2);
    const sql = (tx.$executeRaw.mock.calls[1]![0] as string[]).join('?');
    expect(sql).toContain("interval '30 days'");
    expect(sql).toContain('"prospect_id" IS NULL');
    expect(sql).not.toContain("<> 'DONE'"); // a DONE one without a prospect goes too, after its chat is handed to Sales
    const handoff = (tx.$executeRaw.mock.calls[0]![0] as string[]).join('?');
    expect(handoff).toContain(`"state" = 'WAITING_CS'`);
  });
});

describe('processSales: the bookings, and Penjadwal stopped by a person', () => {
  beforeEach(() => {
    vi.stubEnv('SALES_BOOKING_ENABLED', 'true');
    vi.stubEnv('SALES_BOOKING_SECRET', 'b'.repeat(40));
    bookingTurn.mockResolvedValue([{ kind: 'TEXT', text: 'jadwal' }]);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('answers JADWAL and BATAL while it runs', async () => {
    await processSales(deps(), claimed('JADWAL'), conv(), now);
    await processSales(deps(), claimed('BATAL'), conv(), now);
    expect(bookingTurn.mock.calls.map((c) => c[2].type)).toEqual(['LIST', 'CANCEL']);
  });

  it('offers and takes no slot while stopped, but still cancels a booking', async () => {
    stopped.mockResolvedValue(1);
    await processSales(deps(), claimed('JADWAL'), conv('WAITING_CS'), now);
    await processSales(deps(), claimed(`opt:slot:${PIC}`, 'INTERACTIVE'), conv('WAITING_CS'), now);
    expect(bookingTurn).not.toHaveBeenCalled();
    await processSales(deps(), claimed('BATAL'), conv('WAITING_CS'), now);
    expect(bookingTurn.mock.calls.map((c) => c[2].type)).toEqual(['CANCEL']);
    expect(stopped).toHaveBeenLastCalledWith({ where: { scope: 'agent:penjadwal', engaged: true } });
  });

  it('ends a finished flow with the offer of a talk, and without it while stopped', async () => {
    const answered = { step: 'MARKETING', consentDataAt: now, name: 'Budi Santoso', city: 'Bekasi', capitalRange: 'R100_250M', locationOwnership: 'RENTED', startPlan: 'M1_3' };
    tx.waSalesState.findUniqueOrThrow.mockResolvedValue(row(answered));
    await processSales(deps(), claimed('opt:mkt:no', 'INTERACTIVE'), conv(), now);
    const running = sent().length;
    expect(JSON.stringify(sent())).toContain('opt:sched');
    queueOutbound.mockClear();
    stopped.mockResolvedValue(1);
    await processSales(deps(), claimed('opt:mkt:no', 'INTERACTIVE'), conv(), now);
    expect(sent()).toHaveLength(running - 1);
    expect(JSON.stringify(sent())).not.toContain('opt:sched');
  });
});
