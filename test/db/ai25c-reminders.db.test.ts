import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { runInvoiceReminders, purgeReminders } from '@/lib/docs/reminders';
import { REPEAT_NOTE, createIntake } from '@/lib/leads/intake';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { waConfig } from '@/lib/wa/config';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-25c on real Postgres: doc_reminders (FORCE RLS per legal entity, UNIQUE source + ref + kind, reason codes, the kind/source
// check, 24-month purge) and the daily run (one reminder per kind even under two runs at once, through the one gate, stops read
// inside the transaction). Meta is a fake. The run's clock is injected (Wed 16 Dec 2026, 10:00 WIB, the due day of the invoices
// below). wa_messages.created_at and doc_reminders.at take the DATABASE clock, which is NOT the injected one (it may be before or after it),
// so no test compares them to it: every message a test needs in the past is written with an explicit created_at (the 3/7 d exemption test), and
// no assertion depends on the created_at of a message a run sent itself (each contact gets at most one).
const A = randomUUID();
const B = randomUUID();
const ADMIN = randomUUID();
const WED = new Date('2026-12-16T03:00:00Z'); // 10:00 WIB
const HOUR = 3_600_000;
const ENV = { INVOICES_ENABLED: 'true', INVOICE_REMINDERS_ENABLED: 'true' };

const base = { ACCESS_TOKEN: 'A'.repeat(40), APP_SECRET: 's'.repeat(40), VERIFY_TOKEN: 'v'.repeat(40), PHONE_NUMBER_ID: '555666777', WABA_ID: '100200300', GRAPH_VERSION: 'v21.0' };
const sales = waConfig({ WA3_ENABLED: 'true', ...Object.fromEntries(Object.entries(base).map(([k, v]) => [`WA3_${k}`, v])), WA3_LEGAL_ENTITY_ID: A, WA2_LEGAL_ENTITY_ID: B }, 'SALES');
if (!sales.ready) throw new Error('test config');

let db: FreshDatabase;
const meta = () => vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }), { status: 200 }));
const run = (fetchImpl: typeof fetch = meta(), env: Record<string, string> = ENV) => runInvoiceReminders({ db: db.app, cfg: sales, now: () => WED, fetchImpl }, env);
const scoped = <T>(work: Parameters<typeof withLegalEntities<T>>[2], entity = A) => withLegalEntities(db.app, [entity], work);
const out = () => db.superuser.waMessage.findMany({ where: { direction: 'OUT' }, orderBy: { createdAt: 'asc' } });
const reminders = () => db.superuser.docReminder.findMany({ orderBy: [{ refId: 'asc' }, { dueDay: 'asc' }] });

/** A calon mitra who wrote earlier (a chat of their own), said Lanjut and has a consented number. */
const lead = async (phone: string) => {
  const heard = new Date(WED.getTime() - 25 * HOUR);
  const contact = await scoped((tx) => tx.waContact.create({ data: { legalEntityId: A, phone, lastInboundAt: heard }, select: { id: true } }));
  const conversation = await scoped((tx) => tx.waConversation.create({ data: { legalEntityId: A, contactId: contact.id, state: 'WAITING_CS', handoffAt: heard, windowUntil: new Date(heard.getTime() + 24 * HOUR) }, select: { id: true } }));
  const r = await createIntake(
    db.app,
    A,
    { fullName: 'Budi Santoso', phone: `+${phone}`, city: 'Bekasi', province: 'Jawa Barat', capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', src: null },
    heard,
    { source: 'WA_NUMBER_3', consent: null, formConsentVersion: '2026-11-28', formConsentAt: heard, createNote: 'WhatsApp nomor 3', repeatNote: 'chat WhatsApp nomor 3' },
  );
  await scoped((tx) => tx.waSalesState.create({ data: { conversationId: conversation.id, legalEntityId: A, step: 'DONE', consentDataAt: heard, prospectId: r.prospectId } }));
  // createIntake with consent null leaves the number WITHOUT the person's consent (sequences do not read it, a reminder does): give it, as a Lanjut or a form would.
  await db.superuser.prospectPhone.updateMany({ where: { prospectId: r.prospectId! }, data: { consent: true, consentAt: heard, consentSource: 'FORM_PUBLIK', consentVersion: '2026-11-28' } });
  return { prospectId: r.prospectId!, phone };
};
/** An ISSUED invoice written the way the issue trigger leaves it (triggers off for the insert: the invoice rules are AI-25b's tests). */
let seq = 6;
const issued = async (prospectId: string, dueOn = '2026-12-16', status: 'ISSUED' | 'PAID' | 'VOID' = 'ISSUED') => {
  const id = randomUUID();
  const number = `HKP/INV/2026/${String(++seq).padStart(5, '0')}`; // unique per entity: the first of a test is 00007
  const extra = status === 'PAID' ? ", paid_on = '2026-12-10', paid_amount_idr = 15000000, paid_ref = 'Mutasi 10/12', paid_marked_by = '" + ADMIN + "', paid_marked_at = now()" : status === 'VOID' ? ", void_reason = 'salah', voided_by = '" + ADMIN + "', voided_at = now()" : '';
  await db.superuser.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
    await tx.$executeRawUnsafe(
      `INSERT INTO invoices (id, legal_entity_id, prospect_id, kind, status, number, bill_to_name, bill_to_city, subtotal_idr, ppn_bp, ppn_idr, total_idr, prospectus_version_label, handover_id, issue_date, due_on, account_id, bank_name, account_number, account_holder, seller_name, snapshot_sha256, created_by, issued_by, issued_at)
       VALUES ('${id}', '${A}', '${prospectId}', 'REGULAR', 'ISSUED', '${number}', 'Budi Santoso', 'Bekasi', 15000000, 0, 0, 15000000, 'v1', '${randomUUID()}', '2026-12-02', '${dueOn}', '${randomUUID()}', 'Bank Contoh', '1234567890', 'PT Hydromart Kelola Profesional', 'PT Hydromart Kelola Profesional', '${'a'.repeat(64)}', '${randomUUID()}', '${ADMIN}', now())`,
    );
    if (status !== 'ISSUED') await tx.$executeRawUnsafe(`UPDATE invoices SET status = '${status}'${extra} WHERE id = '${id}'`);
  });
  return id;
};
const caps = (monthly = 50) =>
  db.superuser.waCap.upsert({ where: { line_category: { line: 'SALES', category: 'UTILITY' } }, create: { line: 'SALES', category: 'UTILITY', monthlyMessages: monthly, updatedBy: ADMIN }, update: { monthlyMessages: monthly, paused: false } });

describeDb('AI-25c: invoice reminders on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    seq = 6;
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_optouts, wa_caps, wa_cost_counters, wa_templates, doc_reminders, prospects, crm_legal_entities, hd_events CASCADE');
    await db.superuser.waTemplate.create({ data: { line: 'SALES', name: 'sales_pengingat_tagihan', language: 'id', category: 'UTILITY', bodyParams: 3, status: 'APPROVED' } });
  });

  it('has FORCE RLS: another legal entity, or no scope at all, sees no reminder', async () => {
    const [flags] = await db.superuser.$queryRawUnsafe<{ rls: boolean; force: boolean }[]>(`SELECT relrowsecurity AS rls, relforcerowsecurity AS force FROM pg_class WHERE relname = 'doc_reminders'`);
    expect(flags).toEqual({ rls: true, force: true });
    const ref = randomUUID();
    await scoped((tx) => tx.docReminder.create({ data: { legalEntityId: A, source: 'INVOICE', refId: ref, kind: 'DUE', dueDay: '2026-12-16', status: 'SKIPPED', reason: 'MISSED' } }));
    expect(await scoped((tx) => tx.docReminder.count(), A)).toBe(1);
    expect(await scoped((tx) => tx.docReminder.count(), B)).toBe(0);
    expect(await db.app.docReminder.count()).toBe(0);
    // and a row cannot be written into an entity that is not in scope
    await expect(scoped((tx) => tx.docReminder.create({ data: { legalEntityId: B, source: 'INVOICE', refId: randomUUID(), kind: 'DUE', dueDay: '2026-12-16' } }), A)).rejects.toThrow();
  });

  it('is unique per source, ref and kind; a kind must belong to its source; a reason is a code', async () => {
    const ref = randomUUID();
    const insert = (source: string, kind: string, reason: string | null = null, r = ref) =>
      scoped((tx) => tx.$executeRawUnsafe(`INSERT INTO doc_reminders (id, legal_entity_id, source, ref_id, kind, due_day, reason) VALUES ('${randomUUID()}', '${A}', '${source}', '${r}', '${kind}', '2026-12-16', ${reason ? `'${reason}'` : 'NULL'})`));
    await insert('INVOICE', 'DUE');
    await expect(insert('INVOICE', 'DUE')).rejects.toThrow(/unique|duplicate/i);
    await expect(insert('INVOICE', 'LATE1')).rejects.toThrow(/doc_reminders_kind_of_source/);
    await expect(insert('PARTNER_BILL', 'DUE')).rejects.toThrow(/doc_reminders_kind_of_source/);
    await expect(insert('INVOICE', 'LATE3', 'Pembayaran sudah diterima')).rejects.toThrow(/doc_reminders_reason_code/);
    // AI-25d needs no enum migration: the bill source and its kinds are there
    await insert('PARTNER_BILL', 'LATE1');
    await insert('INVOICE', 'LATE3', 'NO_CONTACT');
  });

  it('sends the due-day reminder once as the UTILITY template through the gate, writes the rows, and a repeat sends nothing', async () => {
    const l = await lead('6281200000701');
    const inv = await issued(l.prospectId);
    await caps();
    const fetchImpl = meta();
    expect(await run(fetchImpl)).toMatchObject({ day: '2026-12-16', planned: 2, sent: 1, missed: 1, errors: 0, failed: 0 });
    const [message] = await out();
    expect(message).toMatchObject({ kind: 'TEMPLATE', category: 'UTILITY', sequence: 'INVOICE_REMINDER', status: 'SENT', params: ['HKP/INV/2026/00007', '15.000.000', 'Rabu, 16 Desember 2026'] });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await reminders()).toEqual([
      expect.objectContaining({ refId: inv, kind: 'BEFORE3', dueDay: '2026-12-13', status: 'SKIPPED', reason: 'MISSED' }),
      expect.objectContaining({ refId: inv, kind: 'DUE', dueDay: '2026-12-16', status: 'SENT', reason: null, waMessageId: message!.id, prospectId: l.prospectId }),
    ]);
    expect(await run(fetchImpl)).toMatchObject({ planned: 0, sent: 0 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('two runs at once send once and leave one row per kind (the advisory lock and the unique index)', async () => {
    const l = await lead('6281200000702');
    await issued(l.prospectId);
    await caps();
    const fetchImpl = meta();
    const [r1, r2] = await Promise.all([run(fetchImpl), run(fetchImpl)]);
    expect(r1!.sent + r2!.sent).toBe(1);
    expect(r1!.errors + r2!.errors).toBe(0);
    expect(await out()).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((await reminders()).map((r) => r.kind)).toEqual(['BEFORE3', 'DUE']);
  });

  it('is off without both switches: nothing planned, written or sent', async () => {
    const l = await lead('6281200000703');
    await issued(l.prospectId);
    await caps();
    expect(await run(meta(), { INVOICE_REMINDERS_ENABLED: 'true' })).toBeNull();
    expect(await run(meta(), {})).toBeNull();
    expect(await reminders()).toHaveLength(0);
    expect(await out()).toHaveLength(0);
  });

  it('stops for a PAID or VOID invoice, a LOST prospect, a STOP and a withdrawn number, with a code and no message', async () => {
    const paid = await lead('6281200000704');
    const voided = await lead('6281200000705');
    const lost = await lead('6281200000706');
    const stopped = await lead('6281200000707');
    const withdrawn = await lead('6281200000708');
    const paidInv = await issued(paid.prospectId, '2026-12-16', 'PAID');
    const voidInv = await issued(voided.prospectId, '2026-12-16', 'VOID');
    const lostInv = await issued(lost.prospectId);
    const stopInv = await issued(stopped.prospectId);
    const withInv = await issued(withdrawn.prospectId);
    await db.superuser.prospect.update({ where: { id: lost.prospectId }, data: { stage: 'LOST' } });
    await db.superuser.waOptout.create({ data: { legalEntityId: A, phone: stopped.phone, purpose: 'UTILITY', granted: false, source: 'KEYWORD', sourceRef: 'stop-1', pushedAt: WED } });
    await db.superuser.prospectPhone.updateMany({ where: { prospectId: withdrawn.prospectId }, data: { withdrawnAt: WED, consent: false } });
    await caps();
    const fetchImpl = meta();
    // PAID and VOID invoices are not even listed (ISSUED only): no row, no message (the in-transaction re-read is the unit test of reminders.ts).
    await run(fetchImpl);
    const byRef = (ref: string) => reminders().then((rs) => rs.filter((r) => r.refId === ref && r.kind === 'DUE').map((r) => [r.status, r.reason]));
    expect(await byRef(lostInv)).toEqual([['SKIPPED', 'STOPPED']]);
    expect(await byRef(stopInv)).toEqual([['SKIPPED', 'STOPPED']]);
    expect(await byRef(withInv)).toEqual([['SKIPPED', 'NO_CONSENT']]);
    expect(await byRef(paidInv)).toEqual([]);
    expect(await byRef(voidInv)).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await out()).toHaveLength(0);
  });

  it('exempts a reminder from the 3 per 7 days limit but not from the 24 h limit, and counts the monthly UTILITY cap', async () => {
    const l = await lead('6281200000709');
    await issued(l.prospectId);
    await caps(1);
    const contact = await db.superuser.waContact.findFirstOrThrow({ where: { phone: l.phone } });
    const conv = await db.superuser.waConversation.findFirstOrThrow({ where: { contactId: contact.id } });
    // three automated messages in the last week, none in the last 24 hours (the injected clock; created_at takes the DB clock, so write them explicitly)
    for (const days of [2, 3, 5]) {
      await db.superuser.waMessage.create({ data: { legalEntityId: A, conversationId: conv.id, direction: 'OUT', sender: 'SYSTEM', kind: 'TEMPLATE', body: '[template:sales_ringan]', status: 'SENT', category: 'MARKETING', monthKey: '2026-12', sequence: 'FOLLOWUP', createdAt: new Date(WED.getTime() - days * 24 * HOUR) } });
    }
    expect(await run()).toMatchObject({ sent: 1 });
    // the monthly (SALES, UTILITY) cap of 1 is now used: a second invoice of the same person waits (no row), it is not sent
    const second = await lead('6281200000710');
    await issued(second.prospectId);
    expect(await run()).toMatchObject({ sent: 0, waited: 1 });
    expect((await reminders()).filter((r) => r.prospectId === second.prospectId && r.kind === 'DUE')).toEqual([]);
  });

  it('writes NO_CONTACT for a person with no chat, so the invoice reads "Hubungi manual"', async () => {
    const r = await createIntake(
      db.app,
      A,
      { fullName: 'Tanpa Chat', phone: '+6281200000711', city: 'Bogor', province: 'Jawa Barat', capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', src: null },
      WED,
      { source: 'FORM_WARALABA', consent: null, formConsentVersion: '2026-11-28', formConsentAt: WED, createNote: 'form', repeatNote: REPEAT_NOTE },
    );
    await issued(r.prospectId!);
    await caps();
    expect(await run()).toMatchObject({ sent: 0, skipped: 1 });
    expect((await reminders()).find((x) => x.kind === 'DUE')).toMatchObject({ status: 'SKIPPED', reason: 'NO_CONTACT' });
  });

  it('purges reminder rows after 24 months and keeps younger ones', async () => {
    await scoped((tx) => tx.docReminder.create({ data: { legalEntityId: A, source: 'INVOICE', refId: randomUUID(), kind: 'DUE', dueDay: '2024-01-10' } }));
    await scoped((tx) => tx.docReminder.create({ data: { legalEntityId: A, source: 'INVOICE', refId: randomUUID(), kind: 'LATE3', dueDay: '2025-01-10' } }));
    await db.superuser.$executeRawUnsafe(`INSERT INTO crm_legal_entities (legal_entity_id) VALUES ('${A}') ON CONFLICT DO NOTHING`);
    await db.superuser.$executeRawUnsafe(`UPDATE doc_reminders SET at = now() - interval '25 months' WHERE kind = 'DUE'`);
    await db.superuser.$executeRawUnsafe(`UPDATE doc_reminders SET at = now() - interval '23 months' WHERE kind = 'LATE3'`);
    expect(await purgeReminders(db.app)).toBe(1);
    expect((await reminders()).map((r) => r.kind)).toEqual(['LATE3']);
  });
});
