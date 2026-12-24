import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { createIntake } from '@/lib/leads/intake';
import { sweepLeads } from '@/lib/leads/sla';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { waConfig } from '@/lib/wa/config';
import { close, listConversations, openThread, reopen, setCap, type Who } from '@/lib/wa/cs';
import { listSales, passChat, sendTemplate, setAutomation, sweepSalesChats, takeChat } from '@/lib/wa/sales/inbox';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// SA-3 on real Postgres: the guarantees that live in SQL (RLS keeps number 2's chats out of the Sales inbox and the
// other way round, one winner of Ambil takes the chat and its prospect, the SLA marks once per level and the lead
// event only with a prospect, the marketing template needs the person's own opt-in). Meta is a fake.
const A = randomUUID(); // number 3 (Sales): the calon mitra entity
const B = randomUUID(); // number 2 (CS)
const ADMIN = randomUUID();
const ME = randomUUID();
const OTHER = randomUUID();
// Monday 23 Nov 2026, 09:00 WIB
const T0 = new Date('2026-11-23T02:00:00Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const DAY = 86_400_000;

const base = { ACCESS_TOKEN: 'A'.repeat(40), APP_SECRET: 's'.repeat(40), VERIFY_TOKEN: 'v'.repeat(40), PHONE_NUMBER_ID: '555666777', WABA_ID: '100200300', GRAPH_VERSION: 'v21.0' };
const env = (p: 'WA2' | 'WA3', entity: string) => ({ [`${p}_ENABLED`]: 'true', ...Object.fromEntries(Object.entries(base).map(([k, v]) => [`${p}_${k}`, v])), [`${p}_LEGAL_ENTITY_ID`]: entity });
const sales = waConfig({ ...env('WA3', A), WA2_LEGAL_ENTITY_ID: B }, 'SALES');
const cs = waConfig(env('WA2', B));
if (!sales.ready || !cs.ready) throw new Error('test config');
const me: Who = { id: ME, name: 'Ani', reply: true, manage: false };
const other: Who = { id: OTHER, name: 'Rina', reply: true, manage: false };
const boss: Who = { id: ADMIN, name: 'Direktur', reply: true, manage: true };

let db: FreshDatabase;
const meta = () => vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }), { status: 200 }));
const deps = (fetchImpl: typeof fetch = meta()) => ({ db: db.app, cfg: sales, fetchImpl });
const csDeps = { db: undefined as unknown as PrismaClient, cfg: cs };
const chat = async (entity: string, phone: string, over: Record<string, unknown> = {}) => {
  const contact = await withLegalEntities(db.app, [entity], (tx) => tx.waContact.upsert({ where: { legalEntityId_phone: { legalEntityId: entity, phone } }, create: { legalEntityId: entity, phone }, update: {}, select: { id: true } }));
  return withLegalEntities(db.app, [entity], (tx) =>
    tx.waConversation.create({ data: { legalEntityId: entity, contactId: contact.id, state: 'WAITING_CS', handoffAt: T0, windowUntil: new Date(Date.now() + DAY), ...over } }),
  );
};
/** A calon mitra in the shared queue, as the number-3 flow leaves it, whose phone is the chat's. */
const prospect = async (phone: string, now = T0) => {
  const r = await createIntake(
    db.app,
    A,
    { fullName: 'Budi Santoso', phone: `+${phone}`, city: 'Bekasi', province: 'Jawa Barat', capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', src: null },
    now,
    { source: 'WA_NUMBER_3', consent: null, formConsentVersion: '2026-11-28', formConsentAt: now, createNote: 'WhatsApp nomor 3', repeatNote: 'chat WhatsApp nomor 3' },
  );
  // The prospect row takes the database clock as created_at; the sweeps here run on T0, so pin it to the injected clock.
  await db.superuser.prospect.update({ where: { id: r.prospectId! }, data: { createdAt: now } });
  return r.prospectId;
};
const ctx = (actor: string) => ({ db: db.app, legalEntityIds: [A], actor });
const overdue = () => db.superuser.hdEvent.findMany({ where: { event: 'ai.lead_overdue' }, orderBy: { eventId: 'asc' } });

describeDb('SA-3: the Sales inbox of number 3 on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
    csDeps.db = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_optouts, wa_caps, wa_cost_counters, wa_templates, wa_audit, prospects, crm_legal_entities, hd_events CASCADE');
    for (const [line, category] of [['SALES', 'SERVICE'], ['SALES', 'MARKETING'], ['CS', 'SERVICE'], ['CS', 'UTILITY']] as const) {
      await db.superuser.waCap.create({ data: { line, category, monthlyMessages: 100, updatedBy: ADMIN } });
    }
  });

  it('never shows a number-2 chat in the Sales inbox, nor a Sales chat in the CS inbox', async () => {
    const s = await chat(A, '6281200000401');
    const c = await chat(B, '6281200000402');
    expect((await listSales(deps(), me, 'semua', null))?.rows.map((r) => r.id)).toEqual([s.id]);
    expect((await listSales(deps(), me, 'antrean', null))?.rows.map((r) => r.id)).toEqual([s.id]);
    expect((await listConversations(csDeps, me, 'semua', null))?.rows.map((r) => r.id)).toEqual([c.id]);
    // by id, across the line: the other entity's row is invisible
    expect(await openThread(deps(), me, c.id)).toBeNull();
    expect(await openThread(csDeps, me, s.id)).toBeNull();
  });

  it('lets exactly one of two parallel Ambil win, and the prospect leaves the queue with the winner', async () => {
    const phone = '6281200000403';
    const p = await prospect(phone);
    const c = await chat(A, phone);
    const out = await Promise.all([takeChat(deps(), ctx(ME), me, c.id), takeChat(deps(), ctx(OTHER), other, c.id)]);
    expect(out.filter((o) => o.ok)).toHaveLength(1);
    const row = await db.superuser.waConversation.findUniqueOrThrow({ where: { id: c.id } });
    const pic = (await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } })).picAccountId;
    expect(row.state).toBe('WITH_CS');
    expect(pic).toBe(row.assignedTo);
    // the loser changed nothing: the chat and the prospect belong to the winner alone
    const loser = out.findIndex((o) => !o.ok) === 0 ? ME : OTHER;
    expect(row.assignedTo).not.toBe(loser);
    expect(await db.superuser.prospectHistory.count({ where: { prospectId: p, kind: 'PIC' } })).toBe(1);
  });

  it('passes the chat and its prospect to another PIC through assignPic, only from the holder', async () => {
    const phone = '6281200000404';
    const p = await prospect(phone);
    const c = await chat(A, phone, { state: 'WITH_CS', assignedTo: ME, assignedName: 'Ani' });
    expect(await passChat(deps(), ctx(OTHER), other, c.id, ME, 'Ani')).toEqual({ ok: false, error: 'NOT_YOURS' });
    expect(await passChat(deps(), ctx(ME), me, c.id, OTHER, 'Rina')).toEqual({ ok: true, done: 'PASSED' });
    expect((await db.superuser.prospect.findUniqueOrThrow({ where: { id: p } })).picAccountId).toBe(OTHER);
    expect(await db.superuser.waConversation.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ assignedTo: OTHER, assignedName: 'Rina' });
    expect(await db.superuser.prospectHistory.count({ where: { prospectId: p, kind: 'PIC' } })).toBe(1);
    // a chat nobody linked to a calon mitra cannot be passed
    const lone = await chat(A, '6281200000405', { state: 'WITH_CS', assignedTo: ME, assignedName: 'Ani' });
    expect(await passChat(deps(), ctx(ME), me, lone.id, OTHER, 'Rina')).toEqual({ ok: false, error: 'NO_PROSPECT' });
  });

  it('marks the SLA once per level, raises ai.lead_overdue only for a chat with a prospect, and the lead sweep covers WA_NUMBER_3', async () => {
    const phone = '6281200000406';
    const p = await prospect(phone);
    // a chat may give no province, and hydromart-digital refuses a notice without one
    await db.superuser.prospect.update({ where: { id: p! }, data: { province: null } });
    const withP = await chat(A, phone);
    const without = await chat(A, '6281200000407');
    expect(await sweepSalesChats(db.app, sales, at(20))).toEqual({ reminded: 0, escalated: 0 });
    expect(await sweepSalesChats(db.app, sales, at(35))).toEqual({ reminded: 2, escalated: 0 });
    expect(await sweepSalesChats(db.app, sales, at(40))).toEqual({ reminded: 0, escalated: 0 });
    expect((await overdue()).map((e) => e.eventId)).toEqual([`ai-lead-overdue:${p}:REMIND`]);
    expect(await sweepSalesChats(db.app, sales, at(125))).toEqual({ reminded: 0, escalated: 2 });
    expect((await overdue()).map((e) => e.eventId)).toEqual([`ai-lead-overdue:${p}:ESCALATE`, `ai-lead-overdue:${p}:REMIND`]);
    expect((await overdue()).map((e) => (e.data as { province: string }).province)).toEqual(['Bekasi', 'Bekasi']);
    expect(await db.superuser.waSlaMark.count({ where: { conversationId: { in: [withP.id, without.id] } } })).toBe(4);
    // the lead SLA now also watches a chat-born lead (it used to look at form leads only); its event ids are the same, so nothing is sent twice
    expect(await sweepLeads(db.app, at(125))).toMatchObject({ reminded: 1, escalated: 0 });
    expect(await overdue()).toHaveLength(2);
  });

  it('pauses automation per chat and writes it to the audit without a text', async () => {
    const c = await chat(A, '6281200000408');
    expect(await setAutomation(deps(), me, c.id, true)).toEqual({ ok: true, done: 'AUTOMATION_PAUSED' });
    expect((await listSales(deps(), me, 'semua', null))?.rows[0]).toMatchObject({ automationPaused: true });
    expect(await setAutomation(deps(), me, c.id, false)).toEqual({ ok: true, done: 'AUTOMATION_RESUMED' });
    const rows = await db.superuser.waAudit.findMany({ where: { conversationId: c.id }, orderBy: { at: 'asc' } });
    expect(rows.map((r) => [r.action, r.detail])).toEqual([['PAUSE', { automation: true }], ['RESUME', { automation: true }]]);
  });

  it('sends a marketing template only to someone who said Boleh, and an approved one outside the window', async () => {
    const phone = '6281200000409';
    await db.superuser.waTemplate.create({ data: { line: 'SALES', name: 'sales_ringan', language: 'id', category: 'MARKETING', bodyParams: 0, status: 'APPROVED' } });
    const c = await chat(A, phone, { state: 'WITH_CS', assignedTo: ME, assignedName: 'Ani', windowUntil: new Date(Date.now() - 1000) });
    const f = meta();
    expect(await sendTemplate(deps(f), me, c.id, randomUUID(), 'sales_ringan')).toEqual({ ok: false, error: 'NO_OPTIN' });
    expect(f).not.toHaveBeenCalled();
    await db.superuser.waOptout.create({ data: { legalEntityId: A, phone, purpose: 'MARKETING', granted: true, source: 'BUTTON', sourceRef: 'opt:mkt:yes', pushedAt: new Date() } });
    expect(await sendTemplate(deps(f), me, c.id, randomUUID(), 'sales_ringan')).toEqual({ ok: true, done: 'TEMPLATE' });
    expect(f).toHaveBeenCalledTimes(1);
    // a template with parameters, or one that is not number 3's, is refused before any send
    expect(await sendTemplate(deps(f), me, c.id, randomUUID(), 'sales_jadwal_konfirmasi')).toEqual({ ok: false, error: 'BAD_INPUT' });
    expect(await sendTemplate(deps(f), me, c.id, randomUUID(), 'cs_lanjutan')).toEqual({ ok: false, error: 'BAD_INPUT' });
  });

  it('keeps the caps per line: Sales may hold a marketing cap, number 2 never can', async () => {
    expect(await setCap(deps(), boss, 'MARKETING', '150', '', '')).toEqual({ ok: true, done: 'CAP_SAVED' });
    expect(await db.superuser.waCap.findUniqueOrThrow({ where: { line_category: { line: 'SALES', category: 'MARKETING' } } })).toMatchObject({ monthlyMessages: 150, rateIdr: null });
    expect(await setCap(csDeps, boss, 'MARKETING', '150', '', '')).toEqual({ ok: false, error: 'BAD_INPUT' });
    expect(await db.superuser.waCap.count({ where: { line: 'CS', category: 'MARKETING' } })).toBe(0);
  });

  it('reopens a Sales chat without a CS hand-over event, and a new SLA starts', async () => {
    const c = await chat(A, '6281200000410', { state: 'WITH_CS', assignedTo: ME, assignedName: 'Ani' });
    await db.superuser.waSlaMark.create({ data: { conversationId: c.id, legalEntityId: A, level: 'REMIND' } });
    expect(await close(deps(), me, c.id, 'RESOLVED')).toEqual({ ok: true, done: 'CLOSED' });
    expect(await reopen(deps(), me, c.id)).toEqual({ ok: true, done: 'REOPENED' });
    expect(await db.superuser.waSlaMark.count({ where: { conversationId: c.id } })).toBe(0);
    expect(await db.superuser.hdEvent.count({ where: { event: 'ai.cs_handoff' } })).toBe(0);
  });
});
