import type { Prisma } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { workingMinutesBetween } from '@/lib/leads/sla';
import { wibDate } from '@/lib/read/format';
import { monthKey, type Category } from './cap';
import { lineOf } from './config';
import { CLOSE_REASONS, REOPEN_DAYS, REQUEST_ID, checkReply, type DoneCode, type ErrorCode, type Tab } from './cs-rules';
import { raiseHandoff } from './handoff';
import { RECLAIM_MS, dropDraft } from './order-flow';
import { normalizeWaPhone } from './phone';
import { deliver, queueOutbound, type Refusal, type WaDeps } from './send';
import { CATEGORIES } from './sales/inbox-rules';
import { pauseRuns } from './sales/sequences';
import { templateOf, type WaTemplateName } from './templates';

/**
 * AI-11: everything the CS inbox reads and writes. Each function takes the person (`Who`, from csAccess
 * asked again for every write), works inside the one legal entity of number 2 (RLS), and answers a
 * code from cs-rules.ts, never free text. Message text is read only by `openThread` (the thread page); no list,
 * count or settings read selects a body. Every write leaves a wa_audit row with ids and counts only.
 */
export type Who = { id: string; name: string; reply: boolean; manage: boolean };
export type Res<T extends object = object> = ({ ok: true; done: DoneCode } & T) | { ok: false; error: ErrorCode };
type Ready = WaDeps & { cfg: Extract<WaDeps['cfg'], { ready: true }> };
type Tx = Prisma.TransactionClient;

const OPEN_STATES = ['WAITING_CS', 'WITH_CS'] as const;
const PAGE = 25;
const OPEN_AUDIT_EVERY_MS = 15 * 60_000;

const fail = (error: ErrorCode): { ok: false; error: ErrorCode } => ({ ok: false, error });
const ready = (d: WaDeps): d is Ready => d.cfg.ready;
const nowOf = (d: WaDeps) => d.now?.() ?? new Date();
const scope = <T>(d: Ready, work: (tx: Tx) => Promise<T>) => withLegalEntities(d.db, [d.cfg.legalEntityId], work);
const audit = (tx: Tx, d: Ready, who: Who, action: Prisma.WaAuditCreateInput['action'], conversationId: string | null, detail: Prisma.InputJsonObject = {}) =>
  tx.waAudit.create({ data: { legalEntityId: d.cfg.legalEntityId, actor: who.id, action, conversationId, detail } });
/** A database unique violation (the second of two parallel inserts), however Prisma wraps it. */
/** Only Postgres 23505 / Prisma P2002 on the named constraint: any other error is a failure, never "already done". */
export function isUnique(e: unknown, constraint: string): boolean {
  const err = e as { code?: string; message?: string; meta?: unknown };
  const text = `${err?.message ?? ''} ${JSON.stringify(err?.meta ?? {})}`;
  return /23505|P2002/.test(`${err?.code ?? ''} ${text}`) && text.includes(constraint);
}

/** Why an update that matched nothing matched nothing. */
async function why(tx: Tx, id: string): Promise<ErrorCode> {
  const c = await tx.waConversation.findUnique({ where: { id }, select: { state: true, assignedTo: true } });
  if (!c) return 'NOT_FOUND';
  return c.state === 'WITH_CS' ? 'TAKEN' : 'BAD_STATE';
}

// ---- the list -----------------------------------------------------------------------------------

export type Row = {
  id: string;
  phone: string;
  profileName: string | null;
  state: 'BOT' | 'WAITING_CS' | 'WITH_CS' | 'CLOSED';
  handoffAt: Date | null;
  waitMinutes: number | null;
  unread: number;
  assignedName: string | null;
  assignedTo: string | null;
  lastMessageAt: Date;
  closedAt: Date | null;
  /** Only on the "Saya" tab: the shared queue shows no text. */
  preview: string | null;
};
export type Listing = { rows: Row[]; next: string | null; waiting: number; oldest: number | null; answeredToday: number; banner: 'WARN' | 'STOP' | null };

/** ponytail: the keyset is one timestamp, so two chats with the same millisecond may straddle a page edge. */
export async function listConversations(d: WaDeps, who: Pick<Who, 'id'>, tab: Tab, after: Date | null): Promise<Listing | null> {
  if (!ready(d)) return null;
  const now = nowOf(d);
  const today = new Date(`${wibDate(now)}T00:00:00+07:00`);
  return scope(d, async (tx) => {
    // "selesai" lists what reached a person (handoffAt is set by every way into WAITING_CS): a chat that only met the menu
    // stays out of the inbox after the idle close too, as it was while open.
    const where: Prisma.WaConversationWhereInput =
      tab === 'menunggu' ? { state: 'WAITING_CS' } : tab === 'saya' ? { state: { in: [...OPEN_STATES] }, assignedTo: who.id } : tab === 'semua' ? { state: { in: [...OPEN_STATES] } } : { state: 'CLOSED', handoffAt: { not: null }, closedAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } };
    const key = tab === 'menunggu' ? 'handoffAt' : tab === 'selesai' ? 'closedAt' : 'lastMessageAt';
    const asc = tab === 'menunggu';
    const found = await tx.waConversation.findMany({
      where: after ? { AND: [where, { [key]: asc ? { gt: after } : { lt: after } }] } : where,
      orderBy: { [key]: asc ? 'asc' : 'desc' },
      take: PAGE + 1,
      select: {
        id: true, state: true, handoffAt: true, unread: true, assignedName: true, assignedTo: true, lastMessageAt: true, closedAt: true,
        contact: { select: { phone: true, profileName: true } },
        ...(tab === 'saya' ? { messages: { orderBy: { createdAt: 'desc' as const }, take: 1, select: { body: true } } } : {}),
      },
    });
    const page = found.slice(0, PAGE);
    const last = page.at(-1);
    const [waiting, oldest, answeredToday, counters] = await Promise.all([
      tx.waConversation.count({ where: { state: 'WAITING_CS' } }),
      tx.waConversation.findFirst({ where: { state: 'WAITING_CS', handoffAt: { not: null } }, orderBy: { handoffAt: 'asc' }, select: { handoffAt: true } }),
      tx.waConversation.count({ where: { firstResponseAt: { gte: today } } }),
      // The banner's cost counter is the CS line's only (the Sales screens read their own).
      tx.waCostCounter.findMany({ where: { line: 'CS', monthKey: monthKey(now) }, select: { warnedAt: true, stoppedAt: true } }),
    ]);
    return {
      rows: page.map((c) => ({
        id: c.id,
        phone: c.contact.phone,
        profileName: c.contact.profileName,
        state: c.state,
        handoffAt: c.handoffAt,
        waitMinutes: c.state === 'WAITING_CS' && c.handoffAt ? workingMinutesBetween(c.handoffAt, now) : null,
        unread: c.unread,
        assignedName: c.assignedName,
        assignedTo: c.assignedTo,
        lastMessageAt: c.lastMessageAt,
        closedAt: c.closedAt,
        preview: 'messages' in c ? ((c.messages as { body: string | null }[])[0]?.body ?? null) : null,
      })),
      next: found.length > PAGE && last ? (last[key] as Date).toISOString() : null,
      waiting,
      oldest: oldest?.handoffAt ? workingMinutesBetween(oldest.handoffAt, now) : null,
      answeredToday,
      banner: counters.some((c) => c.stoppedAt) ? 'STOP' : counters.some((c) => c.warnedAt) ? 'WARN' : null,
    };
  });
}

// ---- the thread ---------------------------------------------------------------------------------

export type Message = { id: string; direction: 'IN' | 'OUT'; sender: 'CUSTOMER' | 'BOT' | 'CS' | 'SYSTEM'; senderAccount: string | null; kind: 'TEXT' | 'TEMPLATE' | 'UNSUPPORTED' | 'INTERACTIVE'; body: string | null; status: string; errorCode: string | null; createdAt: Date };
export type Thread = {
  id: string;
  state: Row['state'];
  phone: string;
  profileName: string | null;
  assignedTo: string | null;
  assignedName: string | null;
  handoffAt: Date | null;
  windowUntil: Date;
  closedAt: Date | null;
  waitMinutes: number | null;
  messages: Message[];
};

/** Opens a chat for reading: the one place message text is selected. Audits OPEN once per person per chat per 15 minutes and clears the unread count for the one who holds it. */
export async function openThread(d: WaDeps, who: Who, id: string): Promise<Thread | null> {
  if (!ready(d)) return null;
  const now = nowOf(d);
  return scope(d, async (tx) => {
    const c = await tx.waConversation.findUnique({
      where: { id },
      select: {
        id: true, state: true, assignedTo: true, assignedName: true, handoffAt: true, windowUntil: true, closedAt: true, unread: true,
        contact: { select: { phone: true, profileName: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, direction: true, sender: true, senderAccount: true, kind: true, body: true, status: true, errorCode: true, createdAt: true } },
      },
    });
    if (!c) return null;
    const seen = await tx.waAudit.findFirst({ where: { actor: who.id, action: 'OPEN', conversationId: id, at: { gte: new Date(now.getTime() - OPEN_AUDIT_EVERY_MS) } }, select: { id: true } });
    if (!seen) await audit(tx, d, who, 'OPEN', id);
    if (c.assignedTo === who.id && c.unread > 0) await tx.waConversation.update({ where: { id }, data: { unread: 0 } });
    return {
      id: c.id,
      state: c.state,
      phone: c.contact.phone,
      profileName: c.contact.profileName,
      assignedTo: c.assignedTo,
      assignedName: c.assignedName,
      handoffAt: c.handoffAt,
      windowUntil: c.windowUntil,
      closedAt: c.closedAt,
      waitMinutes: c.state === 'WAITING_CS' && c.handoffAt ? workingMinutesBetween(c.handoffAt, now) : null,
      messages: c.messages.reverse(),
    };
  });
}

/** The full number, for a person who may reply. Every call is audited. */
export async function revealPhone(d: WaDeps, who: Who, id: string): Promise<string | null> {
  if (!ready(d) || !who.reply) return null;
  return scope(d, async (tx) => {
    const c = await tx.waConversation.findUnique({ where: { id }, select: { contact: { select: { phone: true } } } });
    if (!c) return null;
    await audit(tx, d, who, 'REVEAL_PHONE', id);
    return c.contact.phone;
  });
}

// ---- a person's request to be forgotten ---------------------------------------------------------

/**
 * UU PDP: forget one number of number 2 when its owner asks (the privacy policy takes the request at privacy@ and
 * forwards it to Kelola). Deleting the contact cascades to every conversation, message, menu session, order draft and
 * AI draft of it. wa_optouts stays: the app may not delete from it (append-only), and its STOP and consent rows are the
 * do-not-contact rule and the proof the policy keeps for 3 years (wa_purge_expired). The audit row holds a count,
 * never the number. Managers only; number 3 has its own (calon mitra) rules.
 */
export async function eraseNumber(d: WaDeps, who: Who, raw: string): Promise<Res<{ conversations: number }>> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.manage || lineOf(d.cfg) !== 'CS') return fail('NOT_ALLOWED');
  const phone = normalizeWaPhone(raw);
  if (!phone) return fail('BAD_INPUT');
  const legalEntityId = d.cfg.legalEntityId;
  return scope(d, async (tx) => {
    const contact = await tx.waContact.findUnique({ where: { legalEntityId_phone: { legalEntityId, phone } }, select: { id: true, _count: { select: { conversations: true } } } });
    if (!contact) return fail('NO_NUMBER');
    // AI-1: a pay tap claimed less than RECLAIM_MS ago may still become an HD order (placeBy = claim + 120 s; UNKNOWN can be
    // placed by an n8n retry inside it), and its settle step needs the draft. Older claims are dead and do not hold the erase.
    // The rows are locked first, so a tap landing now waits for this transaction and then finds no draft to claim. The chats
    // are locked before their sessions, the order close() takes them in, so the two cannot deadlock.
    const since = new Date(nowOf(d).getTime() - RECLAIM_MS);
    await tx.$queryRaw`SELECT c."id" FROM "wa_conversations" c WHERE c."contact_id" = ${contact.id}::uuid ORDER BY c."id" FOR UPDATE`;
    const sessions = await tx.$queryRaw<{ state: string | null; claimedAt: Date | null }[]>`
      SELECT m."order_draft_state" AS "state", m."order_draft_claimed_at" AS "claimedAt"
      FROM "wa_menu_sessions" m JOIN "wa_conversations" c ON c."id" = m."conversation_id" AND c."legal_entity_id" = m."legal_entity_id"
      WHERE c."contact_id" = ${contact.id}::uuid
      FOR UPDATE OF m`;
    if (sessions.some((s) => (s.state === 'PLACING' || s.state === 'UNKNOWN') && s.claimedAt !== null && s.claimedAt > since)) return fail('ORDER_PLACING');
    // The dedupe keys of the messages we hold for this number are Meta wamids ("wamid" or "wamid:status"), and a wamid carries the phone
    // number, so they go too (status keys of HD's own messages on the shared number match no row here: the 30-day purge takes
    // them). ponytail: a full scan of a 30-day key table, fine for a rare manual erase; a Meta redelivery of
    // one of these messages would now come in as new, which Meta only does for a delivery we failed to answer.
    await tx.$executeRaw`
      DELETE FROM "wa_inbound_events" e
      USING "wa_messages" m JOIN "wa_conversations" c ON c."id" = m."conversation_id" AND c."legal_entity_id" = m."legal_entity_id"
      WHERE c."contact_id" = ${contact.id}::uuid AND m."meta_message_id" IS NOT NULL AND split_part(e."event_key", ':', 1) = m."meta_message_id"`;
    await tx.waContact.delete({ where: { id: contact.id } });
    await audit(tx, d, who, 'ERASE', null, { conversations: contact._count.conversations });
    return { ok: true, done: 'ERASED', conversations: contact._count.conversations } as const;
  });
}

// ---- the claim and the state --------------------------------------------------------------------

/** Claim (reply) or take over (manage): one UPDATE decides, so of two people only one wins. */
export async function claim(d: WaDeps, who: Who, id: string, mode: 'CLAIM' | 'TAKE_OVER'): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (mode === 'CLAIM' ? !who.reply : !(who.manage && who.reply)) return fail('NOT_ALLOWED');
  return scope(d, async (tx) => {
    const { count } = await tx.waConversation.updateMany({
      where: { id, state: { in: [...OPEN_STATES] }, ...(mode === 'CLAIM' ? { OR: [{ assignedTo: null }, { assignedTo: who.id }] } : {}) },
      data: { assignedTo: who.id, assignedName: who.name, state: 'WITH_CS' },
    });
    if (count === 0) return fail(await why(tx, id));
    // AI-1: a person holds the chat now: an order draft ends and its pin and address are emptied.
    await dropDraft(tx, id);
    await audit(tx, d, who, mode === 'CLAIM' ? 'CLAIM' : 'ASSIGN', id, { mode });
    return { ok: true, done: mode === 'CLAIM' ? 'CLAIMED' : 'TAKEN_OVER' } as const;
  });
}

/** Back to the queue: the holder, or a manager for anyone's. */
export async function release(d: WaDeps, who: Who, id: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.reply && !who.manage) return fail('NOT_ALLOWED');
  return scope(d, async (tx) => {
    const { count } = await tx.waConversation.updateMany({
      where: { id, state: 'WITH_CS', ...(who.manage ? {} : { assignedTo: who.id }) },
      data: { state: 'WAITING_CS', assignedTo: null, assignedName: null },
    });
    if (count === 0) return fail((await why(tx, id)) === 'TAKEN' ? 'NOT_YOURS' : 'BAD_STATE');
    await audit(tx, d, who, 'RELEASE', id);
    return { ok: true, done: 'RELEASED' } as const;
  });
}

export async function close(d: WaDeps, who: Who, id: string, reason: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.reply && !who.manage) return fail('NOT_ALLOWED');
  const closeReason = CLOSE_REASONS.find((r) => r === reason);
  if (!closeReason) return fail('BAD_INPUT');
  const now = nowOf(d);
  return scope(d, async (tx) => {
    const { count } = await tx.waConversation.updateMany({
      where: { id, state: { in: [...OPEN_STATES] }, ...(who.manage ? {} : { OR: [{ assignedTo: null }, { assignedTo: who.id }] }) },
      data: { state: 'CLOSED', closedAt: now, closedBy: who.id, closeReason },
    });
    if (count === 0) return fail((await why(tx, id)) === 'TAKEN' ? 'NOT_YOURS' : 'BAD_STATE');
    await audit(tx, d, who, 'CLOSE', id, { reason: closeReason });
    return { ok: true, done: 'CLOSED' } as const;
  });
}

/** Days without any activity after which a conversation closes by itself (owner: number 2 on 23 Dec, number 3 on 24 Dec 2026). */
export const IDLE_CLOSE_DAYS = 30;

/**
 * Owner decision 23 Dec 2026 (number 3 too since 24 Dec): a conversation quiet for IDLE_CLOSE_DAYS is closed as CUSTOMER_GONE, by nobody
 * (closedBy null). Without it a chat that only met the menu (state BOT, which no person can close) stayed open for good,
 * so wa_purge_expired, which empties only CLOSED conversations, never emptied it, and the privacy policy's "text deleted
 * 90 days after the conversation closes" was false for most chats. A later message opens a new conversation (one open
 * per contact). Called from the 6-hour purge round; no audit row, because no person acted.
 *
 * Quiet means no message either way (lastMessageAt), no hand-over or reopen (handoffAt), and no CS action on it
 * (wa_audit: open, claim, release, take-over, reveal), so a chat a person reopened or just claimed is not closed
 * under them. Each row gets its own closedAt, a millisecond apart: the "Selesai" tab pages on closedAt alone, and one
 * shared stamp would leave every row past the first page of a big round unreachable there. The conditions are in the
 * UPDATE itself, so a message, hand-over or reopen that lands while it runs keeps the chat open (READ COMMITTED re-reads
 * the locked row); a claim, release or take-over committed meanwhile changes state or assigned_to, which the UPDATE
 * compares with what it first read, so that chat stays open too (its audit row is not visible to this statement).
 *
 * Number 3: a chat with a live sequence run (wa_sequence_runs ACTIVE, also a paused one) stays open, so the run's next
 * message (REENGAGE day 75) still lands in the chat its answer will reach; it closes 30 quiet days after the run ends.
 */
export async function closeIdle(d: WaDeps): Promise<number> {
  if (!ready(d)) return 0;
  const now = nowOf(d);
  const before = new Date(now.getTime() - IDLE_CLOSE_DAYS * 86_400_000);
  const entity = d.cfg.legalEntityId;
  return scope(d, (tx) => tx.$executeRaw`
    UPDATE "wa_conversations" c
    SET "state" = 'CLOSED'::"WaConversationState", "closed_by" = NULL, "close_reason" = 'CUSTOMER_GONE'::"WaCloseReason",
        "closed_at" = ${now}::timestamptz - idle.k * interval '1 millisecond'
    FROM (
      SELECT x."id", x."state" AS s0, x."assigned_to" AS a0, row_number() OVER (ORDER BY x."id") AS k
      FROM "wa_conversations" x
      WHERE x."legal_entity_id" = ${entity}::uuid AND x."state" <> 'CLOSED' AND x."last_message_at" < ${before}::timestamptz
    ) idle
    WHERE c."id" = idle."id" AND c."legal_entity_id" = ${entity}::uuid
      AND c."state" = idle.s0 AND c."assigned_to" IS NOT DISTINCT FROM idle.a0
      AND c."state" <> 'CLOSED' AND c."last_message_at" < ${before}::timestamptz
      AND (c."handoff_at" IS NULL OR c."handoff_at" < ${before}::timestamptz)
      AND NOT EXISTS (
        SELECT 1 FROM "wa_audit" a
        WHERE a."legal_entity_id" = c."legal_entity_id" AND a."conversation_id" = c."id" AND a."at" >= ${before}::timestamptz
      )
      AND NOT EXISTS (SELECT 1 FROM "wa_sequence_runs" r WHERE r."conversation_id" = c."id" AND r."state" = 'ACTIVE')`);
}

/** Reopen within 7 days: back in the queue, a new hand-over event (`:<n>` eventId) and fresh SLA marks. */
export async function reopen(d: WaDeps, who: Who, id: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.reply && !who.manage) return fail('NOT_ALLOWED');
  const now = nowOf(d);
  try {
    return await scope(d, async (tx) => {
      const c = await tx.waConversation.findUnique({ where: { id }, select: { state: true, closedAt: true } });
      if (!c) return fail('NOT_FOUND');
      if (c.state !== 'CLOSED') return fail('BAD_STATE');
      if (!c.closedAt || now.getTime() - c.closedAt.getTime() > REOPEN_DAYS * 86_400_000) return fail('REOPEN_EXPIRED');
      const { count } = await tx.waConversation.updateMany({
        where: { id, state: 'CLOSED' },
        data: { state: 'WAITING_CS', handoffAt: now, closedAt: null, closedBy: null, closeReason: null, assignedTo: null, assignedName: null },
      });
      if (count === 0) return fail('BAD_STATE');
      await tx.waSlaMark.deleteMany({ where: { conversationId: id } });
      // The Sales line (number 3) has no hand-over event: its SLA runs on the lead events (sweepSalesChats).
      if (lineOf(d.cfg) === 'CS') await raiseHandoff(tx, id, d.cfg.legalEntityId, now);
      await audit(tx, d, who, 'REOPEN', id);
      return { ok: true, done: 'REOPENED' } as const;
    });
  } catch (error) {
    // The partial unique index: the customer wrote again and a newer chat is already open.
    if (isUnique(error, 'wa_conversations_one_open')) return fail('ALREADY_OPEN');
    throw error;
  }
}

// ---- sending ------------------------------------------------------------------------------------

const REFUSED: Record<Refusal, ErrorCode> = {
  OFF: 'OFF',
  NO_CONVERSATION: 'NOT_FOUND',
  NOT_HELD: 'NOT_YOURS',
  INVALID: 'BAD_INPUT',
  CAP: 'CAP',
  PAUSED: 'PAUSED',
  WINDOW_CLOSED: 'WINDOW_CLOSED',
  STOPPED: 'STOPPED',
  PEER_STOP_UNKNOWN: 'PEER_STOP_UNKNOWN',
  TEMPLATE_NOT_APPROVED: 'TEMPLATE_NOT_APPROVED',
};

/**
 * A CS line, only for the person who holds the chat. Free text goes through AI-10's queueOutbound (window,
 * caps, STOP are decided there, in SQL); `requestId` is made by the page, so a double click sends once.
 */
async function send(d: Ready, who: Who, id: string, requestId: string, out: { kind: 'TEXT'; text: string } | { kind: 'TEMPLATE'; template: WaTemplateName }): Promise<Res> {
  if (!who.reply) return fail('NOT_ALLOWED');
  if (!REQUEST_ID.test(requestId)) return fail('BAD_INPUT');
  const now = nowOf(d);
  const held = await scope(d, (tx) => tx.waConversation.findUnique({ where: { id }, select: { state: true, assignedTo: true, messages: { where: { requestId }, select: { id: true }, take: 1 } } }));
  if (!held) return fail('NOT_FOUND');
  if (held.messages.length > 0) return { ok: true, done: 'SENT' };
  if (held.state !== 'WITH_CS' || held.assignedTo !== who.id) return fail('NOT_YOURS');

  let queued;
  try {
    queued = await queueOutbound(d, { conversationId: id, sender: 'CS', senderAccount: who.id, requestId, holder: who.id, ...out });
  } catch (error) {
    if (isUnique(error, 'request_id')) return { ok: true, done: 'SENT' }; // the parallel twin of this click won
    throw error;
  }
  if (!queued.ok) return fail(REFUSED[queued.refusal]);
  await scope(d, async (tx) => {
    await tx.waConversation.updateMany({ where: { id, firstResponseAt: null }, data: { firstResponseAt: now } });
    await audit(tx, d, who, out.kind === 'TEXT' ? 'REPLY' : 'TEMPLATE', id, { messageId: queued.messageId });
    // SA-5: a Sales reply pauses every active automatic run of the chat for 72 hours.
    if (lineOf(d.cfg) === 'SALES') await pauseRuns(tx, id, now);
  });
  const delivery = await deliver(d, queued.messageId).catch((error: unknown) => {
    console.error('wa cs: delivery failed', (error as Error)?.name);
    return 'RETRY' as const;
  });
  if (delivery === 'SENT') return { ok: true, done: out.kind === 'TEXT' ? 'SENT' : 'TEMPLATE' };
  return delivery === 'RETRY' ? { ok: true, done: 'QUEUED' } : fail('SEND_FAILED');
}

export async function replyText(d: WaDeps, who: Who, id: string, raw: unknown, requestId: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  const text = checkReply(raw);
  return text ? send(d, who, id, requestId, { kind: 'TEXT', text }) : fail('EMPTY');
}

/** Number 2 sends its one template; the Sales line names one of its own (a template the line does not own is refused). */
export const replyTemplate = async (d: WaDeps, who: Who, id: string, requestId: string, template: WaTemplateName = 'cs_lanjutan'): Promise<Res> =>
  !ready(d) ? fail('NOT_READY') : templateOf(lineOf(d.cfg), template) ? send(d, who, id, requestId, { kind: 'TEMPLATE', template }) : fail('BAD_INPUT');

// ---- settings -----------------------------------------------------------------------------------

export type Settings = {
  caps: { category: Category; monthlyMessages: number; rateIdr: number | null; monthlyCostIdr: number | null; paused: boolean; used: number; costIdr: number }[];
  templates: { name: string; status: string; category: string }[];
  problems: { id: string; category: string | null; errorCode: string | null; status: string; at: Date }[];
  history: { id: string; at: Date; actor: string; action: string; conversationId: string | null }[];
};

export async function loadSettings(d: WaDeps, who: Who): Promise<Settings | null> {
  if (!ready(d) || !who.manage) return null;
  const month = monthKey(nowOf(d));
  const line = lineOf(d.cfg);
  return scope(d, async (tx) => {
    const [caps, counters, templates, problems, history] = await Promise.all([
      tx.waCap.findMany({ where: { line } }),
      tx.waCostCounter.findMany({ where: { line, monthKey: month } }),
      tx.waTemplate.findMany({ where: { line }, select: { name: true, status: true, category: true } }),
      tx.waMessage.findMany({ where: { direction: 'OUT', status: { in: ['FAILED', 'CANCELLED'] } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, category: true, errorCode: true, status: true, createdAt: true } }),
      tx.waAudit.findMany({ orderBy: { at: 'desc' }, take: 20, select: { id: true, at: true, actor: true, action: true, conversationId: true } }),
    ]);
    return {
      caps: CATEGORIES[line].map((category) => {
        const cap = caps.find((c) => c.category === category);
        const counter = counters.find((c) => c.category === category);
        return {
          category,
          monthlyMessages: cap?.monthlyMessages ?? 0,
          rateIdr: cap?.rateIdr == null ? null : Number(cap.rateIdr),
          monthlyCostIdr: cap?.monthlyCostIdr == null ? null : Number(cap.monthlyCostIdr),
          paused: cap?.paused ?? false,
          used: counter?.messages ?? 0,
          costIdr: counter ? Number(counter.costIdr) : 0,
        };
      }),
      templates,
      problems: problems.map((p) => ({ id: p.id, category: p.category, errorCode: p.errorCode, status: p.status, at: p.createdAt })),
      history: history.map((h) => ({ id: h.id, at: h.at, actor: h.actor, action: h.action, conversationId: h.conversationId })),
    };
  });
}

const money = (raw: string): number | null | 'BAD' => {
  const v = raw.trim().replace(',', '.');
  if (v === '') return null;
  return /^\d{1,9}(\.\d{1,2})?$/.test(v) ? Number(v) : 'BAD';
};

/** Cap and tarif of one category (no guessed Meta rate: an empty tarif stays empty and is shown "belum diisi"). */
export async function setCap(d: WaDeps, who: Who, category: string, messages: string, rate: string, cost: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.manage) return fail('NOT_ALLOWED');
  const line = lineOf(d.cfg);
  const cat = CATEGORIES[line].find((c) => c === category);
  if (!cat) return fail('BAD_INPUT');
  const monthlyMessages = /^\d{1,7}$/.test(messages.trim()) ? Number(messages) : null;
  const rateIdr = money(rate);
  const monthlyCostIdr = money(cost);
  if (monthlyMessages === null || rateIdr === 'BAD' || monthlyCostIdr === 'BAD') return fail('BAD_INPUT');
  return scope(d, async (tx) => {
    const data = { monthlyMessages, rateIdr, monthlyCostIdr, updatedBy: who.id, updatedAt: nowOf(d) };
    await tx.waCap.upsert({ where: { line_category: { line, category: cat } }, create: { line, category: cat, ...data }, update: data });
    await audit(tx, d, who, 'CAP_EDIT', null, { category: cat, monthlyMessages, rateSet: rateIdr !== null, costSet: monthlyCostIdr !== null });
    return { ok: true, done: 'CAP_SAVED' } as const;
  });
}

/** The kill switch: any reader may pause (a stop button), only a manager resumes. */
export async function setPaused(d: WaDeps, who: Who, paused: boolean): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!paused && !who.manage) return fail('NOT_ALLOWED');
  return scope(d, async (tx) => {
    const { count } = await tx.waCap.updateMany({ where: { line: lineOf(d.cfg) }, data: { paused, updatedBy: who.id, updatedAt: nowOf(d) } });
    if (count === 0) return fail('NO_CAP'); // no cap row yet: nothing was paused, nothing to audit
    await audit(tx, d, who, paused ? 'PAUSE' : 'RESUME', null);
    return { ok: true, done: paused ? 'PAUSED' : 'RESUMED' } as const;
  });
}

export const TEMPLATE_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PAUSED'] as const;

/** HQ marks Meta's verdict on the template by hand until Meta's status webhook does (it never creates a template this code does not know). */
export async function markTemplate(d: WaDeps, who: Who, name: string, status: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.manage) return fail('NOT_ALLOWED');
  const line = lineOf(d.cfg);
  const tpl = templateOf(line, name);
  const next = TEMPLATE_STATUSES.find((s) => s === status);
  if (!tpl || !next) return fail('BAD_INPUT');
  const known = name;
  return scope(d, async (tx) => {
    await tx.waTemplate.upsert({
      where: { line_name_language: { line, name: known, language: tpl.language } },
      create: { line, name: known, language: tpl.language, category: tpl.category, bodyParams: tpl.bodyParams, status: next },
      update: { status: next, statusReason: null, updatedAt: nowOf(d) },
    });
    await audit(tx, d, who, 'CAP_EDIT', null, { template: known, status: next });
    return { ok: true, done: 'TEMPLATE_MARKED' } as const;
  });
}
