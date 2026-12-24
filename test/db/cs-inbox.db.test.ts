import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { waConfig } from '@/lib/wa/config';
import { claim, close, closeIdle, eraseNumber, listConversations, openThread, release, reopen, replyText, setCap, setPaused, type Who } from '@/lib/wa/cs';
import { queueOutbound } from '@/lib/wa/send';
import { raiseHandoff } from '@/lib/wa/handoff';
import { sweepCs } from '@/lib/wa/sla';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-11 on real Postgres: the guarantees that live in SQL (one winner per claim, one send per request id, the
// hand-over event with its transaction, the SLA marks once). Meta is a fake; nothing leaves the test.
const A = randomUUID();
const ADMIN = randomUUID();
const ANI = randomUUID();
const RINA = randomUUID();
const DAY = 86_400_000;
const PHONE = '6281200000202';

const cfgReady = waConfig({
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'A'.repeat(40),
  WA2_APP_SECRET: 's'.repeat(40),
  WA2_VERIFY_TOKEN: 'v'.repeat(40),
  WA2_PHONE_NUMBER_ID: '555666777',
  WA2_WABA_ID: '100200300',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: A,
});
if (!cfgReady.ready) throw new Error('test config');
const cfg = cfgReady;
const salesReady = waConfig(
  { WA3_ENABLED: 'true', WA3_ACCESS_TOKEN: 'A'.repeat(40), WA3_APP_SECRET: 's'.repeat(40), WA3_VERIFY_TOKEN: 'v'.repeat(40), WA3_PHONE_NUMBER_ID: '888999000', WA3_WABA_ID: '300400500', WA3_GRAPH_VERSION: 'v21.0', WA3_LEGAL_ENTITY_ID: A },
  'SALES',
);
if (!salesReady.ready) throw new Error('sales test config');
const sales = salesReady;
const ani: Who = { id: ANI, name: 'Ani', reply: true, manage: false };
const rina: Who = { id: RINA, name: 'Rina', reply: true, manage: false };
const boss: Who = { id: ADMIN, name: 'Direktur', reply: false, manage: true };

let db: FreshDatabase;
const meta = () => vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }), { status: 200 }));
const deps = (fetchImpl: typeof fetch = meta()) => ({ db: db.app, cfg, fetchImpl });
const chat = async (over: Record<string, unknown> = {}, phone = PHONE) => {
  const contact = await withLegalEntities(db.app, [A], (tx) => tx.waContact.upsert({ where: { legalEntityId_phone: { legalEntityId: A, phone } }, create: { legalEntityId: A, phone }, update: {}, select: { id: true } }));
  return withLegalEntities(db.app, [A], (tx) =>
    tx.waConversation.create({ data: { legalEntityId: A, contactId: contact.id, state: 'WAITING_CS', handoffAt: new Date(), windowUntil: new Date(Date.now() + DAY), ...over } }),
  );
};
const events = () => db.superuser.hdEvent.findMany({ where: { event: { in: ['ai.cs_handoff', 'ai.cs_overdue'] } }, orderBy: { eventId: 'asc' } });

describeDb('the CS inbox on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_optouts, wa_inbound_events, wa_caps, wa_cost_counters, wa_templates, wa_audit, hd_events CASCADE');
    for (const category of ['SERVICE', 'UTILITY'] as const) await db.superuser.waCap.create({ data: { category, monthlyMessages: 100, updatedBy: ADMIN } });
  });

  it('lets exactly one of two parallel claims win, and names the loser the right reason', async () => {
    const c = await chat();
    const out = await Promise.all([claim(deps(), ani, c.id, 'CLAIM'), claim(deps(), rina, c.id, 'CLAIM')]);
    expect(out.filter((o) => o.ok)).toHaveLength(1);
    expect(out.find((o) => !o.ok)).toEqual({ ok: false, error: 'TAKEN' });
    const row = await db.superuser.waConversation.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.state).toBe('WITH_CS');
    expect([ANI, RINA]).toContain(row.assignedTo);
  });

  it('keeps the claim with its holder: others cannot release or close it, a manager can take it over', async () => {
    const c = await chat();
    expect((await claim(deps(), ani, c.id, 'CLAIM')).ok).toBe(true);
    expect(await release(deps(), rina, c.id)).toEqual({ ok: false, error: 'NOT_YOURS' });
    expect(await close(deps(), rina, c.id, 'RESOLVED')).toEqual({ ok: false, error: 'NOT_YOURS' });
    expect(await claim(deps(), { ...boss, reply: true }, c.id, 'TAKE_OVER')).toEqual({ ok: true, done: 'TAKEN_OVER' });
    // a manager who may not reply (DIREKTUR) cannot take a chat over
    expect(await claim(deps(), boss, c.id, 'TAKE_OVER')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect((await db.superuser.waConversation.findUniqueOrThrow({ where: { id: c.id } })).assignedTo).toBe(ADMIN);
  });

  it('sends a double-clicked reply once (the page\'s request id is unique per chat) and counts one message', async () => {
    const c = await chat({ state: 'WITH_CS', assignedTo: ANI, assignedName: 'Ani' });
    const f = meta();
    const requestId = randomUUID();
    const out = await Promise.all([replyText(deps(f), ani, c.id, 'Halo kak', requestId), replyText(deps(f), ani, c.id, 'Halo kak', requestId)]);
    expect(out.every((o) => o.ok)).toBe(true);
    expect(await db.superuser.waMessage.count({ where: { conversationId: c.id, direction: 'OUT' } })).toBe(1);
    expect(f).toHaveBeenCalledTimes(1);
    expect((await db.superuser.waConversation.findUniqueOrThrow({ where: { id: c.id } })).firstResponseAt).not.toBeNull();
  });

  it('queues nothing for a holder who no longer holds the chat, inside the send itself', async () => {
    const c = await chat({ state: 'WITH_CS', assignedTo: ANI, assignedName: 'Ani' });
    const out = { conversationId: c.id, sender: 'CS' as const, kind: 'TEXT' as const, text: 'Halo' };
    expect((await queueOutbound(deps(), { ...out, holder: ANI })).ok).toBe(true);
    await release(deps(), ani, c.id);
    expect(await queueOutbound(deps(), { ...out, holder: ANI })).toEqual({ ok: false, refusal: 'NOT_HELD' });
    expect(await db.superuser.waMessage.count({ where: { conversationId: c.id } })).toBe(1);
  });

  it('refuses a reply from someone who does not hold the chat, and after the window closed', async () => {
    const mine = await chat({ state: 'WITH_CS', assignedTo: ANI, assignedName: 'Ani' });
    expect(await replyText(deps(), rina, mine.id, 'Halo', randomUUID())).toEqual({ ok: false, error: 'NOT_YOURS' });
    const late = await chat({ state: 'WITH_CS', assignedTo: ANI, assignedName: 'Ani', windowUntil: new Date(Date.now() - 1000) }, '6281200000203');
    expect(await replyText(deps(), ani, late.id, 'Halo', randomUUID())).toEqual({ ok: false, error: 'WINDOW_CLOSED' });
    expect(await db.superuser.waMessage.count({ where: { conversationId: late.id } })).toBe(0);
  });

  it('writes the hand-over event with the id hydromart-digital takes, and a repeat for a reopened chat as :<n>', async () => {
    const c = await chat({ state: 'BOT', handoffAt: null });
    const at = new Date();
    await withLegalEntities(db.app, [A], (tx) => raiseHandoff(tx, c.id, A, at));
    await withLegalEntities(db.app, [A], (tx) => raiseHandoff(tx, c.id, A, at));
    expect((await events()).map((e) => e.eventId)).toEqual([`ai-cs:${c.id}`, `ai-cs:${c.id}:1`]);
    expect((await events())[0]).toMatchObject({ event: 'ai.cs_handoff', state: 'PENDING', data: { conversationId: c.id, legalEntityId: A } });
  });

  it('closes and reopens within 7 days (marks cleared, a new hand-over event), refuses later, and refuses when a newer chat is open', async () => {
    const c = await chat();
    await db.superuser.waSlaMark.create({ data: { conversationId: c.id, legalEntityId: A, level: 'REMIND' } });
    expect(await close(deps(), ani, c.id, 'RESOLVED')).toEqual({ ok: true, done: 'CLOSED' });
    expect(await reopen(deps(), ani, c.id)).toEqual({ ok: true, done: 'REOPENED' });
    expect(await db.superuser.waSlaMark.count({ where: { conversationId: c.id } })).toBe(0);
    expect((await events()).map((e) => e.eventId)).toEqual([`ai-cs:${c.id}`]);

    // closed 8 days ago: too late
    await close(deps(), ani, c.id, 'RESOLVED');
    await db.superuser.waConversation.update({ where: { id: c.id }, data: { closedAt: new Date(Date.now() - 8 * DAY) } });
    expect(await reopen(deps(), ani, c.id)).toEqual({ ok: false, error: 'REOPEN_EXPIRED' });

    // the customer wrote again and a newer chat is open: the partial unique index refuses a second open one
    await db.superuser.waConversation.update({ where: { id: c.id }, data: { closedAt: new Date() } });
    await chat({ state: 'BOT', handoffAt: null });
    expect(await reopen(deps(), ani, c.id)).toEqual({ ok: false, error: 'ALREADY_OPEN' });
  });

  it('marks the waiting chat once per level, from the working minutes since the hand-over', async () => {
    // Monday 30 Nov 2026, 08:00 WIB
    const handoff = new Date('2026-11-30T01:00:00Z');
    const c = await chat({ handoffAt: handoff });
    const run = (iso: string) => sweepCs(db.app, cfg, new Date(iso));
    expect(await run('2026-11-30T01:14:00Z')).toEqual({ reminded: 0, escalated: 0 });
    expect(await run('2026-11-30T01:15:00Z')).toEqual({ reminded: 1, escalated: 0 });
    expect(await run('2026-11-30T01:30:00Z')).toEqual({ reminded: 0, escalated: 0 });
    expect(await run('2026-11-30T02:00:00Z')).toEqual({ reminded: 0, escalated: 1 });
    expect(await run('2026-11-30T05:00:00Z')).toEqual({ reminded: 0, escalated: 0 });
    expect((await events()).map((e) => e.eventId)).toEqual([`ai-cs-overdue:${c.id}:ESCALATE`, `ai-cs-overdue:${c.id}:REMIND`]);
    expect((await events())[0]).toMatchObject({ event: 'ai.cs_overdue', data: { conversationId: c.id, legalEntityId: A, level: 'ESCALATE' } });
  });

  it('does not count the night: a chat handed over at 16:50 has waited 10 minutes at 08:00 the next day', async () => {
    await chat({ handoffAt: new Date('2026-11-30T09:50:00Z') }); // Monday 16:50 WIB
    expect(await sweepCs(db.app, cfg, new Date('2026-12-01T01:00:00Z'))).toEqual({ reminded: 0, escalated: 0 }); // Tuesday 08:00 WIB = 10 working minutes
    expect(await sweepCs(db.app, cfg, new Date('2026-12-01T01:05:00Z'))).toEqual({ reminded: 1, escalated: 0 }); // 15
  });

  it('writes an audit row with ids only on opening a chat (once per 15 minutes) and refuses to change one', async () => {
    const c = await chat({ state: 'WITH_CS', assignedTo: ANI, assignedName: 'Ani', unread: 3 });
    await db.superuser.waMessage.create({ data: { legalEntityId: A, conversationId: c.id, direction: 'IN', sender: 'CUSTOMER', kind: 'TEXT', body: 'rahasia', status: 'RECEIVED', monthKey: '2026-11' } });
    const first = await openThread(deps(), ani, c.id);
    await openThread(deps(), ani, c.id);
    expect(first?.messages.map((m) => m.body)).toEqual(['rahasia']);
    expect(await db.superuser.waAudit.count({ where: { action: 'OPEN', conversationId: c.id } })).toBe(1);
    expect((await db.superuser.waConversation.findUniqueOrThrow({ where: { id: c.id } })).unread).toBe(0);
    expect(JSON.stringify(await db.superuser.waAudit.findMany())).not.toContain('rahasia');
    await expect(db.app.$executeRawUnsafe(`UPDATE wa_audit SET action = 'CLOSE'`)).rejects.toThrow();
  });

  it('lists without a body, newest first, and only the waiting chats on the Menunggu tab', async () => {
    await chat({ handoffAt: new Date(Date.now() - 60_000) });
    await chat({ state: 'WITH_CS', assignedTo: ANI, assignedName: 'Ani' }, '6281200000204');
    const waiting = await listConversations(deps(), ani, 'menunggu', null);
    expect(waiting?.rows).toHaveLength(1);
    expect(waiting?.rows[0]?.preview).toBeNull();
    expect((await listConversations(deps(), ani, 'saya', null))?.rows).toHaveLength(1);
    expect((await listConversations(deps(), ani, 'semua', null))?.rows).toHaveLength(2);
  });

  it('sets caps, audits the edit, and the pause stops every send until a manager resumes', async () => {
    expect(await setCap(deps(), rina, 'SERVICE', '10', '', '')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setCap(deps(), boss, 'SERVICE', '10', '', '')).toEqual({ ok: true, done: 'CAP_SAVED' });
    expect((await db.superuser.waCap.findUniqueOrThrow({ where: { line_category: { line: 'CS', category: 'SERVICE' } } })).monthlyMessages).toBe(10);
    const c = await chat({ state: 'WITH_CS', assignedTo: ANI, assignedName: 'Ani' });
    expect(await setPaused(deps(), ani, true)).toEqual({ ok: true, done: 'PAUSED' });
    expect(await replyText(deps(), ani, c.id, 'Halo', randomUUID())).toEqual({ ok: false, error: 'PAUSED' });
    expect(await setPaused(deps(), ani, false)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setPaused(deps(), boss, false)).toEqual({ ok: true, done: 'RESUMED' });
    expect((await replyText(deps(), ani, c.id, 'Halo', randomUUID())).ok).toBe(true);
    expect(await db.superuser.waAudit.count({ where: { action: { in: ['CAP_EDIT', 'PAUSE', 'RESUME'] } } })).toBe(3);
  });

  // Owner decision 23 Dec 2026: a chat quiet for 30 days closes by itself, so wa_purge_expired can empty it 90 days later.
  it('closes a chat quiet for 30 days as CUSTOMER_GONE by nobody, keeps a younger one and a closed one as they are', async () => {
    const at = new Date();
    const idle = new Date(at.getTime() - 31 * DAY);
    const bot = await chat({ state: 'BOT', handoffAt: null, lastMessageAt: idle });
    const waiting = await chat({ handoffAt: idle, lastMessageAt: idle }, '6281200000205');
    const young = await chat({ state: 'BOT', handoffAt: null, lastMessageAt: new Date(at.getTime() - 29 * DAY) }, '6281200000206');
    const done = await chat({ state: 'CLOSED', closedAt: idle, closedBy: ANI, closeReason: 'RESOLVED', lastMessageAt: idle }, '6281200000207');
    const timed = { ...deps(), now: () => at };

    expect(await closeIdle(timed)).toBe(2);
    const row = (id: string) => db.superuser.waConversation.findUniqueOrThrow({ where: { id } });
    const closedBot = await row(bot.id);
    const closedWaiting = await row(waiting.id);
    expect(closedBot).toMatchObject({ state: 'CLOSED', closedBy: null, closeReason: 'CUSTOMER_GONE' });
    expect(closedWaiting).toMatchObject({ state: 'CLOSED', closedBy: null, closeReason: 'CUSTOMER_GONE' });
    // each row its own stamp, a millisecond apart and just before the round's clock (the Selesai tab pages on it)
    for (const c of [closedBot, closedWaiting]) {
      expect(c.closedAt!.getTime()).toBeLessThan(at.getTime());
      expect(c.closedAt!.getTime()).toBeGreaterThan(at.getTime() - 1000);
    }
    expect(closedBot.closedAt!.getTime()).not.toBe(closedWaiting.closedAt!.getTime());
    expect(await row(young.id)).toMatchObject({ state: 'BOT', closedAt: null });
    expect(await row(done.id)).toMatchObject({ closedAt: idle, closedBy: ANI, closeReason: 'RESOLVED' });
    // no person acted, so no audit row; a second round finds nothing
    expect(await db.superuser.waAudit.count()).toBe(0);
    expect(await closeIdle(timed)).toBe(0);
    // "Selesai" lists the chat that reached a person, not the one that only met the menu (it never showed while open either)
    expect((await listConversations(timed, ani, 'selesai', null))?.rows.map((r) => r.id)).toEqual([waiting.id]);
  });

  it('leaves open a quiet chat that a person reopened, claimed or opened in the last 30 days', async () => {
    const idle = new Date(Date.now() - 31 * DAY);
    // closed after a long quiet, then reopened by CS today: the hand-over is fresh, the next round must not undo it
    const back = await chat({ state: 'CLOSED', closedAt: new Date(Date.now() - DAY), closedBy: ANI, closeReason: 'RESOLVED', handoffAt: idle, lastMessageAt: idle });
    expect(await reopen(deps(), ani, back.id)).toEqual({ ok: true, done: 'REOPENED' });
    // waiting a month with no message, claimed just now: not closed under its new holder
    const held = await chat({ handoffAt: idle, lastMessageAt: idle }, '6281200000208');
    expect((await claim(deps(), rina, held.id, 'CLAIM')).ok).toBe(true);
    expect(await closeIdle(deps())).toBe(0);
    expect((await db.superuser.waConversation.findUniqueOrThrow({ where: { id: back.id } })).state).toBe('WAITING_CS');
    expect((await db.superuser.waConversation.findUniqueOrThrow({ where: { id: held.id } })).state).toBe('WITH_CS');
  });

  it('counts a fresh hand-over as activity on its own, and an audit row older than 30 days as none', async () => {
    const idle = new Date(Date.now() - 31 * DAY);
    // handed over yesterday, no message since a month ago, no audit row: open (handoffAt alone keeps it)
    const handed = await chat({ handoffAt: new Date(Date.now() - DAY), lastMessageAt: idle });
    // opened by CS 40 days ago, nothing since: closed (an old audit row is no activity)
    const stale = await chat({ handoffAt: idle, lastMessageAt: idle }, '6281200000209');
    await db.superuser.waAudit.create({ data: { legalEntityId: A, actor: ANI, action: 'OPEN', conversationId: stale.id, at: new Date(Date.now() - 40 * DAY) } });
    expect(await closeIdle(deps())).toBe(1);
    expect((await db.superuser.waConversation.findUniqueOrThrow({ where: { id: handed.id } })).state).toBe('WAITING_CS');
    expect((await db.superuser.waConversation.findUniqueOrThrow({ where: { id: stale.id } })).state).toBe('CLOSED');
  });

  // UU PDP: the privacy policy promises deletion on request; number 2's data goes, the STOP ledger stays.
  it('erases one number for a manager: its contact, chats and messages go; the STOP ledger and other numbers stay', async () => {
    const c = await chat();
    const other = await chat({}, '6281200000303');
    const B = randomUUID();
    const elsewhere = await db.superuser.waContact.create({ data: { legalEntityId: B, phone: PHONE } });
    await db.superuser.waMessage.create({ data: { legalEntityId: A, conversationId: c.id, direction: 'IN', sender: 'CUSTOMER', kind: 'TEXT', body: 'halo', metaMessageId: 'wamid.ERASE1', status: 'RECEIVED', monthKey: '2026-12' } });
    await db.superuser.waMenuSession.create({ data: { conversationId: c.id, legalEntityId: A, node: 'MENU' } });
    await db.superuser.waSlaMark.create({ data: { conversationId: c.id, legalEntityId: A, level: 'REMIND' } });
    await db.superuser.waInboundEvent.createMany({ data: [{ eventKey: 'wamid.ERASE1', kind: 'message' }, { eventKey: 'wamid.ERASE1:read', kind: 'status' }, { eventKey: 'wamid.KEEP1', kind: 'message' }] });
    await db.superuser.waOptout.create({ data: { legalEntityId: A, phone: PHONE, purpose: 'MARKETING', granted: false, source: 'KEYWORD' } });
    expect(await eraseNumber(deps(), ani, '0812 0000 0202')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await eraseNumber({ db: db.app, cfg: sales, fetchImpl: meta() }, boss, PHONE)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await eraseNumber(deps(), boss, 'bukan nomor')).toEqual({ ok: false, error: 'BAD_INPUT' });
    expect(await eraseNumber(deps(), boss, '+62 812-0000-0202')).toEqual({ ok: true, done: 'ERASED', conversations: 1 });
    expect(await db.superuser.waContact.count({ where: { phone: PHONE, legalEntityId: A } })).toBe(0);
    expect(await db.superuser.waConversation.count({ where: { id: c.id } })).toBe(0);
    expect(await db.superuser.waMessage.count({ where: { conversationId: c.id } })).toBe(0);
    expect(await db.superuser.waMenuSession.count({ where: { conversationId: c.id } })).toBe(0);
    expect(await db.superuser.waSlaMark.count({ where: { conversationId: c.id } })).toBe(0);
    expect((await db.superuser.waInboundEvent.findMany({ select: { eventKey: true } })).map((e) => e.eventKey)).toEqual(['wamid.KEEP1']);
    expect(await db.superuser.waContact.count({ where: { id: elsewhere.id } })).toBe(1);
    expect(await db.superuser.waConversation.count({ where: { id: other.id } })).toBe(1);
    expect(await db.superuser.waOptout.count({ where: { phone: PHONE } })).toBe(1);
    const row = await db.superuser.waAudit.findFirstOrThrow({ where: { action: 'ERASE' } });
    expect(row).toMatchObject({ actor: ADMIN, conversationId: null, detail: { conversations: 1 } });
    expect(JSON.stringify(row.detail)).not.toContain('0202');
    expect(await eraseNumber(deps(), boss, '081200000202')).toEqual({ ok: false, error: 'NO_NUMBER' });
  });

  it('waits with the erase while a pay tap may still place that number\'s order, and not for a dead claim', async () => {
    const c = await chat();
    await db.superuser.waMenuSession.create({ data: { conversationId: c.id, legalEntityId: A, node: 'ORDER', orderDraftState: 'PLACING', orderDraftClaimedAt: new Date() } });
    expect(await eraseNumber(deps(), boss, PHONE)).toEqual({ ok: false, error: 'ORDER_PLACING' });
    await db.superuser.waMenuSession.update({ where: { conversationId: c.id }, data: { orderDraftState: 'UNKNOWN' } });
    expect(await eraseNumber(deps(), boss, PHONE)).toEqual({ ok: false, error: 'ORDER_PLACING' });
    expect(await db.superuser.waContact.count({ where: { phone: PHONE } })).toBe(1);
    // A claim older than RECLAIM_MS (a crash mid-pay): HD refuses it past placeBy, so it no longer holds the erase.
    await db.superuser.waMenuSession.update({ where: { conversationId: c.id }, data: { orderDraftState: 'PLACING', orderDraftClaimedAt: new Date(Date.now() - 10 * 60_000) } });
    expect(await eraseNumber(deps(), boss, PHONE)).toEqual({ ok: true, done: 'ERASED', conversations: 1 });
  });

  // Owner, 24 Dec 2026: number 3 too, except a chat whose sequence run is still live (its next message must reach this chat).
  it('closes a quiet Sales chat, and keeps one with a live sequence run open', async () => {
    const quiet = await chat({ state: 'BOT', handoffAt: null, lastMessageAt: new Date(Date.now() - 31 * DAY) });
    const running = await chat({ state: 'WAITING_CS', handoffAt: new Date(Date.now() - 40 * DAY), lastMessageAt: new Date(Date.now() - 31 * DAY) }, '6281200000404');
    await db.superuser.waSequenceRun.create({ data: { legalEntityId: A, conversationId: running.id, sequence: 'REENGAGE', anchorAt: new Date(Date.now() - 31 * DAY), nextDueAt: new Date(Date.now() + 44 * DAY) } });
    expect(await closeIdle({ db: db.app, cfg: sales })).toBe(1);
    expect(await db.superuser.waConversation.findUniqueOrThrow({ where: { id: quiet.id } })).toMatchObject({ state: 'CLOSED', closeReason: 'CUSTOMER_GONE', closedBy: null });
    expect((await db.superuser.waConversation.findUniqueOrThrow({ where: { id: running.id } })).state).toBe('WAITING_CS');
  });
});
