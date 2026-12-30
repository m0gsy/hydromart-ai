import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const tx = {
  waInboundEvent: { createMany: vi.fn() },
  waContact: { upsert: vi.fn() },
  waConversation: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  waMessage: { create: vi.fn(), update: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
  waMenuSession: { findUnique: vi.fn(), upsert: vi.fn() },
  waTemplate: { updateMany: vi.fn() },
  hdEvent: { count: vi.fn(), createMany: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
};
const stopped = vi.fn();
const db = { $transaction: (work: (t: unknown) => unknown) => work(tx), killSwitch: { count: stopped } } as unknown as PrismaClient;
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (t: unknown) => unknown) => work(tx) }));
const { queueOutbound, deliver, recordStop, recordResume, ledgerOf, pushDue, lookupOrders, fetchDepots } = vi.hoisted(() => ({
  queueOutbound: vi.fn(),
  deliver: vi.fn(),
  recordStop: vi.fn(),
  recordResume: vi.fn(),
  ledgerOf: vi.fn(),
  pushDue: vi.fn(),
  lookupOrders: vi.fn(),
  fetchDepots: vi.fn(),
}));
vi.mock('./send', () => ({ queueOutbound, deliver }));
vi.mock('./optout-sync', () => ({ recordStop, recordResume, ledgerOf, pushDue }));
vi.mock('./orders-client', () => ({ lookupOrders }));
vi.mock('./hd', () => ({ fetchDepots }));
const flow = vi.hoisted(() => ({ startOrder: vi.fn(), orderTap: vi.fn(), orderText: vi.fn(), batal: vi.fn(), dropDraft: vi.fn(), endOpenDraft: vi.fn(), keepIds: vi.fn(), scrubStrayPin: vi.fn() }));
vi.mock('./order-flow', () => flow);

import { waConfig } from './config';
import { COPY } from './copy';
import { processBacklog, processInbound, receive } from './inbound';
import { locationRequest, ORDER_COPY, placedText, receiptHint, RECEIPT_AT } from './order-wa';

const ENV = {
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'A'.repeat(40),
  WA2_APP_SECRET: 's'.repeat(40),
  WA2_VERIFY_TOKEN: 'v'.repeat(40),
  WA2_PHONE_NUMBER_ID: '555666777',
  WA2_WABA_ID: '100200300',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777777',
};
const cfgR = waConfig(ENV);
if (!cfgR.ready) throw new Error('test config');
const cfg = cfgR;
// Tuesday 2026-12-01 10:00 WIB: inside CS hours.
const now = new Date('2026-12-01T03:00:00Z');
const MSG = '00000000-0000-4000-8000-0000000000a1';
const CONV = '00000000-0000-4000-8000-0000000000c1';
const CONTACT = '00000000-0000-4000-8000-0000000000d1';
const deps = (over: Record<string, unknown> = {}) => ({ db, cfg, now: () => now, n8n: { origin: 'http://n8n:5678', token: 't'.repeat(40) }, ...over });
const claimed = (body: string | null, kind: 'TEXT' | 'UNSUPPORTED' = 'TEXT') => [{ id: MSG, conversation_id: CONV, kind, body, meta_message_id: 'wamid.IN' }];
const sentText = () => (queueOutbound.mock.calls[0]?.[1] as { text?: string } | undefined)?.text ?? null;

beforeEach(() => {
  vi.resetAllMocks();
  stopped.mockResolvedValue(0);
  tx.$queryRaw.mockResolvedValue(claimed('halo'));
  tx.waConversation.findUnique.mockResolvedValue({ id: CONV, state: 'BOT', contactId: CONTACT, contact: { phone: '6281234567890' } });
  tx.waMessage.count.mockResolvedValue(0);
  tx.waMenuSession.findUnique.mockResolvedValue(null);
  tx.waConversation.updateMany.mockResolvedValue({ count: 1 });
  tx.hdEvent.count.mockResolvedValue(0);
  queueOutbound.mockResolvedValue({ ok: true, messageId: 'out-1' });
  deliver.mockResolvedValue('SENT');
  pushDue.mockResolvedValue(0);
  ledgerOf.mockResolvedValue({});
  fetchDepots.mockResolvedValue([]);
});

describe('processInbound', () => {
  it('does nothing while off', async () => {
    expect(await processInbound({ db, cfg: waConfig({}), n8n: null }, MSG)).toBe('SKIPPED');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(queueOutbound).not.toHaveBeenCalled();
  });
  it('skips a message another worker holds or that was answered', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    expect(await processInbound(deps(), MSG)).toBe('SKIPPED');
    expect(queueOutbound).not.toHaveBeenCalled();
  });
  it('greets a first message with the root menu, marks it answered and sends the reply', async () => {
    expect(await processInbound(deps(), MSG)).toBe('DONE');
    expect(sentText()).toBe(COPY.rootMenu);
    expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { processedAt: now } });
    expect(tx.waMenuSession.upsert).toHaveBeenCalled();
    expect(deliver).toHaveBeenCalledWith(expect.anything(), 'out-1');
    expect(pushDue).not.toHaveBeenCalled();
  });
  it('queues the reply BEFORE it marks the message answered (a crash then double-answers nothing)', async () => {
    const order: string[] = [];
    queueOutbound.mockImplementation(async () => (order.push('queue'), { ok: true, messageId: 'out-1' }));
    tx.waMessage.update.mockImplementation(async () => order.push('processed'));
    await processInbound(deps(), MSG);
    expect(order).toEqual(['queue', 'processed']);
  });

  describe('STOP and MULAI win over everything', () => {
    it.each([['STOP'], [' stop. '], ['Berhenti'], ['UNSUB']])('records %j in the ledger, confirms, and pushes at once', async (word) => {
      tx.$queryRaw.mockResolvedValue(claimed(word));
      await processInbound(deps(), MSG);
      expect(recordStop).toHaveBeenCalledWith(tx, cfg.legalEntityId, '6281234567890', 'wamid.IN', now);
      expect(sentText()).toBe(COPY.stopped);
      expect(pushDue).toHaveBeenCalledOnce();
    });
    it('still stops a customer who is with CS, and CS keeps the conversation', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('stop'));
      tx.waConversation.findUnique.mockResolvedValue({ id: CONV, state: 'WITH_CS', contactId: CONTACT, contact: { phone: '6281234567890' } });
      await processInbound(deps(), MSG);
      expect(recordStop).toHaveBeenCalled();
      expect(tx.waConversation.updateMany).not.toHaveBeenCalled();
    });
    it('stops from menu 5 too', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('5'));
      tx.waMenuSession.findUnique.mockResolvedValue({ node: 'ROOT', strikes: 0, updatedAt: new Date(now.getTime() - 60_000) });
      await processInbound(deps(), MSG);
      expect(recordStop).toHaveBeenCalledOnce();
      expect(sentText()).toBe(COPY.stopped);
      expect(pushDue).toHaveBeenCalledOnce();
    });
    // The shared number: HD reads the forwarded raw word, and "5" is not STOP to it, so menu 5 must not promise that the
    // app's order notifications stop. A typed STOP reaches both systems, so it keeps the full answer.
    const shared = () => {
      const c = waConfig({ ...ENV, WA2_HD_FORWARD_URL: 'https://hd.example/crm/api/v1/whatsapp/webhook' });
      if (!c.ready) throw new Error('shared test config');
      return c;
    };
    it('on the shared number, says that menu 5 leaves the order notifications on and how to stop them', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('5'));
      tx.waMenuSession.findUnique.mockResolvedValue({ node: 'ROOT', strikes: 0, updatedAt: new Date(now.getTime() - 60_000) });
      await processInbound(deps({ cfg: shared() }), MSG);
      expect(recordStop).toHaveBeenCalledOnce();
      expect(sentText()).toBe(COPY.stoppedMenu);
      expect(COPY.stoppedMenu).toContain('balas STOP');
    });
    it('on the shared number, answers a typed STOP with the full stop, because HD reads that word too', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('STOP'));
      await processInbound(deps({ cfg: shared() }), MSG);
      expect(recordStop).toHaveBeenCalledOnce();
      expect(sentText()).toBe(COPY.stopped);
    });
    it('resumes only what was revoked', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('MULAI'));
      ledgerOf.mockResolvedValue({ UTILITY: false, MARKETING: false });
      recordResume.mockResolvedValue(true);
      await processInbound(deps(), MSG);
      expect(recordResume).toHaveBeenCalledWith(tx, cfg.legalEntityId, '6281234567890', 'wamid.IN', now, ['UTILITY', 'MARKETING']);
      expect(sentText()).toBe(COPY.resumed);
    });
    it('treats MULAI from a number that never stopped as an ordinary message (no consent by typing)', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('MULAI'));
      recordResume.mockResolvedValue(false);
      await processInbound(deps(), MSG);
      expect(recordResume).toHaveBeenCalledWith(tx, cfg.legalEntityId, '6281234567890', 'wamid.IN', now, []);
      expect(sentText()).toBe(COPY.rootMenu);
      expect(pushDue).not.toHaveBeenCalled();
    });
  });

  describe('past 20 bot lines an hour', () => {
    const overLimit = () => tx.waMessage.count.mockImplementation(async (a: { where: { body?: unknown } }) => (a.where.body === COPY.tooMany ? 1 : 25));
    it.each([['stop'], ['STOP'], ['berhenti']])('still writes the STOP (%s) every time and stays silent', async (word) => {
      overLimit();
      tx.$queryRaw.mockResolvedValue(claimed(word));
      await processInbound(deps(), MSG);
      await processInbound(deps(), MSG);
      expect(recordStop).toHaveBeenCalledTimes(2);
      expect(queueOutbound).not.toHaveBeenCalled();
      expect(pushDue).toHaveBeenCalledTimes(2);
    });
    it('alternating STOP and MULAI keeps writing the ledger and never answers', async () => {
      overLimit();
      ledgerOf.mockResolvedValue({ UTILITY: false, MARKETING: false });
      recordResume.mockResolvedValue(true);
      for (const word of ['STOP', 'MULAI', 'STOP', 'MULAI']) {
        tx.$queryRaw.mockResolvedValue(claimed(word));
        await processInbound(deps(), MSG);
      }
      expect(recordStop).toHaveBeenCalledTimes(2);
      expect(recordResume).toHaveBeenCalledTimes(2);
      expect(queueOutbound).not.toHaveBeenCalled();
    });
    it('menu 5 still stops, other menu input gets one "too many" line only when it was not said yet, and CS-held conversations stay silent', async () => {
      overLimit();
      tx.$queryRaw.mockResolvedValue(claimed('5'));
      await processInbound(deps(), MSG);
      expect(recordStop).toHaveBeenCalledOnce();
      expect(queueOutbound).not.toHaveBeenCalled();
      tx.$queryRaw.mockResolvedValue(claimed('4'));
      tx.waConversation.findUnique.mockResolvedValue({ id: CONV, state: 'WAITING_CS', contactId: CONTACT, contact: { phone: '6281234567890' } });
      await processInbound(deps(), MSG);
      expect(queueOutbound).not.toHaveBeenCalled();
    });
  });

  describe('a conversation CS holds', () => {
    it.each([['WAITING_CS'], ['WITH_CS']])('gets no bot line in %s, except that asking for CS again says they are in the queue', async (state) => {
      tx.waConversation.findUnique.mockResolvedValue({ id: CONV, state, contactId: CONTACT, contact: { phone: '6281234567890' } });
      await processInbound(deps(), MSG);
      expect(queueOutbound).not.toHaveBeenCalled();
      expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { processedAt: now } });
      tx.$queryRaw.mockResolvedValue(claimed('4'));
      await processInbound(deps(), MSG);
      expect(sentText()).toBe(COPY.handoffAlready);
    });
  });

  describe('the bot', () => {
    const session = { node: 'ROOT', strikes: 0, updatedAt: new Date(now.getTime() - 60_000) };
    it('answers a kind it cannot read once an hour, and then stays quiet', async () => {
      tx.$queryRaw.mockResolvedValue(claimed(null, 'UNSUPPORTED'));
      await processInbound(deps(), MSG);
      expect(sentText()).toBe(COPY.unsupported);
      queueOutbound.mockClear();
      tx.waMessage.count.mockResolvedValue(1);
      await processInbound(deps(), MSG);
      expect(queueOutbound).not.toHaveBeenCalled();
    });
    it('answers a photo after a QRIS order with that order\'s upload link, once an hour', async () => {
      const placed = placedText({ kind: 'PLACED', orderNumber: 'HM-1', trackingToken: 'a'.repeat(32), method: 'QRIS', total: 9000, updates: 'RECORDED' }, 'https://hd.test', 'ASAP');
      tx.$queryRaw.mockResolvedValue(claimed(null, 'UNSUPPORTED'));
      tx.waMessage.findFirst.mockResolvedValue({ body: placed });
      await processInbound(deps(), MSG);
      expect(sentText()).toBe(receiptHint(placed));
      expect(sentText()).toContain(`https://hd.test/track?token=${'a'.repeat(32)}`);
      // Only this customer's own QRIS answer of the last 24 hours, the newest one.
      expect(tx.waMessage.findFirst.mock.calls[0]?.[0]).toMatchObject({
        where: { direction: 'OUT', sender: 'BOT', body: { contains: RECEIPT_AT }, createdAt: { gte: new Date(now.getTime() - 24 * 3_600_000) }, conversation: { contactId: CONTACT } },
        orderBy: { createdAt: 'desc' },
      });
      // "Said" is counted for THIS line: an earlier "text only" answer does not silence the link.
      expect(tx.waMessage.count).toHaveBeenLastCalledWith({ where: expect.objectContaining({ body: receiptHint(placed) }) });
      queueOutbound.mockClear();
      tx.waMessage.count.mockResolvedValue(1);
      await processInbound(deps(), MSG);
      expect(queueOutbound).not.toHaveBeenCalled();
    });
    it('leaves a photo to CS when CS holds the chat, also after a QRIS order', async () => {
      tx.$queryRaw.mockResolvedValue(claimed(null, 'UNSUPPORTED'));
      tx.waConversation.findUnique.mockResolvedValue({ id: CONV, state: 'WITH_CS', contactId: CONTACT, contact: { phone: '6281234567890' } });
      await processInbound(deps(), MSG);
      expect(tx.waMessage.findFirst).not.toHaveBeenCalled();
      expect(queueOutbound).not.toHaveBeenCalled();
    });
    it('says "too many messages" once after 20 bot replies in an hour, then nothing', async () => {
      tx.waMessage.count.mockResolvedValueOnce(20).mockResolvedValueOnce(0);
      await processInbound(deps(), MSG);
      expect(sentText()).toBe(COPY.tooMany);
      queueOutbound.mockClear();
      tx.waMessage.count.mockResolvedValueOnce(21).mockResolvedValueOnce(1);
      await processInbound(deps(), MSG);
      expect(queueOutbound).not.toHaveBeenCalled();
    });
    it('menu 2 looks up the sender\'s own number and shows the orders; an error never says "no orders"', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('2'));
      tx.waMenuSession.findUnique.mockResolvedValue(session);
      lookupOrders.mockResolvedValue({ kind: 'ok', orders: [] });
      await processInbound(deps(), MSG);
      expect(lookupOrders).toHaveBeenCalledWith(expect.anything(), '6281234567890', undefined);
      expect(sentText()).toBe(COPY.orderEmpty);
      queueOutbound.mockClear();
      tx.waConversation.findUnique.mockResolvedValue({ id: CONV, state: 'BOT', contactId: '00000000-0000-4000-8000-0000000000d2', contact: { phone: '6281234567891' } });
      lookupOrders.mockResolvedValue({ kind: 'error' });
      await processInbound(deps(), MSG);
      expect(sentText()).toBe(COPY.orderError);
    });
    it('allows 3 order lookups per contact per hour, counted in the database; the fourth gets the error line and never asks HD', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('2'));
      tx.waMenuSession.findUnique.mockResolvedValue(session);
      tx.waMessage.count.mockImplementation(async (a: { where: { OR?: unknown } }) => (a.where.OR ? 3 : 0));
      await processInbound(deps(), MSG);
      expect(lookupOrders).not.toHaveBeenCalled();
      expect(sentText()).toBe(COPY.orderError);
      queueOutbound.mockClear();
      tx.waMessage.count.mockImplementation(async (a: { where: { OR?: unknown } }) => (a.where.OR ? 2 : 0));
      lookupOrders.mockResolvedValue({ kind: 'ok', orders: [] });
      await processInbound(deps(), MSG);
      expect(lookupOrders).toHaveBeenCalledOnce();
    });
    it('menu 3 then a city answers from HD\'s depot list, or says it cannot read it', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('Bekasi'));
      tx.waMenuSession.findUnique.mockResolvedValue({ ...session, node: 'DEPOT_CITY' });
      fetchDepots.mockResolvedValue([{ name: 'Depot Pekayon', address: 'Jl. Raya 1', city: 'Bekasi', held: false, hours: '08:00-17:00', holiday: null }]);
      await processInbound(deps(), MSG);
      expect(sentText()).toBe('Depot Pekayon\nJl. Raya 1\nBuka hari ini: 08:00-17:00');
      queueOutbound.mockClear();
      fetchDepots.mockResolvedValue(null);
      await processInbound(deps(), MSG);
      expect(sentText()).toBe(COPY.depotError);
    });
    it('menu 4 hands over to CS in hours and outside them, and says so once', async () => {
      tx.$queryRaw.mockResolvedValue(claimed('4'));
      tx.waMenuSession.findUnique.mockResolvedValue(session);
      await processInbound(deps(), MSG);
      expect(tx.waConversation.updateMany).toHaveBeenCalledWith({ where: { id: CONV, state: 'BOT' }, data: { state: 'WAITING_CS', handoffAt: now } });
      // the event that tells CS is written in the same transaction, under the eventId hydromart-digital's ai-cs-notice takes
      expect(tx.hdEvent.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ eventId: `ai-cs:${CONV}`, event: 'ai.cs_handoff', data: { conversationId: CONV, legalEntityId: expect.any(String) } })] }));
      expect(sentText()).toBe(COPY.handoffInHours);
      queueOutbound.mockClear();
      const sunday = new Date('2026-12-06T03:00:00Z');
      await processInbound(deps({ now: () => sunday }), MSG);
      expect(sentText()).toBe(COPY.handoffOutsideHours);
      queueOutbound.mockClear();
      tx.waConversation.updateMany.mockResolvedValue({ count: 0 });
      await processInbound(deps(), MSG);
      expect(sentText()).toBe(COPY.handoffAlready);
    });
    it('a reply the sender refuses (cap, pause, window) still counts the message as answered', async () => {
      queueOutbound.mockResolvedValue({ ok: false, refusal: 'CAP' });
      await processInbound(deps(), MSG);
      expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { processedAt: now } });
      expect(deliver).not.toHaveBeenCalled();
    });
  });
});

describe('processBacklog', () => {
  it('does nothing while off and otherwise works every unanswered row', async () => {
    expect(await processBacklog({ db, cfg: waConfig({}), n8n: null })).toBe(0);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    tx.$queryRaw.mockResolvedValueOnce([{ id: MSG }, { id: CONV }]).mockResolvedValue([]);
    expect(await processBacklog(deps())).toBe(2);
  });
});

describe('receive', () => {
  const message: { wamid: string; from: string; profileName: string | null; at: Date | null; text: string | null; reply?: { id: string; title: string | null } } = { wamid: 'wamid.N', from: '6281234567890', profileName: 'Budi', at: new Date('2026-12-01T02:59:00Z'), text: 'halo' };
  const parsed = (m: Partial<Omit<typeof message, 'text'>> & { text?: string | null } = {}) => ({ messages: [{ ...message, ...m }], statuses: [], templates: [] });
  beforeEach(() => {
    tx.waInboundEvent.createMany.mockResolvedValue({ count: 1 });
    tx.waContact.upsert.mockResolvedValue({ id: CONTACT });
    tx.waConversation.findFirst.mockResolvedValue(null);
    tx.waConversation.create.mockResolvedValue({ id: CONV });
    tx.waMessage.create.mockResolvedValue({ id: MSG });
  });
  it('stores a new message in a new conversation with the 24 h window from the message time', async () => {
    expect(await receive(db, cfg, parsed(), now)).toEqual([MSG]);
    expect(tx.waConversation.create.mock.calls[0]![0].data.windowUntil).toEqual(new Date('2026-12-02T02:59:00Z'));
    expect(tx.waMessage.create.mock.calls[0]![0].data).toMatchObject({ direction: 'IN', sender: 'CUSTOMER', kind: 'TEXT', body: 'halo', metaMessageId: 'wamid.N', status: 'RECEIVED', monthKey: '2026-12' });
  });
  it('adds to the open conversation and only moves the window forward', async () => {
    tx.waConversation.findFirst.mockResolvedValue({ id: CONV, windowUntil: new Date('2026-12-05T00:00:00Z') });
    await receive(db, cfg, parsed(), now);
    expect(tx.waConversation.updateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: CONV, state: { not: 'CLOSED' } },
      data: { windowUntil: new Date('2026-12-05T00:00:00Z'), lastMessageAt: now, unread: { increment: 1 } },
    });
    expect(tx.waConversation.create).not.toHaveBeenCalled();
    expect(tx.waMessage.create.mock.calls[0]![0].data.conversationId).toBe(CONV);
  });
  it('opens a new conversation when the open one was closed between the read and the write (a close racing the message)', async () => {
    const NEW = '00000000-0000-4000-8000-0000000000c2';
    tx.waConversation.findFirst.mockResolvedValue({ id: CONV, windowUntil: new Date('2026-12-05T00:00:00Z') });
    tx.waConversation.updateMany.mockResolvedValue({ count: 0 });
    tx.waConversation.create.mockResolvedValue({ id: NEW });
    await receive(db, cfg, parsed(), now);
    expect(tx.waConversation.create).toHaveBeenCalledOnce();
    expect(tx.waMessage.create.mock.calls[0]![0].data.conversationId).toBe(NEW);
  });
  it('stores a kind it cannot read with no body', async () => {
    await receive(db, cfg, parsed({ text: null }), now);
    expect(tx.waMessage.create.mock.calls[0]![0].data).toMatchObject({ kind: 'UNSUPPORTED', body: null });
  });
  describe('number 3 (SA-2)', () => {
    const sales = waConfig(
      { WA3_ENABLED: 'true', WA3_ACCESS_TOKEN: 'A'.repeat(40), WA3_APP_SECRET: 's'.repeat(40), WA3_VERIFY_TOKEN: 'v'.repeat(40), WA3_PHONE_NUMBER_ID: '888999000', WA3_WABA_ID: '300400500', WA3_GRAPH_VERSION: 'v21.0', WA3_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777778' },
      'SALES',
    );
    if (!sales.ready) throw new Error('test config');
    it('keeps a tapped button or row as its fixed id, kind INTERACTIVE', async () => {
      await receive(db, sales, parsed({ text: null, reply: { id: 'opt:cap:R100_250M', title: 'Rp100 - 250 juta' } }), now);
      expect(tx.waMessage.create.mock.calls[0]![0].data).toMatchObject({ kind: 'INTERACTIVE', body: 'opt:cap:R100_250M', direction: 'IN', sender: 'CUSTOMER' });
      expect(tx.waContact.upsert.mock.calls[0]![0].create.legalEntityId).toBe(sales.legalEntityId);
    });
    it('number 2 still stores the same tap as an unsupported kind with no body', async () => {
      await receive(db, cfg, parsed({ text: null, reply: { id: 'opt:cap:R100_250M', title: 'x' } }), now);
      expect(tx.waMessage.create.mock.calls[0]![0].data).toMatchObject({ kind: 'UNSUPPORTED', body: null });
    });
    it('keeps typed text as text', async () => {
      await receive(db, sales, parsed(), now);
      expect(tx.waMessage.create.mock.calls[0]![0].data).toMatchObject({ kind: 'TEXT', body: 'halo' });
    });
    it('sets a template approval on its own line only', async () => {
      await receive(db, sales, { messages: [], statuses: [], templates: [{ key: 'tpl:9:APPROVED:5', name: 'sales_ringan', language: 'id', status: 'APPROVED', reason: null }] }, now);
      expect(tx.waTemplate.updateMany).toHaveBeenCalledWith({ where: { line: 'SALES', name: 'sales_ringan', language: 'id' }, data: expect.objectContaining({ status: 'APPROVED' }) });
    });
  });
  it('skips a repeat of a wamid it already has (the dedupe row), writing nothing', async () => {
    tx.waInboundEvent.createMany.mockResolvedValue({ count: 0 });
    expect(await receive(db, cfg, parsed(), now)).toEqual([]);
    expect(tx.waContact.upsert).not.toHaveBeenCalled();
    expect(tx.waMessage.create).not.toHaveBeenCalled();
  });
  it('leaves a number that is not an Indonesian mobile alone', async () => {
    expect(await receive(db, cfg, parsed({ from: '14155550100' }), now)).toEqual([]);
    expect(tx.waContact.upsert).not.toHaveBeenCalled();
  });
  it('lets a storage error through (the route answers 500, the dedupe row rolls back with the transaction)', async () => {
    tx.waMessage.create.mockRejectedValue(new Error('db'));
    await expect(receive(db, cfg, parsed(), now)).rejects.toThrow('db');
  });

  describe('statuses', () => {
    const status = (s: Record<string, unknown>) => ({ messages: [], templates: [], statuses: [{ wamid: 'wamid.OUT', status: 'delivered', at: new Date('2026-12-01T03:00:05Z'), billable: null, errorCode: null, ...s }] });
    beforeEach(() => tx.waMessage.findFirst.mockResolvedValue({ id: MSG, status: 'SENT', monthKey: '2026-12', category: 'SERVICE' }));
    it('moves a message forward and stamps the time', async () => {
      await receive(db, cfg, status({}) as never, now);
      expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { status: 'DELIVERED', deliveredAt: new Date('2026-12-01T03:00:05Z') } });
    });
    it('ignores a status that goes backwards and one for an unknown message', async () => {
      tx.waMessage.findFirst.mockResolvedValue({ id: MSG, status: 'READ', monthKey: '2026-12', category: 'SERVICE' });
      await receive(db, cfg, status({}) as never, now);
      tx.waMessage.findFirst.mockResolvedValue(null);
      await receive(db, cfg, status({ at: new Date(now.getTime() - 20 * 60_000) }) as never, now);
      expect(tx.waMessage.update).not.toHaveBeenCalled();
    });
    it('marks a failure with its code and gives the cap back', async () => {
      await receive(db, cfg, status({ status: 'failed', errorCode: '131026' }) as never, now);
      expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { status: 'FAILED', errorCode: '131026' } });
      expect(tx.$executeRaw).toHaveBeenCalledOnce();
    });
    it('gives the cap back once for a message Meta does not bill (a replay of the same status is the dedupe row\'s)', async () => {
      tx.waInboundEvent.createMany.mockResolvedValue({ count: 1 });
      await receive(db, cfg, status({ billable: false }) as never, now);
      expect(tx.$executeRaw).toHaveBeenCalledOnce();
      tx.$executeRaw.mockClear();
      tx.waInboundEvent.createMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      await receive(db, cfg, status({ billable: false, status: 'read' }) as never, now);
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
    it('rolls back (throws, so Meta retries) a fresh status that beats the send bookkeeping, but consumes an old one for a message that is not ours', async () => {
      tx.waMessage.findFirst.mockResolvedValue(null);
      await expect(receive(db, cfg, status({ at: new Date(now.getTime() - 1000) }) as never, now)).rejects.toThrow('STATUS_BEFORE_SEND');
      await expect(receive(db, cfg, status({ at: new Date(now.getTime() - 11 * 60_000) }) as never, now)).resolves.toEqual([]);
    });
    it('shared number: an unknown wamid with no send in flight to that recipient (HD sent it) is ignored, not thrown', async () => {
      tx.waMessage.findFirst.mockResolvedValue(null);
      tx.waMessage.count.mockResolvedValue(0);
      const shared = { ...cfg, hdForwardUrl: 'https://hd.example/hook' };
      await expect(receive(db, shared, status({ at: new Date(now.getTime() - 1000), recipient: '6281234567890' }) as never, now)).resolves.toEqual([]);
      expect(tx.waMessage.count).toHaveBeenCalledWith({
        where: {
          direction: 'OUT',
          metaMessageId: null,
          status: 'QUEUED',
          OR: [{ createdAt: { gte: new Date(now.getTime() - 10 * 60_000) } }, { claimedAt: { gte: new Date(now.getTime() - 10 * 60_000), lte: now } }],
          conversation: { contact: { phone: '6281234567890' } },
        },
      });
    });
    it('shared number: an unknown wamid while our own send to that recipient is in flight throws, so Meta retries', async () => {
      tx.waMessage.findFirst.mockResolvedValue(null);
      tx.waMessage.count.mockResolvedValue(1);
      const shared = { ...cfg, hdForwardUrl: 'https://hd.example/hook' };
      await expect(receive(db, shared, status({ at: new Date(now.getTime() - 1000), recipient: '6281234567890' }) as never, now)).rejects.toThrow('STATUS_BEFORE_SEND');
    });
    it('never gives the cap back twice for a failed message that is also not billable', async () => {
      await receive(db, cfg, status({ status: 'failed', errorCode: '131026', billable: false }) as never, now);
      expect(tx.$executeRaw).toHaveBeenCalledOnce();
      tx.$executeRaw.mockClear();
      tx.waMessage.findFirst.mockResolvedValue({ id: MSG, status: 'FAILED', monthKey: '2026-12', category: 'SERVICE' });
      await receive(db, cfg, status({ status: 'sent', billable: false }) as never, now);
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
    it('skips a status it has seen', async () => {
      tx.waInboundEvent.createMany.mockResolvedValue({ count: 0 });
      await receive(db, cfg, status({}) as never, now);
      expect(tx.waMessage.findFirst).not.toHaveBeenCalled();
    });
  });

  it('sets a template approval only on a row HQ made, and only once per update', async () => {
    await receive(db, cfg, { messages: [], statuses: [], templates: [{ key: 'tpl:1:APPROVED:5', name: 'cs_lanjutan', language: 'id', status: 'APPROVED', reason: null }] }, now);
    expect(tx.waTemplate.updateMany).toHaveBeenCalledWith({ where: { line: 'CS', name: 'cs_lanjutan', language: 'id' }, data: expect.objectContaining({ status: 'APPROVED' }) });
    tx.waTemplate.updateMany.mockClear();
    tx.waInboundEvent.createMany.mockResolvedValue({ count: 0 });
    await receive(db, cfg, { messages: [], statuses: [], templates: [{ key: 'tpl:1:APPROVED:5', name: 'cs_lanjutan', language: 'id', status: 'APPROVED', reason: null }] }, now);
    expect(tx.waTemplate.updateMany).not.toHaveBeenCalled();
  });
});

describe('shared number: HD answers DAFTAR', () => {
  const shared = { ...cfg, hdForwardUrl: 'https://hd.example/hook' };
  it.each(['DAFTAR AB23CD45', 'daftar ab23cd45', '  Daftar   AB23CD45 ', 'DAFTAR AB23CD45.', 'DAFTAR: AB23CD45!'])('sends no bot line for %j and still marks it answered', async (text) => {
    tx.$queryRaw.mockResolvedValue(claimed(text));
    expect(await processInbound(deps({ cfg: shared }), MSG)).toBe('DONE');
    expect(queueOutbound).not.toHaveBeenCalled();
    expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { processedAt: now } });
  });
  it('sends no bot line for a full-width DAFTAR either, because HD folds NFKC as this parser does (HD PR 1328)', async () => {
    // Full-width forms (U+FF21..), built from code points so the source stays ASCII.
    const wide = [...'DAFTAR AB23CD45'].map((ch) => (ch === ' ' ? ch : String.fromCharCode(ch.charCodeAt(0) + 0xfee0))).join('');
    expect(wide).not.toBe('DAFTAR AB23CD45');
    tx.$queryRaw.mockResolvedValue(claimed(wide));
    await processInbound(deps({ cfg: shared }), MSG);
    expect(queueOutbound).not.toHaveBeenCalled();
  });
  it('still answers ordinary text, and a code of the wrong length', async () => {
    for (const text of ['halo', 'DAFTAR AB23CD4', 'DAFTAR AB23CD456']) {
      queueOutbound.mockClear();
      tx.$queryRaw.mockResolvedValue(claimed(text));
      await processInbound(deps({ cfg: shared }), MSG);
      expect(queueOutbound).toHaveBeenCalledOnce();
    }
  });
  it('answers DAFTAR as before when the number is not shared (menu reply)', async () => {
    tx.$queryRaw.mockResolvedValue(claimed('DAFTAR AB23CD45'));
    await processInbound(deps(), MSG);
    expect(queueOutbound).toHaveBeenCalledOnce();
  });
  it('STOP is still the AI web\'s on a shared number', async () => {
    tx.$queryRaw.mockResolvedValue(claimed('STOP'));
    await processInbound(deps({ cfg: shared }), MSG);
    expect(recordStop).toHaveBeenCalledOnce();
  });
});

describe('AI-1: ordering over number 2', () => {
  const session = { node: 'ROOT', strikes: 0, updatedAt: new Date(now.getTime() - 60_000) };
  const on = () => {
    vi.stubEnv('WA2_ORDER_ENABLED', 'true');
    vi.stubEnv('HYDROMART_WEB_URL', 'https://hydromart-digital.com');
  };
  const tapped = (body: string) => [{ id: MSG, conversation_id: CONV, kind: 'INTERACTIVE', body, meta_message_id: 'wamid.IN' }];
  const ctxOf = (fn: { mock: { calls: unknown[][] } }) => fn.mock.calls[0]?.[0] as { phone: string; name: string | null; messageId: string; web: string; conversationId: string };
  const TAP = 'ord:cod:0b6f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
  beforeEach(() => {
    tx.waMenuSession.findUnique.mockResolvedValue(session);
    tx.waConversation.findUnique.mockResolvedValue({ id: CONV, state: 'BOT', contactId: CONTACT, contact: { phone: '6281234567890', profileName: 'Budi' } });
    flow.orderText.mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('off (the default): menu 1 and an old order button say it is not available; PESAN and BATAL are just text', async () => {
    tx.$queryRaw.mockResolvedValue(claimed('1'));
    await processInbound(deps(), MSG);
    expect(sentText()).toBe(ORDER_COPY.off);
    queueOutbound.mockClear();
    tx.$queryRaw.mockResolvedValue(tapped(TAP));
    await processInbound(deps(), MSG);
    expect(sentText()).toBe(ORDER_COPY.off);
    queueOutbound.mockClear();
    tx.$queryRaw.mockResolvedValue(claimed('batal'));
    await processInbound(deps(), MSG);
    expect(sentText()).toBe(COPY.notUnderstood);
    for (const f of [flow.startOrder, flow.orderTap, flow.orderText, flow.batal]) expect(f).not.toHaveBeenCalled();
  });

  it('on: menu 1 and PESAN start an order with the sender, the menu back at ROOT; BATAL cancels; MENU ends an open draft', async () => {
    on();
    flow.startOrder.mockResolvedValue('ringkasan');
    tx.$queryRaw.mockResolvedValue(claimed('1'));
    await processInbound(deps(), MSG);
    expect(ctxOf(flow.startOrder)).toMatchObject({ phone: '6281234567890', name: 'Budi', messageId: MSG, web: 'https://hydromart-digital.com', conversationId: CONV });
    expect(sentText()).toBe('ringkasan');
    flow.startOrder.mockClear();
    tx.waMenuSession.findUnique.mockResolvedValue({ ...session, node: 'DEPOT_CITY' });
    tx.$queryRaw.mockResolvedValue(claimed(' Pesan! '));
    await processInbound(deps(), MSG);
    expect(flow.startOrder).toHaveBeenCalledOnce();
    expect(tx.waMenuSession.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { node: 'ROOT', strikes: 0, updatedAt: now } }));
    flow.batal.mockResolvedValue('batal');
    tx.$queryRaw.mockResolvedValue(claimed('BATAL'));
    await processInbound(deps(), MSG);
    expect(flow.batal).toHaveBeenCalledOnce();
    queueOutbound.mockClear();
    flow.orderText.mockClear();
    tx.waMenuSession.findUnique.mockResolvedValue(session);
    tx.$queryRaw.mockResolvedValue(claimed('menu'));
    await processInbound(deps(), MSG);
    expect(flow.endOpenDraft).toHaveBeenCalledOnce();
    expect(flow.orderText).not.toHaveBeenCalled();
    expect(sentText()).toBe(COPY.rootMenu);
  });

  it('on: text goes to an open draft first, and to the menu when the draft does not want it', async () => {
    on();
    flow.orderText.mockResolvedValueOnce(ORDER_COPY.askAddress);
    tx.$queryRaw.mockResolvedValue(claimed('3'));
    await processInbound(deps(), MSG);
    expect(flow.orderText).toHaveBeenCalledWith(expect.anything(), '3');
    expect(sentText()).toBe(ORDER_COPY.askAddress);
    queueOutbound.mockClear();
    await processInbound(deps(), MSG);
    expect(sentText()).toBe(COPY.depotAsk);
  });

  it('on: a tap or a pin goes to the order flow; a summary line is queued as text then buttons and its ids join the draft', async () => {
    on();
    const buttons = { type: 'buttons' as const, text: 'Pilih', buttons: [{ id: TAP, title: 'Bayar di tempat' }] };
    flow.orderTap.mockResolvedValue({ out: ['ringkasan panjang', buttons], keep: true });
    queueOutbound.mockResolvedValueOnce({ ok: true, messageId: 'out-1' }).mockResolvedValueOnce({ ok: true, messageId: 'out-2' });
    tx.$queryRaw.mockResolvedValue(tapped(TAP));
    await processInbound(deps(), MSG);
    expect(flow.orderTap).toHaveBeenCalledWith(expect.objectContaining({ messageId: MSG }), TAP);
    expect(queueOutbound.mock.calls.map((c) => c[1])).toEqual([
      { conversationId: CONV, sender: 'BOT', kind: 'TEXT', text: 'ringkasan panjang' },
      { conversationId: CONV, sender: 'BOT', kind: 'INTERACTIVE', interactive: buttons },
    ]);
    expect(flow.keepIds).toHaveBeenCalledWith(expect.any(Function), CONV, ['out-1', 'out-2']);
    expect(deliver.mock.calls.map((c) => c[1])).toEqual(['out-1', 'out-2']);
    expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { processedAt: now } });
    flow.orderTap.mockClear();
    flow.orderTap.mockResolvedValue({ out: [locationRequest()] });
    tx.$queryRaw.mockResolvedValue(tapped('loc:-6.25,106.92'));
    await processInbound(deps(), MSG);
    expect(flow.orderTap).toHaveBeenCalledWith(expect.anything(), 'loc:-6.25,106.92');
  });

  it('on: a line Meta would refuse ends the draft and sends CS instead, and no half of the summary goes out', async () => {
    on();
    flow.orderTap.mockResolvedValue({ out: ['ringkasan dengan alamat', { type: 'buttons', text: 'x', buttons: [] }], keep: true });
    queueOutbound.mockResolvedValueOnce({ ok: true, messageId: 'out-3' });
    tx.$queryRaw.mockResolvedValue(tapped(TAP));
    await processInbound(deps(), MSG);
    expect(flow.dropDraft).toHaveBeenCalledWith(tx, CONV);
    expect(queueOutbound.mock.calls.map((c) => c[1])).toEqual([{ conversationId: CONV, sender: 'BOT', kind: 'TEXT', text: ORDER_COPY.tooLong }]);
    expect(flow.keepIds).not.toHaveBeenCalled();
  });

  it('on: a pin is checked against the draft and emptied when none took it; an order tap is not', async () => {
    on();
    flow.orderTap.mockResolvedValue(ORDER_COPY.strayLocation);
    tx.$queryRaw.mockResolvedValue(tapped('loc:-6.25,106.92'));
    await processInbound(deps(), MSG);
    expect(flow.scrubStrayPin).toHaveBeenCalledWith(tx, CONV, MSG);
    flow.scrubStrayPin.mockClear();
    tx.$queryRaw.mockResolvedValue(tapped(TAP));
    await processInbound(deps(), MSG);
    expect(flow.scrubStrayPin).not.toHaveBeenCalled();
  });

  it('on: past the reply limit a tap places nothing; a chat CS holds gets no order step', async () => {
    on();
    tx.waMessage.count.mockResolvedValueOnce(20).mockResolvedValueOnce(0);
    tx.$queryRaw.mockResolvedValue(tapped(TAP));
    await processInbound(deps(), MSG);
    expect(flow.orderTap).not.toHaveBeenCalled();
    expect(sentText()).toBe(COPY.tooMany);
    queueOutbound.mockClear();
    tx.waConversation.findUnique.mockResolvedValue({ id: CONV, state: 'WITH_CS', contactId: CONTACT, contact: { phone: '6281234567890', profileName: null } });
    await processInbound(deps(), MSG);
    expect(flow.orderTap).not.toHaveBeenCalled();
    expect(queueOutbound).not.toHaveBeenCalled();
  });

  it('STOP, menu 5 and the hand-over to CS end the draft', async () => {
    tx.$queryRaw.mockResolvedValue(claimed('STOP'));
    await processInbound(deps(), MSG);
    tx.$queryRaw.mockResolvedValue(claimed('5'));
    await processInbound(deps(), MSG);
    tx.$queryRaw.mockResolvedValue(claimed('4'));
    await processInbound(deps(), MSG);
    expect(flow.dropDraft.mock.calls).toEqual([[tx, CONV], [tx, CONV], [tx, CONV]]);
  });

  it('on: CS and DEPOT go to the menu even while a draft waits for text', async () => {
    on();
    for (const t of ['CS', 'Depot']) {
      tx.$queryRaw.mockResolvedValue(claimed(t));
      await processInbound(deps(), MSG);
    }
    expect(flow.orderText).not.toHaveBeenCalled();
    expect(flow.dropDraft).toHaveBeenCalledWith(tx, CONV);
  });

  it('on: the city the depot search asked for goes to the search, not to a waiting draft', async () => {
    on();
    tx.waMenuSession.findUnique.mockResolvedValue({ ...session, node: 'DEPOT_CITY' });
    tx.$queryRaw.mockResolvedValue(claimed('Kecamatan Setu Bekasi'));
    await processInbound(deps(), MSG);
    expect(flow.orderText).not.toHaveBeenCalled();
    expect(fetchDepots).toHaveBeenCalled();
  });

  it('on: menu 2 points to BATAL when a WhatsApp order may still be cancelled', async () => {
    on();
    tx.$queryRaw.mockResolvedValue(claimed('2'));
    lookupOrders.mockResolvedValue({ kind: 'ok', orders: [{ orderNumber: 'HM-1', items: [], total: 19000, paymentStatus: 'PENDING', status: 'CREATED', depot: null, deliveryWindow: null, scheduledFor: null, waPaymentMethod: 'CASH' }] });
    await processInbound(deps(), MSG);
    expect(sentText()).toContain(ORDER_COPY.cancelHint);
  });

  describe('storing', () => {
    const message = { wamid: 'wamid.N', from: '6281234567890', profileName: 'Budi', at: new Date('2026-12-01T02:59:00Z'), text: null };
    const parsed = (m: Record<string, unknown>) => ({ messages: [{ ...message, ...m }], statuses: [], templates: [] });
    beforeEach(() => {
      tx.waInboundEvent.createMany.mockResolvedValue({ count: 1 });
      tx.waContact.upsert.mockResolvedValue({ id: CONTACT });
      tx.waConversation.findFirst.mockResolvedValue(null);
      tx.waConversation.create.mockResolvedValue({ id: CONV });
      tx.waMessage.create.mockResolvedValue({ id: MSG });
    });
    it('keeps an order button id always, a pin only while ordering is on, and any other tap as before', async () => {
      await receive(db, cfg, parsed({ reply: { id: TAP, title: 'Bayar di tempat' } }), now);
      expect(tx.waMessage.create.mock.calls[0]![0].data).toMatchObject({ kind: 'INTERACTIVE', body: TAP });
      await receive(db, cfg, parsed({ location: { lat: -6.25, lng: 106.92 } }), now);
      expect(tx.waMessage.create.mock.calls[1]![0].data).toMatchObject({ kind: 'UNSUPPORTED', body: null });
      on();
      await receive(db, cfg, parsed({ location: { lat: -6.25, lng: 106.92 } }), now);
      expect(tx.waMessage.create.mock.calls[2]![0].data).toMatchObject({ kind: 'INTERACTIVE', body: 'loc:-6.25,106.92' });
      await receive(db, cfg, parsed({ reply: { id: 'opt:cap:R100_250M', title: 'x' } }), now);
      expect(tx.waMessage.create.mock.calls[3]![0].data).toMatchObject({ kind: 'UNSUPPORTED', body: null });
    });
  });
});

describe('while a person has Layanan Pelanggan stopped', () => {
  beforeEach(() => {
    stopped.mockResolvedValue(1);
  });

  it.each([
    ['a text', 'halo', 'TEXT'],
    ['a photo', null, 'UNSUPPORTED'],
    ['an order button', 'ord:start', 'INTERACTIVE'],
  ] as const)('hands %s to CS, tells the person so, and starts no menu and no order', async (_n, body, kind) => {
    tx.$queryRaw.mockResolvedValue([{ id: MSG, conversation_id: CONV, kind, body, meta_message_id: 'wamid.IN' }]);
    expect(await processInbound(deps(), MSG)).toBe('DONE');
    expect(tx.waConversation.updateMany.mock.calls[0]![0]).toEqual({ where: { id: CONV, state: 'BOT' }, data: { state: 'WAITING_CS', handoffAt: now } });
    expect(flow.dropDraft).toHaveBeenCalledOnce();
    expect(sentText()).toBe(COPY.handoffInHours);
    for (const f of [flow.startOrder, flow.orderTap, flow.orderText, tx.waMenuSession.upsert]) expect(f).not.toHaveBeenCalled();
    expect(stopped.mock.calls[0]![0]).toEqual({ where: { scope: 'agent:layanan-pelanggan', engaged: true } });
  });

  it('still records STOP, and says nothing in a chat CS already holds', async () => {
    tx.$queryRaw.mockResolvedValue(claimed('STOP'));
    await processInbound(deps(), MSG);
    expect(recordStop).toHaveBeenCalledOnce();
    expect(tx.waConversation.updateMany).not.toHaveBeenCalled();
    queueOutbound.mockClear();
    tx.$queryRaw.mockResolvedValue(claimed('halo'));
    tx.waConversation.findUnique.mockResolvedValue({ id: CONV, state: 'WITH_CS', contactId: CONTACT, contact: { phone: '6281234567890' } });
    await processInbound(deps(), MSG);
    expect(queueOutbound).not.toHaveBeenCalled();
  });

  it.each(['5', ' 5 '])('still stops on menu 5 (%j): a greeting sent earlier promised it', async (typed) => {
    tx.$queryRaw.mockResolvedValue(claimed(typed));
    await processInbound(deps(), MSG);
    expect(recordStop).toHaveBeenCalledOnce();
    expect(tx.waConversation.updateMany).not.toHaveBeenCalled();
    expect(sentText()).toBe(COPY.stopped);
  });

  it('leaves the message for the next sweep when the switch cannot be read', async () => {
    stopped.mockRejectedValue(new Error('down'));
    await expect(processInbound(deps(), MSG)).rejects.toThrow('down');
    expect(tx.waMessage.update).not.toHaveBeenCalled();
  });
});
