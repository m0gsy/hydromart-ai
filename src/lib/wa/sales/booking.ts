import { createHmac, timingSafeEqual } from 'node:crypto';

import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { isAgentStopped } from '@/lib/agents/stopped';
import { completeFollowUp, addFollowUp, history } from '@/lib/crm/service';
import { isQueue } from '@/lib/leads/queue';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, dayLabel, isUuid, wibClock, wibDate } from '@/lib/read/format';
import { ledgerOf } from '../optout-sync';
import { deliver, queueOutbound, type WaDeps } from '../send';
import { windowOpen } from '../window';
import { fillWhen, SALES_COPY as C } from './copy';
import type { Out } from './flow';
import { CLOSED_STAGES, decide, OPEN_FROM_MINUTE, OPEN_UNTIL_MINUTE } from './gate';
import { prospectOfChat } from './inbox';

/**
 * SA-6 (AI-23): booking a 30-minute talk with Sales. Slots are Sales' own rows (sales_slots, no external calendar);
 * a calon mitra books from number 3 (JADWAL, buttons) or from a signed link (/jadwal/<token>). Booking is ONE
 * statement that takes the slot (`UPDATE .. WHERE state = 'OPEN'`), so two taps on one slot book it once. Fixed
 * words, no LLM. The confirmation is the reply to what the person asked for; the reminders are automated messages
 * and pass the one gate of gate.ts (STOP, withdrawn consent, closed stage, paused automation, sending hours).
 * Off unless SALES_BOOKING_ENABLED is true AND SALES_BOOKING_SECRET (32+ characters) is set.
 */
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WIB_MS = 7 * HOUR;
export const SLOT_MS = 30 * MIN;
export const LINK_TTL_MS = 7 * DAY;
/** A slot starts at least this far ahead, and at most this many days ahead. */
export const MIN_AHEAD_MS = HOUR;
export const MAX_AHEAD_DAYS = 60;
/** Slots a Sales person may add in one go (8 hours). */
export const MAX_NEW_SLOTS = 16;
export const BOOKING_NOTE = 'Jadwal ngobrol dengan Sales';
const SECRET = /^[!-~]{32,200}$/;

type Env = Record<string, string | undefined>;
type Tx = Prisma.TransactionClient;

export const bookingSecret = (env: Env = process.env): string | null => {
  const s = env.SALES_BOOKING_SECRET ?? '';
  return SECRET.test(s) ? s : null;
};
export const bookingOn = (env: Env = process.env): boolean => ['true', '1'].includes((env.SALES_BOOKING_ENABLED ?? '').trim().toLowerCase()) && bookingSecret(env) !== null;

/** The legal entity bookings live in: number 3's, else the lead form's (the franchisor, where the calon mitra CRM is). */
export function bookingEntity(env: Env = process.env): string | null {
  const id = (env.WA3_LEGAL_ENTITY_ID || env.LEAD_FORM_LEGAL_ENTITY_ID || '').toLowerCase();
  return isUuid(id) ? id : null;
}

// ---- the signed link ---------------------------------------------------------------------------

const sign = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest('hex');

/** `<prospectId>.<expiryMs>.<hmac>`: bound to one prospect, valid 7 days. */
export const signLink = (secret: string, prospectId: string, now: number = Date.now()): string => {
  const body = `${prospectId.toLowerCase()}.${now + LINK_TTL_MS}`;
  return `${body}.${sign(secret, body)}`;
};

/** The prospect a link is for, or null (malformed, tampered, expired: the same answer for all). */
export function checkLink(secret: string, token: unknown, now: number = Date.now()): string | null {
  if (typeof token !== 'string' || token.length > 200) return null;
  const [id, exp, mac, extra] = token.split('.');
  if (!id || !exp || !mac || extra !== undefined || !isUuid(id) || !Number.isSafeInteger(Number(exp)) || mac.length !== 64) return null;
  const want = Buffer.from(sign(secret, `${id}.${exp}`));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return Number(exp) > now ? id : null;
}

/** The page of a prospect's link on this origin, or null when AI_WEB_URL or the secret is missing. */
export function bookingLink(prospectId: string, env: Env = process.env, now: number = Date.now()): string | null {
  const secret = bookingSecret(env);
  try {
    const origin = new URL(env.AI_WEB_URL ?? '').origin;
    return secret ? `${origin}/jadwal/${signLink(secret, prospectId, now)}` : null;
  } catch {
    return null;
  }
}

// ---- times (WIB, no daylight saving) -------------------------------------------------------------

const wibAt = (iso: string, minute: number): Date => new Date(Date.parse(`${iso}T00:00:00Z`) + minute * MIN - WIB_MS);
const minuteOf = (hhmm: string): number | null => {
  const [h, m, extra] = hhmm.split(':');
  if (!h || !m || extra !== undefined || h.length !== 2 || m.length !== 2) return null;
  const hour = Number(h);
  const min = Number(m);
  return Number.isInteger(hour) && Number.isInteger(min) && hour < 24 && (min === 0 || min === 30) ? hour * 60 + min : null;
};
const isSunday = (iso: string): boolean => new Date(`${iso}T00:00:00Z`).getUTCDay() === 0;
/** "09.30" for an instant (the template says WIB itself). */
export const clockOf = (at: Date): string => wibClock(at).replace(' WIB', '');
/** "Rabu 2 Des". */
export const dateOf = (at: Date): string => dayLabel(wibDate(at));

export type SlotError = 'INVALID' | 'SUNDAY' | 'HOURS' | 'PAST' | 'TOO_FAR' | 'TOO_MANY';
/**
 * 30-minute slots from `from` up to `to` on one WIB day, Monday to Saturday between 08:00 and 20:00 (the sending hours of
 * the reminders). Slots that start less than an hour from now are left out; none left is PAST. At most 60 days ahead.
 */
export function slotTimes(date: string, from: string, to: string, now: Date): { ok: true; slots: { startsAt: Date; endsAt: Date }[] } | { ok: false; error: SlotError } {
  const a = minuteOf(from);
  const b = minuteOf(to);
  if (a === null || b === null || date.length !== 10 || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || wibDate(Date.parse(`${date}T00:00:00Z`) - WIB_MS + 1) !== date || b <= a) return { ok: false, error: 'INVALID' };
  if (isSunday(date)) return { ok: false, error: 'SUNDAY' };
  if (a < OPEN_FROM_MINUTE || b > OPEN_UNTIL_MINUTE) return { ok: false, error: 'HOURS' };
  if ((b - a) / 30 > MAX_NEW_SLOTS) return { ok: false, error: 'TOO_MANY' };
  const latest = now.getTime() + MAX_AHEAD_DAYS * DAY;
  const slots: { startsAt: Date; endsAt: Date }[] = [];
  for (let m = a; m < b; m += 30) {
    const startsAt = wibAt(date, m);
    if (startsAt.getTime() >= now.getTime() + MIN_AHEAD_MS) slots.push({ startsAt, endsAt: new Date(startsAt.getTime() + SLOT_MS) });
  }
  if (slots.length === 0) return { ok: false, error: 'PAST' };
  return slots[0]!.startsAt.getTime() > latest ? { ok: false, error: 'TOO_FAR' } : { ok: true, slots: slots.filter((s) => s.startsAt.getTime() <= latest) };
}

/**
 * When a reminder is due, or null when it is skipped: the day-before at 18:00 WIB of the previous sending day (a Sunday is
 * skipped back to Saturday), the hour-before one hour ahead. Never less than 30 minutes after the booking was made.
 */
export function reminderDue(kind: 'DAY' | 'HOUR', startsAt: Date, bookedAt: Date): Date | null {
  let due: Date;
  if (kind === 'HOUR') due = new Date(startsAt.getTime() - HOUR);
  else {
    let day = addDays(wibDate(startsAt), -1);
    if (isSunday(day)) day = addDays(day, -1);
    due = wibAt(day, 18 * 60);
  }
  return due.getTime() >= bookedAt.getTime() + 30 * MIN ? due : null;
}

// ---- keywords ------------------------------------------------------------------------------------

export type BookingIntent = { type: 'LIST' } | { type: 'MORE' } | { type: 'PICK'; slotId: string } | { type: 'CANCEL' };
/** What a message means for booking: JADWAL / BATAL typed as a whole message, or one of our own button ids. */
export function bookingIntent(text: string | null, replyId: string | null): BookingIntent | null {
  if (replyId !== null) {
    if (replyId === 'opt:sched') return { type: 'LIST' };
    if (replyId === 'opt:more') return { type: 'MORE' };
    const id = replyId.startsWith('opt:slot:') ? replyId.slice('opt:slot:'.length) : '';
    return isUuid(id) ? { type: 'PICK', slotId: id.toLowerCase() } : null;
  }
  const word = (text ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
  return word === 'JADWAL' ? { type: 'LIST' } : word === 'BATAL' ? { type: 'CANCEL' } : null;
}

// ---- slots (Sales) -------------------------------------------------------------------------------

export async function createSlots(db: PrismaClient, entity: string, a: { accountId: string; date: string; from: string; to: string; now: Date }): Promise<{ ok: true; created: number } | { ok: false; error: SlotError }> {
  const times = slotTimes(a.date, a.from, a.to, a.now);
  if (!times.ok) return times;
  const { count } = await withLegalEntities(db, [entity], (tx) =>
    tx.salesSlot.createMany({ data: times.slots.map((s) => ({ legalEntityId: entity, accountId: a.accountId, createdBy: a.accountId, ...s })), skipDuplicates: true }),
  );
  return { ok: true, created: count };
}

/** An OPEN slot of this person goes away; a booked one is cancelled through its booking. True when one was cancelled. */
export async function cancelSlot(db: PrismaClient, entity: string, slotId: string, accountId: string): Promise<boolean> {
  if (!isUuid(slotId)) return false;
  const n = await withLegalEntities(db, [entity], (tx) => tx.$executeRaw`UPDATE "sales_slots" SET "state" = 'CANCELLED' WHERE "id" = ${slotId}::uuid AND "account_id" = ${accountId}::uuid AND "state" = 'OPEN'`);
  return n === 1;
}

export type SlotRow = { id: string; startsAt: Date; endsAt: Date; accountId: string };
/** The nearest OPEN slots from an hour ahead; `pic` limits them to that person's, unless it is the shared queue or null. */
export async function openSlots(tx: Tx, pic: string | null, now: Date, take: number): Promise<SlotRow[]> {
  const own = pic && !isQueue(pic) ? { accountId: pic } : {};
  return tx.salesSlot.findMany({
    where: { state: 'OPEN', startsAt: { gte: new Date(now.getTime() + MIN_AHEAD_MS), lte: new Date(now.getTime() + MAX_AHEAD_DAYS * DAY) }, ...own },
    orderBy: { startsAt: 'asc' },
    take,
    select: { id: true, startsAt: true, endsAt: true, accountId: true },
  });
}

/** The prospect's live booking, if any. */
export async function liveBooking(tx: Tx, prospectId: string) {
  return tx.salesBooking.findFirst({ where: { prospectId, state: 'CONFIRMED' }, select: { id: true, state: true, createdAt: true, slot: { select: { id: true, startsAt: true, accountId: true } } } });
}

// ---- booking and cancelling ------------------------------------------------------------------------

export type BookResult = { ok: true; bookingId: string; startsAt: Date } | { ok: false; error: 'TAKEN' | 'HAS_BOOKING' | 'NOT_FOUND' | 'CLOSED' };
type Actor = { db: PrismaClient; entity: string; actor: string; now: Date };

/**
 * Takes the slot in one statement and writes the booking; the follow-up row for the slot's Sales person (so the talk
 * lands in their weekly queue) follows once it is committed. A second tap on the same slot gets TAKEN; a prospect who
 * already has a live booking gets HAS_BOOKING (cancel it first) from the check or from the partial unique index.
 */
export async function bookSlot(a: Actor, prospectId: string, slotId: string, channel: 'WHATSAPP' | 'LINK'): Promise<BookResult> {
  if (!isUuid(prospectId) || !isUuid(slotId)) return { ok: false, error: 'NOT_FOUND' };
  let won: { bookingId: string; startsAt: Date; accountId: string };
  try {
    const r = await withLegalEntities(a.db, [a.entity], async (tx): Promise<BookResult | { bookingId: string; startsAt: Date; accountId: string }> => {
      const p = await tx.prospect.findUnique({ where: { id: prospectId }, select: { id: true, legalEntityId: true, stage: true, picAccountId: true } });
      if (!p) return { ok: false, error: 'NOT_FOUND' };
      if (CLOSED_STAGES.includes(p.stage)) return { ok: false, error: 'CLOSED' };
      if (await liveBooking(tx, p.id)) return { ok: false, error: 'HAS_BOOKING' };
      // A prospect with a real PIC books that person's slots only (the shared queue: any Sales person's), inside the same window the offer uses.
      const own = isQueue(p.picAccountId) ? null : p.picAccountId;
      const rows = await tx.$queryRaw<{ account_id: string; starts_at: Date }[]>`
        UPDATE "sales_slots" SET "state" = 'BOOKED' WHERE "id" = ${slotId}::uuid AND "state" = 'OPEN' AND "starts_at" >= ${new Date(a.now.getTime() + MIN_AHEAD_MS)} AND "starts_at" <= ${new Date(a.now.getTime() + MAX_AHEAD_DAYS * DAY)} AND (${own}::uuid IS NULL OR "account_id" = ${own}::uuid) RETURNING "account_id", "starts_at"`;
      const slot = rows[0];
      if (!slot) return { ok: false, error: 'TAKEN' };
      const booking = await tx.salesBooking.create({ data: { legalEntityId: a.entity, slotId, prospectId: p.id, channel }, select: { id: true } });
      await history(tx, p, 'DETAILS', null, { note: `${BOOKING_NOTE}: ${dateOf(slot.starts_at)} pukul ${clockOf(slot.starts_at)} WIB (${channel === 'LINK' ? 'tautan' : 'WhatsApp'})` }, a.now);
      return { bookingId: booking.id, startsAt: slot.starts_at, accountId: slot.account_id };
    });
    if ('ok' in r) return r;
    won = r;
  } catch (error) {
    // The partial unique index of the prospect (two taps of two different slots at once): the loser was rolled back whole.
    if ((error as { code?: string })?.code === 'P2002') return { ok: false, error: 'HAS_BOOKING' };
    throw error;
  }
  const ctx = { db: a.db, legalEntityIds: [a.entity], actor: a.actor, now: a.now };
  const f = await addFollowUp(ctx, prospectId, { dueAt: won.startsAt, assignedTo: won.accountId, note: `${BOOKING_NOTE}, ${dateOf(won.startsAt)} pukul ${clockOf(won.startsAt)} WIB` }).catch(() => null);
  if (!f?.ok) console.error('wa booking: follow-up row not written');
  return { ok: true, bookingId: won.bookingId, startsAt: won.startsAt };
}

/** Cancels a live booking (the person's BATAL, a Sales cancel) and frees the slot when it is still ahead; its follow-up row is closed. */
export async function cancelBooking(a: Actor, key: { prospectId: string } | { bookingId: string }, by: 'PROSPECT' | 'SALES'): Promise<{ ok: true; startsAt: Date } | { ok: false }> {
  const id = 'prospectId' in key ? key.prospectId : key.bookingId;
  if (!isUuid(id)) return { ok: false };
  const done = await withLegalEntities(a.db, [a.entity], async (tx) => {
    const b = await tx.salesBooking.findFirst({
      where: { state: 'CONFIRMED', ...('prospectId' in key ? { prospectId: key.prospectId } : { id: key.bookingId }) },
      select: { id: true, prospectId: true, legalEntityId: true, slotId: true, slot: { select: { startsAt: true, accountId: true } } },
    });
    if (!b) return null;
    const { count } = await tx.salesBooking.updateMany({ where: { id: b.id, state: 'CONFIRMED' }, data: { state: 'CANCELLED', cancelledBy: by } });
    if (count !== 1) return null;
    // A slot that is already past stays as it was; one ahead is offered again.
    await tx.$executeRaw`UPDATE "sales_slots" SET "state" = 'OPEN' WHERE "id" = ${b.slotId}::uuid AND "state" = 'BOOKED' AND "starts_at" > ${a.now}`;
    await history(tx, { id: b.prospectId, legalEntityId: b.legalEntityId }, 'DETAILS', null, { note: `${BOOKING_NOTE} dibatalkan oleh ${by === 'SALES' ? 'Sales' : 'calon mitra'}: ${dateOf(b.slot.startsAt)} pukul ${clockOf(b.slot.startsAt)} WIB` }, a.now);
    const open = await tx.prospectFollowUp.findFirst({ where: { prospectId: b.prospectId, doneAt: null, dueAt: b.slot.startsAt, note: { startsWith: BOOKING_NOTE } }, select: { id: true } });
    return { startsAt: b.slot.startsAt, followUpId: open?.id ?? null };
  });
  if (!done) return { ok: false };
  if (done.followUpId) await completeFollowUp({ db: a.db, legalEntityIds: [a.entity], actor: a.actor, now: a.now }, done.followUpId).catch(() => undefined);
  return { ok: true, startsAt: done.startsAt };
}

// ---- the chat of a prospect, the gate, the messages ------------------------------------------------------


/** The chat a prospect wrote from (by phone, inside the entity), with what the gate needs; null when the person never wrote on number 3 and said Lanjut. */
async function chatOf(tx: Tx, prospectId: string) {
  const phones = (await tx.prospectPhone.findMany({ where: { prospectId }, select: { e164: true } })).map((p) => p.e164.replace('+', ''));
  if (phones.length === 0) return null;
  const chat = await tx.waConversation.findFirst({
    where: { contact: { phone: { in: phones } }, salesState: { is: { consentDataAt: { not: null } } } },
    orderBy: { lastMessageAt: 'desc' },
    select: { id: true, windowUntil: true, contact: { select: { phone: true } }, salesState: { select: { automationPaused: true, consentDataAt: true } } },
  });
  return chat;
}

/** The one gate (gate.ts `decide`) for a booking message: not counted as a sequence (no sequence, no frequency, no cap row of its own). */
async function gate(tx: Tx, chat: NonNullable<Awaited<ReturnType<typeof chatOf>>>, prospectId: string, now: Date) {
  const [prospect, withdrawn, ledger] = await Promise.all([
    tx.prospect.findUnique({ where: { id: prospectId }, select: { stage: true } }),
    tx.prospectPhone.findFirst({ where: { e164: `+${chat.contact.phone}`, withdrawnAt: { not: null } }, select: { id: true } }),
    ledgerOf(tx, chat.contact.phone),
  ]);
  return decide({
    now,
    marketing: false,
    run: { state: 'ACTIVE', pausedUntil: null },
    automationPaused: chat.salesState?.automationPaused ?? false,
    stage: prospect?.stage ?? null,
    phoneWithdrawn: withdrawn !== null,
    ledger,
    dataConsent: chat.salesState?.consentDataAt != null,
    sentAt: [],
    unansweredTemplates: 0,
    cap: { monthlyMessages: Number.MAX_SAFE_INTEGER, paused: false },
    usedThisMonth: 0,
  });
}

/** Text in the open window, else the UTILITY template: what a booking message says. */
const message = (kind: 'KONFIRMASI' | 'PENGINGAT', inWindow: boolean, startsAt: Date) => {
  const when = [dateOf(startsAt), clockOf(startsAt)] as const;
  if (inWindow) return { kind: 'TEXT' as const, text: fillWhen(kind === 'KONFIRMASI' ? C.bookConfirmed : C.bookReminder, ...when) };
  return { kind: 'TEMPLATE' as const, template: kind === 'KONFIRMASI' ? ('sales_jadwal_konfirmasi' as const) : ('sales_jadwal_pengingat' as const), params: [...when] };
};

/**
 * The confirmation of a booking made from the link (a booking made inside the chat is confirmed by the bot's own reply).
 * Only to a person who wrote on number 3 and said Lanjut, never to a form lead who has no chat. Not held back by the
 * sending hours (it answers what the person just did), held back by everything else the gate checks.
 */
export async function confirmBooking(deps: WaDeps, bookingId: string): Promise<'SENT' | 'SKIPPED'> {
  if (!deps.cfg.ready) return 'SKIPPED';
  const entity = deps.cfg.legalEntityId;
  const now = deps.now?.() ?? new Date();
  let queuedId: string | null = null;
  await withLegalEntities(deps.db, [entity], async (tx) => {
    const b = await tx.salesBooking.findUnique({ where: { id: bookingId }, select: { prospectId: true, state: true, confirmedMsgId: true, slot: { select: { startsAt: true } } } });
    if (!b || b.state !== 'CONFIRMED' || b.confirmedMsgId) return;
    const chat = await chatOf(tx, b.prospectId);
    if (!chat) return;
    const verdict = await gate(tx, chat, b.prospectId, now);
    if (!verdict.go && !('wait' in verdict && verdict.why === 'QUIET_HOURS')) return;
    const queued = await queueOutbound(deps, { conversationId: chat.id, sender: 'SYSTEM', ...message('KONFIRMASI', windowOpen(chat.windowUntil, now), b.slot.startsAt) }, tx);
    if (!queued.ok) return;
    queuedId = queued.messageId;
    await tx.salesBooking.update({ where: { id: bookingId }, data: { confirmedMsgId: queued.messageId } });
  });
  if (!queuedId) return 'SKIPPED';
  await deliver(deps, queuedId).catch((error: unknown) => console.error('wa booking: delivery failed', (error as Error)?.name));
  return 'SENT';
}

/**
 * The tick's reminders: the day before and the hour before, once each. A reminder is claimed with
 * `UPDATE .. WHERE remind_.._at IS NULL RETURNING` in the same transaction that queues it, so two ticks never send twice and
 * a refused queue (cap, template not approved) gives the claim back to try again. A reminder the gate stops for good (STOP,
 * consent withdrawn, closed stage, no chat to send to) or that is too late to be useful is marked as done without a send.
 */
export async function runReminders(deps: WaDeps, env: Env = process.env): Promise<{ sent: number; skipped: number }> {
  const out = { sent: 0, skipped: 0 };
  if (!bookingOn(env) || !deps.cfg.ready || deps.cfg.line !== 'SALES') return out;
  const entity = deps.cfg.legalEntityId;
  const now = deps.now?.() ?? new Date();
  const toDeliver: string[] = [];
  await withLegalEntities(deps.db, [entity], async (tx) => {
    const rows = await tx.salesBooking.findMany({
      where: { state: 'CONFIRMED', slot: { is: { startsAt: { gt: now, lt: new Date(now.getTime() + 72 * HOUR) } } }, OR: [{ remindDayAt: null }, { remindHourAt: null }] },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: { id: true, prospectId: true, createdAt: true, remindDayAt: true, remindHourAt: true, slot: { select: { startsAt: true } } },
    });
    for (const b of rows) {
      for (const kind of ['DAY', 'HOUR'] as const) {
        if ((kind === 'DAY' ? b.remindDayAt : b.remindHourAt) !== null) continue;
        const mark = (at: Date | null) => tx.salesBooking.updateMany({ where: { id: b.id, ...(kind === 'DAY' ? { remindDayAt: at === null ? { not: null } : null } : { remindHourAt: at === null ? { not: null } : null }) }, data: kind === 'DAY' ? { remindDayAt: at } : { remindHourAt: at } });
        const due = reminderDue(kind, b.slot.startsAt, b.createdAt);
        // Not yet due: leave it. Skipped by rule (booked too late for it) or too late now (the talk is within 15 minutes): done, nothing sent.
        if (due !== null && due > now) continue;
        const claim = async (at: Date): Promise<boolean> => (await mark(at)).count === 1;
        if (due === null || now.getTime() > b.slot.startsAt.getTime() - 15 * MIN) {
          if (await claim(now)) out.skipped += 1;
          continue;
        }
        const chat = await chatOf(tx, b.prospectId);
        const verdict = chat ? await gate(tx, chat, b.prospectId, now) : null;
        if (!chat || !verdict) {
          if (await claim(now)) out.skipped += 1;
          continue;
        }
        if (!verdict.go) {
          // A wait (sending hours, paused automation) is tried again next tick; a stop is final.
          if ('stop' in verdict && (await claim(now))) out.skipped += 1;
          continue;
        }
        if (!(await claim(now))) continue;
        const queued = await queueOutbound(deps, { conversationId: chat.id, sender: 'SYSTEM', ...message('PENGINGAT', windowOpen(chat.windowUntil, now), b.slot.startsAt) }, tx);
        if (queued.ok) {
          toDeliver.push(queued.messageId);
          out.sent += 1;
        } else if (queued.refusal === 'STOPPED' || queued.refusal === 'PEER_STOP_UNKNOWN' || queued.refusal === 'INVALID') out.skipped += 1;
        else await mark(null);
      }
    }
  });
  for (const id of toDeliver) await deliver(deps, id).catch((error: unknown) => console.error('wa booking: delivery failed', (error as Error)?.name));
  return out;
}

/** Slots that ended over 12 months ago go (a booking goes with its slot and its prospect). Returns how many. */
export async function purgeSlots(db: PrismaClient, entity: string): Promise<number> {
  return withLegalEntities(db, [entity], (tx) => tx.$executeRaw`DELETE FROM "sales_slots" WHERE "ends_at" < now() - interval '12 months'`);
}

// ---- inside the chat -----------------------------------------------------------------------------------

const text = (t: string): Out => ({ kind: 'TEXT', text: t });
const ownOrigin = (env: Env): string | null => {
  try {
    return new URL(env.AI_WEB_URL ?? '').origin;
  } catch {
    return null;
  }
};

/** The "Jadwalkan" button offered once the data is handed over. */
export const scheduleOffer = (): Out => ({ kind: 'INTERACTIVE', interactive: { type: 'buttons', text: C.bookSchedulePrompt, buttons: [{ id: 'opt:sched', title: C.bookScheduleButton }] } });

/**
 * One booking turn of the chat (JADWAL, a slot button, "Lihat lainnya", BATAL). Null = this is not a booking matter for
 * this chat (booking is off, the person has not said Lanjut, or has no prospect yet): the normal flow answers.
 */
export async function bookingTurn(deps: WaDeps, conv: { id: string; contact: { phone: string } }, intent: BookingIntent, now: Date, env: Env = process.env): Promise<Out[] | null> {
  if (!bookingOn(env) || !deps.cfg.ready) return null;
  const entity = deps.cfg.legalEntityId;
  const actor = { db: deps.db, entity, actor: '00000000-0000-4000-8000-000000000023', now };
  const who = await withLegalEntities(deps.db, [entity], async (tx) => {
    const state = await tx.waSalesState.findUnique({ where: { conversationId: conv.id }, select: { consentDataAt: true } });
    if (!state?.consentDataAt) return null;
    const prospectId = await prospectOfChat(tx, conv.id, conv.contact.phone);
    if (!prospectId) return null;
    const p = await tx.prospect.findUnique({ where: { id: prospectId }, select: { picAccountId: true } });
    return p ? { prospectId, pic: p.picAccountId } : null;
  });
  if (!who) return null;
  const live = await withLegalEntities(deps.db, [entity], (tx) => liveBooking(tx, who.prospectId));
  const when = (d: Date) => [dateOf(d), clockOf(d)] as const;
  // Penjadwal stopped by a person (/tim-ai): no slot is offered or taken, and the person is told so; a booking can still be cancelled.
  if (intent.type !== 'CANCEL' && (await isAgentStopped(deps.db, 'penjadwal'))) return [text(live ? fillWhen(C.bookAlready, ...when(live.slot.startsAt)) : C.bookNoSlots)];
  switch (intent.type) {
    case 'CANCEL': {
      if (!live) return [text(C.bookNone)];
      const r = await cancelBooking(actor, { prospectId: who.prospectId }, 'PROSPECT');
      return [text(r.ok ? C.bookCancelled : C.bookNone)];
    }
    case 'MORE': {
      const link = bookingLink(who.prospectId, env, now.getTime());
      return [text(link ? C.bookLink.replace('{tautan}', link) : C.bookNoSlots)];
    }
    case 'PICK': {
      const r = await bookSlot(actor, who.prospectId, intent.slotId, 'WHATSAPP');
      if (r.ok) return [text(fillWhen(C.bookConfirmed, ...when(r.startsAt)))];
      if (r.error === 'TAKEN') return [text(C.bookTaken)];
      if (r.error === 'HAS_BOOKING' && live) return [text(fillWhen(C.bookAlready, ...when(live.slot.startsAt)))];
      return [text(C.bookNoSlots)];
    }
    case 'LIST': {
      if (live) return [text(fillWhen(C.bookAlready, ...when(live.slot.startsAt)))];
      const slots = await withLegalEntities(deps.db, [entity], (tx) => openSlots(tx, who.pic, now, 3));
      if (slots.length === 0) return [text(C.bookNoSlots)];
      const rows = slots.map((s) => ({ id: `opt:slot:${s.id}`, title: `${dateOf(s.startsAt)}, ${clockOf(s.startsAt)}` }));
      if (ownOrigin(env)) rows.push({ id: 'opt:more', title: C.bookMore });
      return [{ kind: 'INTERACTIVE', interactive: { type: 'list', text: C.bookOffer, button: C.bookOfferButton, rows } }];
    }
  }
}
