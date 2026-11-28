import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { claimMark, capRefusal, crossed, monthKey, releaseCap, reserveCap, warnAt, type Category } from './cap';
import type { WaConfigResult } from './config';
import { capReached, capWarning } from './copy';
import { sendToMeta, type MetaOutcome } from './meta';
import { newestByPurpose, templateRefusal } from './optouts';
import { WA2_TEMPLATES, type WaTemplateName } from './templates';
import { windowOpen } from './window';

/**
 * AI-10: the one way a message leaves number 2 (the bot's, CS's and the system's lines).
 * `queueOutbound` decides and records (config, cap row, window, STOP, template approval, cap
 * reservation) and `deliver` makes the HTTP call and settles the row. Nothing here runs while
 * WA2_ENABLED is blank or the key set is incomplete: `cfg.ready` is checked first and a write
 * happens only after it.
 */
export type WaDeps = {
  db: PrismaClient;
  cfg: WaConfigResult;
  now?: () => Date;
  fetchImpl?: typeof fetch;
  alarm?: (text: string) => Promise<unknown>;
};
export type Refusal = 'OFF' | 'NO_CONVERSATION' | 'CAP' | 'PAUSED' | 'WINDOW_CLOSED' | 'STOPPED' | 'PEER_STOP_UNKNOWN' | 'TEMPLATE_NOT_APPROVED';
export type Outbound = { conversationId: string; sender: 'BOT' | 'CS' | 'SYSTEM'; senderAccount?: string | null } & (
  | { kind: 'TEXT'; text: string }
  | { kind: 'TEMPLATE'; template: WaTemplateName }
);
export type Queued = { ok: true; messageId: string } | { ok: false; refusal: Refusal };

const PEER = 'HD_OPTOUTS';
/** A try holds the row for 120 seconds (the SQL below, like hd_events): a failed try is retried after at least that. */
const MAX_TRIES = 3;
// An expired or revoked token fails every send: one alarm an hour, so it is seen without paging per message.
const authAlarms = new AlarmThrottle(60 * 60_000);
const GIVE_UP_MS = 15 * 60_000;

type Tx = Prisma.TransactionClient;
type Marks = { warn: boolean; stop: boolean; category: Category; used: number; cap: number };

/** Why a template to this phone may not leave right now, from the ledger and the peer clock, read inside `tx`. */
async function templateBlock(tx: Tx, phone: string, now: Date, maxAgeSeconds: number): Promise<'STOPPED' | 'PEER_STOP_UNKNOWN' | null> {
  const rows = await tx.waOptout.findMany({ where: { phone }, select: { seq: true, purpose: true, granted: true } });
  const sync = await tx.waSyncState.findUnique({ where: { peer: PEER }, select: { lastOkAt: true } });
  return templateRefusal({ newest: newestByPurpose(rows.map((r) => ({ seq: Number(r.seq), purpose: r.purpose, granted: r.granted }))), lastOkAt: sync?.lastOkAt ?? null, now, maxAgeSeconds });
}

export async function queueOutbound(deps: WaDeps, out: Outbound): Promise<Queued> {
  const { cfg } = deps;
  if (!cfg.ready) return { ok: false, refusal: 'OFF' };
  const now = deps.now?.() ?? new Date();
  const month = monthKey(now);
  const category: Category = out.kind === 'TEXT' ? 'SERVICE' : 'UTILITY';

  const result = await withLegalEntities(deps.db, [cfg.legalEntityId], async (tx): Promise<{ queued: Queued; marks: Marks | null }> => {
    const refuse = (refusal: Refusal) => ({ queued: { ok: false, refusal } as Queued, marks: null });
    const conv = await tx.waConversation.findUnique({ where: { id: out.conversationId }, select: { id: true, legalEntityId: true, contact: { select: { phone: true } } } });
    if (!conv) return refuse('NO_CONVERSATION');
    const cap = await tx.waCap.findUnique({ where: { category } });
    const capped = capRefusal(cap);
    if (capped || !cap) return refuse(capped ?? 'CAP');

    let messageId: string;
    if (out.kind === 'TEXT') {
      // The window is re-read in the same statement that inserts the row: a conversation whose window just closed inserts nothing.
      const rows = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO "wa_messages" ("id", "legal_entity_id", "conversation_id", "direction", "sender", "sender_account", "kind", "body", "status", "category", "month_key")
        SELECT gen_random_uuid(), c."legal_entity_id", c."id", 'OUT'::"WaDirection", ${out.sender}::"WaSender", ${out.senderAccount ?? null}::uuid, 'TEXT'::"WaMessageKind", ${out.text}, 'QUEUED'::"WaMessageStatus", 'SERVICE'::"WaCategory", ${month}
        FROM "wa_conversations" c
        WHERE c."id" = ${conv.id}::uuid AND c."window_until" > now()
        RETURNING "id"`;
      if (!rows[0]) return refuse('WINDOW_CLOSED');
      messageId = rows[0].id;
    } else {
      const tpl = WA2_TEMPLATES[out.template];
      const row = await tx.waTemplate.findUnique({ where: { name_language: { name: out.template, language: tpl.language } }, select: { status: true, category: true } });
      // The category guard: a template Meta (or HQ) put under MARKETING is never sent from number 2.
      if (!row || row.status !== 'APPROVED' || row.category !== 'UTILITY') return refuse('TEMPLATE_NOT_APPROVED');
      const blocked = await templateBlock(tx, conv.contact.phone, now, cfg.peerMaxAgeSeconds);
      if (blocked) return refuse(blocked);
      messageId = (
        await tx.waMessage.create({
          data: { legalEntityId: conv.legalEntityId, conversationId: conv.id, direction: 'OUT', sender: out.sender, senderAccount: out.senderAccount ?? null, kind: 'TEMPLATE', body: `[template:${out.template}]`, status: 'QUEUED', category, monthKey: month },
          select: { id: true },
        })
      ).id;
    }

    const got = await reserveCap(tx, month, category);
    if (!got) {
      await tx.waMessage.update({ where: { id: messageId }, data: { status: 'CANCELLED', errorCode: 'CAP' } });
      return refuse('CAP');
    }
    await tx.waConversation.update({ where: { id: conv.id }, data: { lastMessageAt: now } });
    const crossing = crossed(got.messages - 1, got.messages, cap.monthlyMessages);
    // Each mark is claimed by one caller only (a conditional UPDATE), who alone raises the alarm.
    const warn = crossing.warn && (await claimMark(tx, month, category, 'WARN'));
    const stop = crossing.stop && (await claimMark(tx, month, category, 'STOP'));
    return { queued: { ok: true, messageId }, marks: { warn, stop, category, used: got.messages, cap: cap.monthlyMessages } };
  });

  const alarm = deps.alarm ?? sendAlarm;
  if (result.marks?.warn) await alarm(capWarning(result.marks.category, Math.round((warnAt(result.marks.cap) / result.marks.cap) * 100), result.marks.used, result.marks.cap)).catch(() => undefined);
  if (result.marks?.stop) await alarm(capReached(result.marks.category)).catch(() => undefined);
  return result.queued;
}

export type Delivery = 'SENT' | 'FAILED' | 'CANCELLED' | 'RETRY' | 'SKIPPED';

/**
 * Makes the HTTP call for one QUEUED row and settles it. The row is claimed first (a lease, so
 * two sweeps never send twice); a STOP or a closed window read right before the call cancels it
 * and gives the cap back; a transient answer leaves it QUEUED for the next sweep (3 tries within
 * 15 minutes, then FAILED and the cap is given back).
 */
export async function deliver(deps: WaDeps, messageId: string): Promise<Delivery> {
  const { cfg } = deps;
  if (!cfg.ready) return 'SKIPPED';
  const now = deps.now?.() ?? new Date();
  const scope = <T>(work: (tx: Tx) => Promise<T>) => withLegalEntities(deps.db, [cfg.legalEntityId], work);

  const claimed = await scope(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; conversation_id: string; kind: 'TEXT' | 'TEMPLATE'; body: string | null; category: Category; month_key: string; attempts: number; created_at: Date }[]>`
      UPDATE "wa_messages" SET "claimed_at" = now(), "attempts" = "attempts" + 1
      WHERE "id" = ${messageId}::uuid AND "direction" = 'OUT' AND "status" = 'QUEUED'
        AND ("claimed_at" IS NULL OR "claimed_at" < now() - interval '120 seconds')
      RETURNING "id", "conversation_id", "kind", "body", "category", "month_key", "attempts", "created_at"`;
    return rows[0] ?? null;
  });
  if (!claimed) return 'SKIPPED';

  const settle = (status: 'SENT' | 'FAILED' | 'CANCELLED', data: Prisma.WaMessageUpdateInput, release: boolean) =>
    scope(async (tx) => {
      await tx.waMessage.update({ where: { id: claimed.id }, data: { status, ...data } });
      if (release) await releaseCap(tx, claimed.month_key, claimed.category);
    });

  // Read right before the call: the window and the STOP list as they are now.
  const ctx = await scope(async (tx) => {
    const conv = await tx.waConversation.findUnique({ where: { id: claimed.conversation_id }, select: { windowUntil: true, contact: { select: { phone: true } } } });
    if (!conv) return null;
    const blocked = claimed.kind === 'TEMPLATE' ? await templateBlock(tx, conv.contact.phone, now, cfg.peerMaxAgeSeconds) : null;
    return { phone: conv.contact.phone, windowUntil: conv.windowUntil, blocked };
  });
  if (!ctx) {
    await settle('CANCELLED', { errorCode: 'NO_CONVERSATION' }, true);
    return 'CANCELLED';
  }
  const stopped = ctx.blocked ?? (claimed.kind === 'TEXT' && !windowOpen(ctx.windowUntil, now) ? 'WINDOW_CLOSED' : null);
  if (stopped) {
    await settle('CANCELLED', { errorCode: stopped }, true);
    return 'CANCELLED';
  }

  const template = claimed.kind === 'TEMPLATE' ? (/^\[template:(.+)\]$/.exec(claimed.body ?? '')?.[1] as WaTemplateName | undefined) : undefined;
  if (claimed.kind === 'TEMPLATE' && (!template || !(template in WA2_TEMPLATES))) {
    await settle('FAILED', { errorCode: 'TEMPLATE_UNKNOWN' }, true);
    return 'FAILED';
  }
  const outcome: MetaOutcome = await sendToMeta(
    cfg,
    claimed.kind === 'TEXT' ? { to: ctx.phone, type: 'text', text: claimed.body ?? '' } : { to: ctx.phone, type: 'template', template: template as WaTemplateName },
    deps.fetchImpl,
  );
  if (outcome.kind === 'sent') {
    await settle('SENT', { metaMessageId: outcome.wamid, sentAt: now }, false);
    return 'SENT';
  }
  if (outcome.kind === 'permanent') {
    await settle('FAILED', { errorCode: outcome.code }, true);
    return 'FAILED';
  }
  // At-least-once: if the process dies after Meta accepted the message but before the row turns SENT, the row is still QUEUED and is sent again once its lease runs out (a duplicate line to the customer, bounded by the cap).
  // Transient: the lease (claimed_at) is kept, so the next try is at least 120 s away.
  if (claimed.attempts >= MAX_TRIES || now.getTime() - claimed.created_at.getTime() > GIVE_UP_MS) {
    await settle('FAILED', { errorCode: `RETRIES_${outcome.why}`.slice(0, 40) }, true);
    return 'FAILED';
  }
  console.error(`wa send: will retry (${outcome.why})`);
  if ((outcome.why === 'HTTP_401' || outcome.why === 'HTTP_403') && authAlarms.admit('meta-auth') !== null) {
    await (deps.alarm ?? sendAlarm)(`WhatsApp nomor 2: Meta refused the access token (${outcome.why}); check WA2_ACCESS_TOKEN. Sends wait.`).catch(() => undefined);
  }
  return 'RETRY';
}

/** Queue then send now: what the bot's replies use. The row is durable once queued, so a failed call here is the sweep's to finish. */
export async function sendNow(deps: WaDeps, out: Outbound): Promise<Queued> {
  const queued = await queueOutbound(deps, out);
  if (queued.ok) await deliver(deps, queued.messageId).catch((error: unknown) => console.error('wa send: delivery failed', (error as Error)?.name));
  return queued;
}

/** The sweep: every QUEUED row a try has not finished (a crash, a transient answer), oldest first. Returns how many it looked at. */
export async function sendDue(deps: WaDeps, limit = 50): Promise<number> {
  const { cfg } = deps;
  if (!cfg.ready) return 0;
  const ids = await withLegalEntities(deps.db, [cfg.legalEntityId], (tx) =>
    tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "wa_messages"
      WHERE "direction" = 'OUT' AND "status" = 'QUEUED' AND "created_at" < now() - interval '20 seconds'
        AND ("claimed_at" IS NULL OR "claimed_at" < now() - interval '120 seconds')
      ORDER BY "created_at" LIMIT ${limit}`,
  );
  for (const { id } of ids) await deliver(deps, id).catch((error: unknown) => console.error('wa send: sweep delivery failed', (error as Error)?.name));
  return ids.length;
}
