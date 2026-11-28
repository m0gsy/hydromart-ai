import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { N8nConfig } from '@/lib/events/config';
import { workingMinutesBetween } from '@/lib/leads/sla';
import { Limits } from '@/lib/leads/limits';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { monthKey, releaseCap, type Category } from './cap';
import type { WaConfig } from './config';
import { COPY } from './copy';
import { depotReply } from './depots';
import { fetchDepots, type HdDeps } from './hd';
import { mulaiPurposes, parseKeyword } from './keywords';
import { menu, START, type MenuNode, type MenuState } from './menu';
import { ledgerOf, pushDue, recordResume, recordStop } from './optout-sync';
import { formatOrders } from './orders';
import { lookupOrders } from './orders-client';
import { normalizeWaPhone } from './phone';
import { deliver, queueOutbound, type WaDeps } from './send';
import { messageTime, nextState, type InMessage, type InStatus, type InTemplate, type ParsedWebhook } from './webhook';
import { windowUntil } from './window';

/**
 * AI-10: what happens to what Meta delivers. `receive` stores it (one transaction per item, the
 * dedupe row inside it, so a throw frees the item for Meta's retry) and `processInbound` answers
 * it (the fixed menu in menu.ts, STOP/MULAI, the CS hand-over). A message is claimed by a lease
 * before it is worked, and the sweep finishes what a crash left (`processBacklog`).
 */
export type BotDeps = WaDeps & { n8n: N8nConfig | null; hd?: HdDeps };

const HOUR = 3_600_000;
const BOT_REPLIES_PER_HOUR = 20;
const ORDER_LOOKUPS_PER_HOUR = 3;
/** In memory, one process (see src/lib/leads/limits.ts). ponytail: per container; a restart forgets, which only lets a contact ask again. */
const lookups = new Limits();

type Scope = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => Promise<T>;
const MENU_NODES: readonly string[] = ['ROOT', 'ORDER', 'DEPOT_CITY', 'HANDOFF_CONFIRM'];

/** Stores everything one webhook body holds. Returns the ids of the NEW inbound messages (to answer); throws if any item could not be stored. */
export async function receive(db: PrismaClient, cfg: WaConfig, parsed: ParsedWebhook, now: Date): Promise<string[]> {
  const ids: string[] = [];
  for (const m of parsed.messages) {
    const id = await storeMessage(db, cfg, m, now);
    if (id) ids.push(id);
  }
  for (const s of parsed.statuses) await storeStatus(db, cfg, s, now);
  for (const t of parsed.templates) await storeTemplate(db, t);
  return ids;
}

async function storeMessage(db: PrismaClient, cfg: WaConfig, m: InMessage, now: Date): Promise<string | null> {
  const phone = normalizeWaPhone(m.from);
  const at = messageTime(m.at, now);
  return withLegalEntities(db, [cfg.legalEntityId], async (tx) => {
    const fresh = await tx.waInboundEvent.createMany({ data: [{ eventKey: m.wamid, kind: 'message' }], skipDuplicates: true });
    if (fresh.count === 0) return null;
    // Not an Indonesian mobile number: seen (the dedupe row stays) and left alone, no reply goes abroad.
    if (!phone) return null;
    const contact = await tx.waContact.upsert({
      where: { legalEntityId_phone: { legalEntityId: cfg.legalEntityId, phone } },
      create: { legalEntityId: cfg.legalEntityId, phone, profileName: m.profileName, lastInboundAt: at },
      update: { lastInboundAt: at, ...(m.profileName ? { profileName: m.profileName } : {}) },
      select: { id: true },
    });
    // A CLOSED conversation does not take new messages: a new one is opened (the partial unique index allows one open per contact).
    const open = await tx.waConversation.findFirst({ where: { contactId: contact.id, state: { not: 'CLOSED' } }, select: { id: true, windowUntil: true } });
    const conversation = open
      ? await tx.waConversation.update({ where: { id: open.id }, data: { windowUntil: windowUntil(open.windowUntil, at), lastMessageAt: now, unread: { increment: 1 } }, select: { id: true } })
      : await tx.waConversation.create({ data: { legalEntityId: cfg.legalEntityId, contactId: contact.id, windowUntil: windowUntil(null, at), lastMessageAt: now, unread: 1 }, select: { id: true } });
    const row = await tx.waMessage.create({
      data: {
        legalEntityId: cfg.legalEntityId,
        conversationId: conversation.id,
        direction: 'IN',
        sender: 'CUSTOMER',
        kind: m.text === null ? 'UNSUPPORTED' : 'TEXT',
        body: m.text,
        metaMessageId: m.wamid,
        status: 'RECEIVED',
        monthKey: monthKey(now),
      },
      select: { id: true },
    });
    return row.id;
  });
}

async function storeStatus(db: PrismaClient, cfg: WaConfig, s: InStatus, now: Date): Promise<void> {
  await withLegalEntities(db, [cfg.legalEntityId], async (tx) => {
    const fresh = await tx.waInboundEvent.createMany({ data: [{ eventKey: `${s.wamid}:${s.status}`, kind: 'status' }], skipDuplicates: true });
    if (fresh.count === 0) return;
    const m = await tx.waMessage.findFirst({ where: { metaMessageId: s.wamid, direction: 'OUT' }, select: { id: true, status: true, monthKey: true, category: true } });
    if (!m) return;
    const next = nextState(m.status, s.status);
    const at = s.at ?? now;
    if (next) {
      await tx.waMessage.update({
        where: { id: m.id },
        data: {
          status: next,
          ...(next === 'DELIVERED' ? { deliveredAt: at } : next === 'READ' ? { readAt: at } : next === 'SENT' ? { sentAt: at } : { errorCode: s.errorCode ?? 'FAILED' }),
        },
      });
      // Meta refused it after accepting it: the reservation goes back.
      if (next === 'FAILED' && m.category) await releaseCap(tx, m.monthKey, m.category as Category);
    }
    // Not billable: the reservation goes back once (its own dedupe key, the first status that says so).
    if (s.billable === false && m.category) {
      const once = await tx.waInboundEvent.createMany({ data: [{ eventKey: `${s.wamid}:unbilled`, kind: 'status' }], skipDuplicates: true });
      if (once.count === 1) await releaseCap(tx, m.monthKey, m.category as Category);
    }
  });
}

async function storeTemplate(db: PrismaClient, t: InTemplate): Promise<void> {
  await db.$transaction(async (tx) => {
    const fresh = await tx.waInboundEvent.createMany({ data: [{ eventKey: t.key, kind: 'template' }], skipDuplicates: true });
    if (fresh.count === 0) return;
    // Only the approval state of a template this code knows (HQ made the row): never creates one.
    await tx.waTemplate.updateMany({ where: { name: t.name, language: t.language }, data: { status: t.status, statusReason: t.reason, updatedAt: new Date() } });
  });
}

/** Whether CS is at work now (Monday to Saturday 08:00-17:00 WIB: the same working time as the lead SLA). ponytail: a minute probe, so the last 30 seconds of the day read as closed. */
const inCsHours = (now: Date): boolean => workingMinutesBetween(now, new Date(now.getTime() + 60_000)) > 0;

type Claimed = { id: string; conversation_id: string; kind: 'TEXT' | 'UNSUPPORTED'; body: string | null; meta_message_id: string | null };

/**
 * Answers one stored inbound message. Order (spec 4.2): STOP/MULAI win over everything; a
 * conversation CS holds (or waits for) gets no bot line; otherwise the fixed menu. Every line out
 * goes through queueOutbound (window, caps, STOP). Returns SKIPPED when another worker holds the
 * lease or the message was already answered.
 */
export async function processInbound(deps: BotDeps, messageId: string): Promise<'DONE' | 'SKIPPED'> {
  const { cfg } = deps;
  if (!cfg.ready) return 'SKIPPED';
  const now = deps.now?.() ?? new Date();
  const scope: Scope = (work) => withLegalEntities(deps.db, [cfg.legalEntityId], work);

  const claimed = await scope(async (tx) => {
    const rows = await tx.$queryRaw<Claimed[]>`
      UPDATE "wa_messages" SET "claimed_at" = now()
      WHERE "id" = ${messageId}::uuid AND "direction" = 'IN' AND "processed_at" IS NULL
        AND ("claimed_at" IS NULL OR "claimed_at" < now() - interval '120 seconds')
      RETURNING "id", "conversation_id", "kind", "body", "meta_message_id"`;
    return rows[0] ?? null;
  });
  if (!claimed) return 'SKIPPED';

  const conv = await scope((tx) => tx.waConversation.findUnique({ where: { id: claimed.conversation_id }, select: { id: true, state: true, contactId: true, contact: { select: { phone: true } } } }));
  if (!conv) return 'SKIPPED';
  const phone = conv.contact.phone;
  const ref = claimed.meta_message_id ?? claimed.id;
  const text = claimed.kind === 'TEXT' ? (claimed.body ?? '') : null;
  const hourAgo = new Date(now.getTime() - HOUR);

  let reply: string | null = null;
  let stopped = false;
  const keyword = text === null ? null : parseKeyword(text);

  if (keyword === 'STOP') {
    await scope((tx) => recordStop(tx, cfg.legalEntityId, phone, ref, now));
    reply = COPY.stopped;
    stopped = true;
  } else if (keyword === 'MULAI') {
    // Only a number that stopped can resume; otherwise MULAI is just text for the menu below.
    const resumed = await scope(async (tx) => recordResume(tx, cfg.legalEntityId, phone, ref, now, mulaiPurposes(await ledgerOf(tx, phone))));
    if (resumed) {
      reply = COPY.resumed;
      stopped = true;
    }
  }

  if (!stopped) {
    const input = text?.normalize('NFKC').trim().toUpperCase() ?? '';
    if (conv.state !== 'BOT') {
      // CS holds it: the bot says nothing, except that asking for CS again says they are already in the queue.
      if (input === '3' || input === 'CS') reply = COPY.handoffAlready;
    } else if (text === null) {
      const said = await scope((tx) => tx.waMessage.count({ where: { conversationId: conv.id, direction: 'OUT', sender: 'BOT', body: COPY.unsupported, createdAt: { gte: hourAgo } } }));
      if (said === 0) reply = COPY.unsupported;
    } else {
      reply = await botStep(deps, scope, { conversationId: conv.id, contactId: conv.contactId, phone, ref, text, now, hourAgo }, () => {
        stopped = true;
      });
    }
  }

  // The reply is queued (durable) before the message counts as answered; the HTTP call is the sweep's to finish if it fails here.
  const queued = reply === null ? null : await queueOutbound(deps, { conversationId: conv.id, sender: 'BOT', kind: 'TEXT', text: reply });
  await scope((tx) => tx.waMessage.update({ where: { id: claimed.id }, data: { processedAt: now } }));
  if (queued?.ok) await deliver(deps, queued.messageId).catch((error: unknown) => console.error('wa bot: delivery failed', (error as Error)?.name));
  if (stopped) await pushDue({ db: deps.db, cfg, now: () => now, ...deps.hd }).catch((error: unknown) => console.error('wa bot: push failed', (error as Error)?.name));
  return 'DONE';
}

type Step = { conversationId: string; contactId: string; phone: string; ref: string; text: string; now: Date; hourAgo: Date };

/** The BOT state: rate limit, then one step of the fixed menu. Returns the reply text, or null for silence. */
async function botStep(
  deps: BotDeps,
  scope: Scope,
  s: Step,
  markStopped: () => void,
): Promise<string | null> {
  const { cfg } = deps;
  if (!cfg.ready) return null;
  const sent = await scope((tx) => tx.waMessage.count({ where: { direction: 'OUT', sender: 'BOT', createdAt: { gte: s.hourAgo }, status: { not: 'CANCELLED' }, conversation: { contactId: s.contactId } } }));
  if (sent >= BOT_REPLIES_PER_HOUR) {
    const said = await scope((tx) => tx.waMessage.count({ where: { conversationId: s.conversationId, direction: 'OUT', sender: 'BOT', body: COPY.tooMany, createdAt: { gte: s.hourAgo } } }));
    return said === 0 ? COPY.tooMany : null;
  }

  const session = await scope((tx) => tx.waMenuSession.findUnique({ where: { conversationId: s.conversationId } }));
  const state: MenuState = session ? { node: (MENU_NODES.includes(session.node) ? session.node : 'ROOT') as MenuNode, strikes: session.strikes, updatedAt: session.updatedAt } : START;
  const step = menu(state, s.text, s.now);
  await scope((tx) =>
    tx.waMenuSession.upsert({
      where: { conversationId: s.conversationId },
      create: { conversationId: s.conversationId, legalEntityId: cfg.legalEntityId, node: step.nextState.node, strikes: step.nextState.strikes, updatedAt: s.now },
      update: { node: step.nextState.node, strikes: step.nextState.strikes, updatedAt: s.now },
    }),
  );

  switch (step.action.type) {
    case 'NONE':
      return step.reply;
    case 'ORDER_LOOKUP': {
      // The number asked about is always the sender's own (set by WhatsApp), so no stranger can read another's orders.
      if (lookups.wait(`order:${s.contactId}`, ORDER_LOOKUPS_PER_HOUR, HOUR) > 0) return COPY.orderError;
      lookups.add(`order:${s.contactId}`);
      const found = await lookupOrders(deps.n8n, s.phone, deps.fetchImpl);
      return found.kind === 'ok' ? formatOrders(found.orders) : COPY.orderError;
    }
    case 'DEPOT_QUERY': {
      const depots = await fetchDepots(deps.hd, s.now);
      return depots ? depotReply(depots, step.action.query) : COPY.depotError;
    }
    case 'HANDOFF': {
      // ponytail: PR-3 adds the ai.cs_handoff event to hd_events here (with its reader and the staff notice workflow); until then CS only sees the state.
      const moved = await scope((tx) => tx.waConversation.updateMany({ where: { id: s.conversationId, state: 'BOT' }, data: { state: 'WAITING_CS', handoffAt: s.now } }));
      if (moved.count === 0) return COPY.handoffAlready;
      return inCsHours(s.now) ? COPY.handoffInHours : COPY.handoffOutsideHours;
    }
    case 'STOP':
      await scope((tx) => recordStop(tx, cfg.legalEntityId, s.phone, s.ref, s.now));
      markStopped();
      return COPY.stopped;
  }
}

/** The sweep: IN rows a crash left unanswered (older than 20 s, lease free). Returns how many it tried. */
export async function processBacklog(deps: BotDeps, limit = 50): Promise<number> {
  const { cfg } = deps;
  if (!cfg.ready) return 0;
  const ids = await withLegalEntities(deps.db, [cfg.legalEntityId], (tx) =>
    tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "wa_messages"
      WHERE "direction" = 'IN' AND "processed_at" IS NULL AND "created_at" < now() - interval '20 seconds'
        AND ("claimed_at" IS NULL OR "claimed_at" < now() - interval '120 seconds')
      ORDER BY "created_at" LIMIT ${limit}`,
  );
  for (const { id } of ids) await processInbound(deps, id).catch((error: unknown) => console.error('wa bot: backlog message failed', (error as Error)?.name));
  return ids.length;
}
