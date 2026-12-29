import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createIntake } from '@/lib/leads/intake';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { waConfig } from '@/lib/wa/config';
import { bookingTurn, bookSlot, cancelBooking, confirmBooking, createSlots, runReminders, signLink } from '@/lib/wa/sales/booking';
import { bookingPage } from '@/lib/wa/sales/booking-page';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// SA-6 on real Postgres: the guarantees that live in SQL (RLS of slots and bookings, one booking per slot and per prospect even when
// taps race, cancel frees the slot, cascade with the prospect, the unique start per person) and the reminders (once each, STOP,
// sending hours). Meta is a fake. Times are pinned: Wed 2 Dec 2026 is the booking day, the talk is Thu 3 Dec 09:00 WIB; messages
// take the database clock for created_at, bookings are pinned with a superuser update before a tick reads them.
const A = randomUUID();
const B = randomUUID();
const ADMIN = randomUUID();
const SALES = randomUUID();
const wib = (s: string) => new Date(`${s.replace(' ', 'T')}:00+07:00`);
const WED = wib('2026-12-02 10:00');
const TALK = wib('2026-12-03 09:00');
const HOUR = 3_600_000;
const BOOKING_ENV = { SALES_BOOKING_ENABLED: 'true', SALES_BOOKING_SECRET: 'k'.repeat(40), AI_WEB_URL: 'https://ai.example' };

const base = { ACCESS_TOKEN: 'A'.repeat(40), APP_SECRET: 's'.repeat(40), VERIFY_TOKEN: 'v'.repeat(40), PHONE_NUMBER_ID: '555666777', WABA_ID: '100200300', GRAPH_VERSION: 'v21.0' };
const sales = waConfig({ WA3_ENABLED: 'true', ...Object.fromEntries(Object.entries(base).map(([k, v]) => [`WA3_${k}`, v])), WA3_LEGAL_ENTITY_ID: A, WA2_LEGAL_ENTITY_ID: B }, 'SALES');
if (!sales.ready) throw new Error('test config');

let db: FreshDatabase;
let n = 0;
const meta = () => vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }), { status: 200 }));
const deps = (now: Date) => ({ db: db.app, cfg: sales, now: () => now, fetchImpl: meta() });
const scoped = <T>(work: Parameters<typeof withLegalEntities<T>>[2]) => withLegalEntities(db.app, [A], work);
const actor = (now = WED) => ({ db: db.app, entity: A, actor: ADMIN, now });
const out = () => db.superuser.waMessage.findMany({ where: { direction: 'OUT' }, orderBy: { createdAt: 'asc' } });

/**
 * A calon mitra with a prospect; with `chat` also a number-3 conversation (Lanjut said). The 24-hour window is open or shut by BOTH clocks
 * (the code reads the injected one, the INSERT of a text reads the database's), so it is far in the future or far in the past.
 */
const lead = async (phone: string, chat: { open: boolean } | null = { open: false }) => {
  const heard = new Date(WED.getTime() - 25 * HOUR);
  const r = await createIntake(
    db.app,
    A,
    { fullName: 'Budi Santoso', phone: `+${phone}`, city: 'Bekasi', province: 'Jawa Barat', capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', src: null },
    heard,
    { source: 'WA_NUMBER_3', consent: null, formConsentVersion: '2026-11-28', formConsentAt: heard, createNote: 'WhatsApp nomor 3', repeatNote: 'chat WhatsApp nomor 3' },
  );
  let conversationId: string | null = null;
  if (chat) {
    const contact = await scoped((tx) => tx.waContact.create({ data: { legalEntityId: A, phone, lastInboundAt: heard }, select: { id: true } }));
    const conversation = await scoped((tx) =>
      tx.waConversation.create({ data: { legalEntityId: A, contactId: contact.id, state: 'WAITING_CS', handoffAt: heard, windowUntil: new Date(chat.open ? '2099-01-01T00:00:00Z' : '2020-01-01T00:00:00Z') }, select: { id: true } }),
    );
    await scoped((tx) => tx.waSalesState.create({ data: { conversationId: conversation.id, legalEntityId: A, step: 'DONE', consentDataAt: heard, prospectId: r.prospectId } }));
    conversationId = conversation.id;
  }
  return { prospectId: r.prospectId!, conversationId, phone };
};
const slot = async (startsAt: Date, accountId = SALES) => {
  const created = await db.superuser.salesSlot.create({ data: { legalEntityId: A, accountId, createdBy: accountId, startsAt, endsAt: new Date(startsAt.getTime() + 30 * 60_000) } });
  return created.id;
};
/** Reminder fixtures: UTILITY templates approved and a UTILITY cap row (a reminder is a UTILITY message). */
const templates = async () => {
  for (const name of ['sales_jadwal_konfirmasi', 'sales_jadwal_pengingat']) await db.superuser.waTemplate.create({ data: { line: 'SALES', name, language: 'id', category: 'UTILITY', bodyParams: 2, status: 'APPROVED' } });
  await db.superuser.waCap.createMany({ data: [{ line: 'SALES', category: 'UTILITY', monthlyMessages: 100, updatedBy: ADMIN }, { line: 'SALES', category: 'SERVICE', monthlyMessages: 100, updatedBy: ADMIN }] });
};
/** Books the talk as the person and pins the booking time (the reminders count 30 minutes from it). */
const booked = async (prospectId: string, slotId: string, at = new Date(WED.getTime() - 2 * HOUR)) => {
  const r = await bookSlot(actor(WED), prospectId, slotId, 'LINK');
  if (!r.ok) throw new Error(`booking failed ${r.error}`);
  await db.superuser.salesBooking.update({ where: { id: r.bookingId }, data: { createdAt: at } });
  return r.bookingId;
};

describeDb('SA-6: booking a talk with Sales on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_optouts, wa_caps, wa_cost_counters, wa_templates, sales_slots, prospects, crm_legal_entities, hd_events CASCADE');
  });

  it('isolates slots and bookings per legal entity (FORCE RLS): nothing outside withLegalEntities, nothing across entities', async () => {
    const l = await lead('6281200000601', null);
    const s = await slot(TALK);
    await booked(l.prospectId, s);
    expect(await db.app.salesSlot.findMany()).toEqual([]);
    expect(await db.app.salesBooking.findMany()).toEqual([]);
    expect(await withLegalEntities(db.app, [B], (tx) => tx.salesSlot.findMany())).toEqual([]);
    expect(await withLegalEntities(db.app, [B], (tx) => tx.salesBooking.findMany())).toEqual([]);
    expect(await scoped((tx) => tx.salesSlot.count())).toBe(1);
    expect(await scoped((tx) => tx.salesBooking.count())).toBe(1);
    // A write into another entity's rows is refused by the policy.
    await expect(withLegalEntities(db.app, [B], (tx) => tx.salesSlot.create({ data: { legalEntityId: A, accountId: SALES, createdBy: SALES, startsAt: TALK, endsAt: TALK } }))).rejects.toThrow();
  });

  it('two calon mitra tapping one slot at once: exactly one wins, the other is told it is taken', async () => {
    const [x, y] = [await lead('6281200000611', null), await lead('6281200000612', null)];
    const s = await slot(TALK);
    const results = await Promise.all([bookSlot(actor(), x.prospectId, s, 'LINK'), bookSlot(actor(), y.prospectId, s, 'WHATSAPP')]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === 'TAKEN')).toHaveLength(1);
    expect(await db.superuser.salesBooking.count({ where: { state: 'CONFIRMED' } })).toBe(1);
    expect((await db.superuser.salesSlot.findUniqueOrThrow({ where: { id: s } })).state).toBe('BOOKED');
    // The winner's talk is in the slot owner's follow-up queue at the slot time.
    const f = await db.superuser.prospectFollowUp.findMany({ where: { note: { startsWith: 'Jadwal ngobrol' } } });
    expect(f).toHaveLength(1);
    expect([f[0]!.assignedTo, f[0]!.dueAt]).toEqual([SALES, TALK]);
  });

  it('one live booking per calon mitra: two slots tapped at once book one; a raw second CONFIRMED row is refused by the index', async () => {
    const l = await lead('6281200000621', null);
    const [s1, s2] = [await slot(TALK), await slot(new Date(TALK.getTime() + 30 * 60_000))];
    const results = await Promise.all([bookSlot(actor(), l.prospectId, s1, 'LINK'), bookSlot(actor(), l.prospectId, s2, 'LINK')]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === 'HAS_BOOKING')).toHaveLength(1);
    expect(await db.superuser.salesBooking.count({ where: { state: 'CONFIRMED' } })).toBe(1);
    // The loser's slot stays open (its transaction rolled back whole).
    expect(await db.superuser.salesSlot.count({ where: { state: 'OPEN' } })).toBe(1);
    const lost = await db.superuser.salesSlot.findFirstOrThrow({ where: { state: 'OPEN' } });
    await expect(db.superuser.salesBooking.create({ data: { legalEntityId: A, slotId: lost.id, prospectId: l.prospectId, channel: 'LINK' } })).rejects.toThrow();
  });

  it('refuses another Sales person slot, a too-near and a too-far slot: nothing changes', async () => {
    const l = await lead('6281200000701', null);
    const PIC = randomUUID();
    await db.superuser.prospect.update({ where: { id: l.prospectId }, data: { picAccountId: PIC } });
    const other = await slot(TALK, SALES); // not the PIC's
    const near = await slot(new Date(WED.getTime() + 30 * 60_000), PIC);
    const far = await slot(new Date(WED.getTime() + 61 * 24 * HOUR), PIC);
    for (const id of [other, near, far]) expect(await bookSlot(actor(), l.prospectId, id, 'LINK')).toEqual({ ok: false, error: 'TAKEN' });
    expect(await db.superuser.salesSlot.count({ where: { state: 'OPEN' } })).toBe(3);
    expect(await db.superuser.salesBooking.count()).toBe(0);
    const own = await slot(new Date(TALK.getTime() + 30 * 60_000), PIC);
    expect((await bookSlot(actor(), l.prospectId, own, 'LINK')).ok).toBe(true);
  });

  it('cancelling frees the slot, closes the follow-up, keeps the cancelled row, and the slot can be booked again', async () => {
    const [x, y] = [await lead('6281200000631', null), await lead('6281200000632', null)];
    const s = await slot(TALK);
    await booked(x.prospectId, s);
    const r = await cancelBooking(actor(), { prospectId: x.prospectId }, 'PROSPECT');
    expect(r).toEqual({ ok: true, startsAt: TALK });
    expect((await db.superuser.salesSlot.findUniqueOrThrow({ where: { id: s } })).state).toBe('OPEN');
    expect((await db.superuser.salesBooking.findFirstOrThrow({ where: { prospectId: x.prospectId } })).cancelledBy).toBe('PROSPECT');
    expect((await db.superuser.prospectFollowUp.findFirstOrThrow({ where: { prospectId: x.prospectId } })).doneAt).not.toBeNull();
    expect(await cancelBooking(actor(), { prospectId: x.prospectId }, 'PROSPECT')).toEqual({ ok: false });
    expect((await bookSlot(actor(), y.prospectId, s, 'WHATSAPP')).ok).toBe(true);
    expect(await db.superuser.salesBooking.count({ where: { slotId: s } })).toBe(2);
    // The same person can book again after cancelling.
    expect((await cancelBooking(actor(), { prospectId: y.prospectId }, 'SALES')).ok).toBe(true);
    expect((await bookSlot(actor(), x.prospectId, s, 'LINK')).ok).toBe(true);
  });

  it('a slot is unique per person and start; the same start for another person is fine', async () => {
    const first = await createSlots(db.app, A, { accountId: SALES, date: '2026-12-03', from: '09:00', to: '10:00', now: WED });
    expect(first).toEqual({ ok: true, created: 2 });
    expect(await createSlots(db.app, A, { accountId: SALES, date: '2026-12-03', from: '09:30', to: '10:30', now: WED })).toEqual({ ok: true, created: 1 });
    expect(await createSlots(db.app, A, { accountId: randomUUID(), date: '2026-12-03', from: '09:00', to: '10:00', now: WED })).toEqual({ ok: true, created: 2 });
    expect(await db.superuser.salesSlot.count()).toBe(5);
  });

  it('a booking goes with its prospect (the CRM purge deletes the prospect) and with its slot', async () => {
    const [x, y] = [await lead('6281200000641', null), await lead('6281200000642', null)];
    const [s1, s2] = [await slot(TALK), await slot(new Date(TALK.getTime() + 30 * 60_000))];
    await booked(x.prospectId, s1);
    await booked(y.prospectId, s2);
    await db.superuser.prospect.delete({ where: { id: x.prospectId } });
    expect(await db.superuser.salesBooking.count()).toBe(1);
    expect(await db.superuser.salesSlot.count()).toBe(2); // the slot stays
    await db.superuser.salesSlot.delete({ where: { id: s2 } });
    expect(await db.superuser.salesBooking.count()).toBe(0);
  });

  it('reminders: the day before and the hour before, once each, as the UTILITY template outside the window', async () => {
    await templates();
    const l = await lead('6281200000651');
    const b = await booked(l.prospectId, await slot(TALK));
    const f = deps(wib('2026-12-02 17:59'));
    expect(await runReminders(f, BOOKING_ENV)).toEqual({ sent: 0, skipped: 0 }); // not yet 18:00
    const day = deps(wib('2026-12-02 18:00'));
    expect(await runReminders(day, BOOKING_ENV)).toEqual({ sent: 1, skipped: 0 });
    expect(await runReminders(day, BOOKING_ENV)).toEqual({ sent: 0, skipped: 0 }); // once
    const first = await out();
    expect(first).toHaveLength(1);
    expect([first[0]!.kind, first[0]!.body, first[0]!.params, first[0]!.category, first[0]!.sequence]).toEqual(['TEMPLATE', '[template:sales_jadwal_pengingat]', ['Kamis 3 Des', '09.00'], 'UTILITY', null]);
    expect(day.fetchImpl).toHaveBeenCalledTimes(1);
    const hour = deps(wib('2026-12-03 08:00'));
    expect(await runReminders(hour, BOOKING_ENV)).toEqual({ sent: 1, skipped: 0 });
    expect(await runReminders(hour, BOOKING_ENV)).toEqual({ sent: 0, skipped: 0 });
    expect(await out()).toHaveLength(2);
    const row = await db.superuser.salesBooking.findUniqueOrThrow({ where: { id: b } });
    expect([row.remindDayAt, row.remindHourAt]).toEqual([wib('2026-12-02 18:00'), wib('2026-12-03 08:00')]);
  });

  it('reminders: the day-before of a Monday 08:00 talk goes Saturday 18:00', async () => {
    await templates();
    const l = await lead('6281200000711');
    await booked(l.prospectId, await slot(wib('2026-12-07 08:00')));
    expect(await runReminders(deps(wib('2026-12-05 17:59')), BOOKING_ENV)).toEqual({ sent: 0, skipped: 0 });
    expect(await runReminders(deps(wib('2026-12-05 18:00')), BOOKING_ENV)).toEqual({ sent: 1, skipped: 0 });
  });

  it('reminders: a STOP, a cancelled booking, a form lead with no chat, booking off: nothing is sent, nothing loops', async () => {
    await templates();
    const stopped = await lead('6281200000661');
    const formLead = await lead('6281200000662', null);
    const gone = await lead('6281200000663');
    const [s1, s2, s3] = [await slot(TALK), await slot(new Date(TALK.getTime() + 30 * 60_000)), await slot(new Date(TALK.getTime() + 60 * 60_000))];
    await booked(stopped.prospectId, s1);
    await booked(formLead.prospectId, s2);
    await booked(gone.prospectId, s3);
    await scoped((tx) => tx.waOptout.create({ data: { legalEntityId: A, phone: stopped.phone, purpose: 'UTILITY', granted: false, source: 'KEYWORD', sourceRef: `t${++n}`, pushedAt: WED } }));
    await cancelBooking(actor(), { prospectId: gone.prospectId }, 'SALES');
    const at = deps(wib('2026-12-02 18:00'));
    expect(await runReminders(at, {})).toEqual({ sent: 0, skipped: 0 }); // booking off
    expect(await runReminders(at, BOOKING_ENV)).toEqual({ sent: 0, skipped: 2 }); // STOP and no chat: marked done, not sent
    expect(await out()).toHaveLength(0);
    expect(await runReminders(at, BOOKING_ENV)).toEqual({ sent: 0, skipped: 0 });
  });

  it('reminders keep to the sending hours: nothing is sent before 08:00, and both are dropped once the talk is near', async () => {
    await templates();
    const l = await lead('6281200000671');
    await booked(l.prospectId, await slot(wib('2026-12-03 08:00')), wib('2026-12-02 10:00'));
    expect(await runReminders(deps(wib('2026-12-03 07:30')), BOOKING_ENV)).toEqual({ sent: 0, skipped: 0 }); // quiet hours: wait
    expect(await runReminders(deps(wib('2026-12-03 07:50')), BOOKING_ENV)).toEqual({ sent: 0, skipped: 2 }); // 10 minutes before: too late for both, dropped
    expect(await out()).toHaveLength(0);
  });

  it('the confirmation of a link booking goes to a chat person (text in the window, template outside it), once, never to a form lead', async () => {
    await templates();
    const open = await lead('6281200000681', { open: true });
    const closed = await lead('6281200000682', { open: false });
    const formLead = await lead('6281200000683', null);
    const slots = [await slot(TALK), await slot(new Date(TALK.getTime() + 30 * 60_000)), await slot(new Date(TALK.getTime() + 60 * 60_000))];
    const ids = [await booked(open.prospectId, slots[0]!), await booked(closed.prospectId, slots[1]!), await booked(formLead.prospectId, slots[2]!)];
    expect(await confirmBooking(deps(WED), ids[0]!)).toBe('SENT');
    expect(await confirmBooking(deps(WED), ids[0]!)).toBe('SKIPPED');
    expect(await confirmBooking(deps(WED), ids[1]!)).toBe('SENT');
    expect(await confirmBooking(deps(WED), ids[2]!)).toBe('SKIPPED');
    const sent = await out();
    expect(sent.map((m) => m.kind)).toEqual(['TEXT', 'TEMPLATE']);
    expect(sent[0]!.body).toContain('Kamis 3 Des pukul 09.00 WIB');
    expect(sent[1]!.params).toEqual(['Kamis 3 Des', '09.30']);
    expect((await db.superuser.salesBooking.findUniqueOrThrow({ where: { id: ids[0]! } })).confirmedMsgId).toBe(sent[0]!.id);
  });

  it('in the chat: JADWAL offers the PIC slots, a tap books, a second person tapping it is told it is taken, BATAL frees it', async () => {
    const [x, y] = [await lead('6281200000691', { open: true }), await lead('6281200000692', { open: true })];
    const s = await slot(TALK);
    const later = await slot(new Date(TALK.getTime() + 30 * 60_000));
    const conv = (l: { conversationId: string | null; phone: string }) => ({ id: l.conversationId!, contact: { phone: l.phone } });
    const text = (o: Awaited<ReturnType<typeof bookingTurn>>) => (o?.[0]?.kind === 'TEXT' ? o[0].text : null);
    // Both leads wait in the shared queue, so any Sales person's slots are offered.
    const offer = await bookingTurn(deps(WED), conv(x), { type: 'LIST' }, WED, BOOKING_ENV);
    const list = offer?.[0];
    expect(list?.kind === 'INTERACTIVE' && list.interactive.type === 'list' && list.interactive.rows.map((r) => r.id)).toEqual([expect.stringContaining('opt:slot:'), expect.stringContaining('opt:slot:'), 'opt:more']);
    expect(text(await bookingTurn(deps(WED), conv(x), { type: 'PICK', slotId: s }, WED, BOOKING_ENV))).toContain('Kamis 3 Des pukul 09.00 WIB');
    expect(text(await bookingTurn(deps(WED), conv(y), { type: 'PICK', slotId: s }, WED, BOOKING_ENV))).toContain('baru saja diambil');
    expect(text(await bookingTurn(deps(WED), conv(x), { type: 'LIST' }, WED, BOOKING_ENV))).toContain('sudah punya jadwal');
    expect(text(await bookingTurn(deps(WED), conv(x), { type: 'CANCEL' }, WED, BOOKING_ENV))).toContain('dibatalkan');
    expect(text(await bookingTurn(deps(WED), conv(x), { type: 'CANCEL' }, WED, BOOKING_ENV))).toContain('belum punya jadwal');
    expect(text(await bookingTurn(deps(WED), conv(y), { type: 'PICK', slotId: s }, WED, BOOKING_ENV))).toContain('sudah dikonfirmasi');
    // Penjadwal stopped by a person: nothing is offered or taken and the person is told so; an existing talk is still told and cancelled.
    await db.superuser.killSwitch.create({ data: { scope: 'agent:penjadwal', engaged: true, reason: 'uji', changedBy: '00000000-0000-4000-8000-000000000001' } });
    for (const intent of [{ type: 'LIST' }, { type: 'MORE' }, { type: 'PICK', slotId: s }] as const) expect(text(await bookingTurn(deps(WED), conv(x), intent, WED, BOOKING_ENV))).toContain('Belum ada jadwal kosong');
    // The signed link is no way round the switch: its page lists no slot and a tap on a free one books nothing.
    const link = signLink(BOOKING_ENV.SALES_BOOKING_SECRET, x.prospectId, WED.getTime());
    const page = (form?: string) =>
      bookingPage(
        new Request(`https://ai.example/jadwal/${link}`, { method: form ? 'POST' : 'GET', headers: { 'x-forwarded-for': '10.7.0.1', ...(form ? { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://ai.example' } : {}) }, body: form }),
        link,
        { db: db.app, env: { ...BOOKING_ENV, WA3_LEGAL_ENTITY_ID: A }, now: () => WED },
      );
    const shown = await (await page()).text();
    expect(shown).toContain('Belum ada jadwal kosong');
    expect(shown).not.toContain('name="slot"');
    expect(await (await page(`aksi=pesan&slot=${later}`)).text()).toContain('Jadwal belum bisa dipesan saat ini.');
    expect(await db.superuser.salesBooking.count({ where: { prospectId: x.prospectId, state: 'CONFIRMED' } })).toBe(0);
    expect((await db.superuser.salesSlot.findUnique({ where: { id: later } }))?.state).toBe('OPEN');
    expect(text(await bookingTurn(deps(WED), conv(y), { type: 'LIST' }, WED, BOOKING_ENV))).toContain('sudah punya jadwal');
    expect(text(await bookingTurn(deps(WED), conv(y), { type: 'CANCEL' }, WED, BOOKING_ENV))).toContain('dibatalkan');
    await db.superuser.killSwitch.delete({ where: { scope: 'agent:penjadwal' } });
    // Off, or a chat that has not said Lanjut: the normal flow answers.
    expect(await bookingTurn(deps(WED), conv(x), { type: 'LIST' }, WED, {})).toBeNull();
    await db.superuser.waSalesState.updateMany({ data: { consentDataAt: null } });
    expect(await bookingTurn(deps(WED), conv(x), { type: 'LIST' }, WED, BOOKING_ENV)).toBeNull();
  });
});
