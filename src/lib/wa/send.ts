import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { claimMark, capRefusal, crossed, monthKey, releaseCap, reserveCap, warnAt, type Category } from './cap';
import { lineOf, type WaConfigResult, type WaLine } from './config';
import { capReached, capWarning } from './copy';
import { isSequence, recheck, recheckOther } from './sales/gate';
import { interactiveError, paramsError, sendToMeta, type InteractiveSpec, type MetaOutcome } from './meta';
import { newestByPurpose, templateRefusal } from './optouts';
import { templateOf, type WaTemplateName } from './templates';
import { windowOpen } from './window';

/**
 * AI-10: the one way a message leaves number 2 (the bot's, CS's and the system's lines).
 * `queueOutbound` decides and records (config, cap row, window, STOP, template approval, cap
 * reservation) and `deliver` makes the HTTP call and settles the row. Nothing here runs while
 * WA2_ENABLED is blank or the key set is incomplete: `cfg.ready` is checked first and a write
 * happens only after it.
 *
 * SA-1: the same code serves the SALES line (number 3): `cfg.line` picks the cap row, the counter,
 * the template set and the alarm text; a config without `line` is number 2, exactly as before.
 */
export type WaDeps = {
  db: PrismaClient;
  cfg: WaConfigResult;
  now?: () => Date;
  fetchImpl?: typeof fetch;
  alarm?: (text: string) => Promise<unknown>;
};
export type Refusal = 'OFF' | 'NO_CONVERSATION' | 'CAP' | 'PAUSED' | 'WINDOW_CLOSED' | 'NOT_HELD' | 'STOPPED' | 'PEER_STOP_UNKNOWN' | 'TEMPLATE_NOT_APPROVED' | 'INVALID';
export type Outbound = { conversationId: string; sender: 'BOT' | 'CS' | 'SYSTEM'; senderAccount?: string | null; /** CS only: the page's own id of one send, unique per conversation (a double click inserts once). */ requestId?: string; /** CS only: the account that must hold the chat (WITH_CS, assigned to it) in this very transaction, or nothing is queued. */ holder?: string; /** SA-5: the sequence (or later feature) that produced the message; the per-contact gate counts by it. */ sequence?: string } & (
  | { kind: 'TEXT'; text: string }
  | { kind: 'INTERACTIVE'; interactive: InteractiveSpec }
  | { kind: 'TEMPLATE'; template: WaTemplateName; params?: string[] }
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

/**
 * Why a template to this phone may not leave right now, from the ledger and the peer clock, read inside `tx`.
 * The SALES line has no peer (its ledger never leaves this database), so the clock is always fresh there.
 */
async function templateBlock(tx: Tx, line: WaLine, phone: string, now: Date, maxAgeSeconds: number): Promise<'STOPPED' | 'PEER_STOP_UNKNOWN' | null> {
  const rows = await tx.waOptout.findMany({ where: { phone }, select: { seq: true, purpose: true, granted: true } });
  const sync = line === 'CS' ? await tx.waSyncState.findUnique({ where: { peer: PEER }, select: { lastOkAt: true } }) : null;
  return templateRefusal({ newest: newestByPurpose(rows.map((r) => ({ seq: Number(r.seq), purpose: r.purpose, granted: r.granted }))), lastOkAt: line === 'CS' ? (sync?.lastOkAt ?? null) : now, now, maxAgeSeconds });
}

/**
 * `outer`: SA-5 passes the caller's transaction so the queued row commits or rolls back together with what the caller
 * writes next (a sequence's step). It must already be scoped to the line's legal entity (withLegalEntities).
 */
export async function queueOutbound(deps: WaDeps, out: Outbound, outer?: Tx): Promise<Queued> {
  const { cfg } = deps;
  if (!cfg.ready) return { ok: false, refusal: 'OFF' };
  const now = deps.now?.() ?? new Date();
  const month = monthKey(now);
  const line = lineOf(cfg);
  // A template is counted under its own category (number 2 owns UTILITY ones only); text and interactive are service messages.
  const tplDef = out.kind === 'TEMPLATE' ? templateOf(line, out.template) : null;
  const category: Category = out.kind === 'TEMPLATE' ? (tplDef?.category ?? 'UTILITY') : 'SERVICE';
  if (out.kind === 'TEMPLATE') {
    if (!tplDef) return { ok: false, refusal: 'TEMPLATE_NOT_APPROVED' };
    if (paramsError(out.params ?? [], tplDef.bodyParams)) return { ok: false, refusal: 'INVALID' };
  }
  if (out.kind === 'INTERACTIVE' && interactiveError(out.interactive)) return { ok: false, refusal: 'INVALID' };

  const inScope = <T>(work: (tx: Tx) => Promise<T>): Promise<T> => (outer ? work(outer) : withLegalEntities(deps.db, [cfg.legalEntityId], work));
  const result = await inScope(async (tx): Promise<{ queued: Queued; marks: Marks | null }> => {
    const refuse = (refusal: Refusal) => ({ queued: { ok: false, refusal } as Queued, marks: null });
    const conv = await tx.waConversation.findUnique({ where: { id: out.conversationId }, select: { id: true, legalEntityId: true, contact: { select: { phone: true } } } });
    if (!conv) return refuse('NO_CONVERSATION');
    if (out.holder) {
      // FOR NO KEY UPDATE (the strength of the lastMessageAt UPDATE below): a release or take-over UPDATE of this chat waits until this
      // transaction ends, so a reply cannot outlive the claim; and two sends of one chat queue here instead of deadlocking (two FOR SHARE
      // holders that both upgrade for that UPDATE while one waits on the other's request_id insert = 40P01).
      const held = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "wa_conversations" WHERE "id" = ${conv.id}::uuid AND "state" = 'WITH_CS' AND "assigned_to" = ${out.holder}::uuid FOR NO KEY UPDATE`;
      if (!held[0]) return refuse('NOT_HELD');
    }
    const cap = await tx.waCap.findUnique({ where: { line_category: { line, category } } });
    const capped = capRefusal(cap);
    if (capped || !cap) return refuse(capped ?? 'CAP');

    let messageId: string;
    if (out.kind === 'TEXT' || out.kind === 'INTERACTIVE') {
      // The window is re-read in the same statement that inserts the row: a conversation whose window just closed inserts nothing.
      // An interactive message keeps its spec as JSON in `body` (fixed prompt text and ids, no personal data).
      const body = out.kind === 'TEXT' ? out.text : JSON.stringify(out.interactive);
      const rows = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO "wa_messages" ("id", "legal_entity_id", "conversation_id", "direction", "sender", "sender_account", "kind", "body", "status", "category", "month_key", "request_id", "sequence")
        SELECT gen_random_uuid(), c."legal_entity_id", c."id", 'OUT'::"WaDirection", ${out.sender}::"WaSender", ${out.senderAccount ?? null}::uuid, ${out.kind}::"WaMessageKind", ${body}, 'QUEUED'::"WaMessageStatus", 'SERVICE'::"WaCategory", ${month}, ${out.requestId ?? null}, ${out.sequence ?? null}
        FROM "wa_conversations" c
        WHERE c."id" = ${conv.id}::uuid AND c."window_until" > now()
        RETURNING "id"`;
      if (!rows[0]) return refuse('WINDOW_CLOSED');
      messageId = rows[0].id;
    } else {
      const tpl = tplDef!;
      const row = await tx.waTemplate.findUnique({ where: { line_name_language: { line, name: out.template, language: tpl.language } }, select: { status: true, category: true } });
      // The category guard: a template Meta (or HQ) put under another category than the one we declared (number 2: a UTILITY one under MARKETING) is never sent.
      if (!row || row.status !== 'APPROVED' || row.category !== tpl.category) return refuse('TEMPLATE_NOT_APPROVED');
      const blocked = await templateBlock(tx, line, conv.contact.phone, now, cfg.peerMaxAgeSeconds);
      if (blocked) return refuse(blocked);
      messageId = (
        await tx.waMessage.create({
          data: { legalEntityId: conv.legalEntityId, conversationId: conv.id, direction: 'OUT', sender: out.sender, senderAccount: out.senderAccount ?? null, kind: 'TEMPLATE', body: `[template:${out.template}]`, status: 'QUEUED', category, monthKey: month, requestId: out.requestId ?? null, sequence: out.sequence ?? null, ...(out.params?.length ? { params: out.params } : {}) },
          select: { id: true },
        })
      ).id;
    }

    const got = await reserveCap(tx, month, category, line);
    if (!got) {
      await tx.waMessage.update({ where: { id: messageId }, data: { status: 'CANCELLED', errorCode: 'CAP' } });
      return refuse('CAP');
    }
    await tx.waConversation.update({ where: { id: conv.id }, data: { lastMessageAt: now } });
    const crossing = crossed(got.messages - 1, got.messages, cap.monthlyMessages);
    // Each mark is claimed by one caller only (a conditional UPDATE), who alone raises the alarm.
    const warn = crossing.warn && (await claimMark(tx, month, category, 'WARN', line));
    const stop = crossing.stop && (await claimMark(tx, month, category, 'STOP', line));
    return { queued: { ok: true, messageId }, marks: { warn, stop, category, used: got.messages, cap: cap.monthlyMessages } };
  });

  const alarm = deps.alarm ?? sendAlarm;
  const number = line === 'CS' ? 2 : 3;
  if (result.marks?.warn) await alarm(capWarning(result.marks.category, Math.round((warnAt(result.marks.cap) / result.marks.cap) * 100), result.marks.used, result.marks.cap, number)).catch(() => undefined);
  if (result.marks?.stop) await alarm(capReached(result.marks.category, number)).catch(() => undefined);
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
  const line = lineOf(cfg);
  const scope = <T>(work: (tx: Tx) => Promise<T>) => withLegalEntities(deps.db, [cfg.legalEntityId], work);

  const claimed = await scope(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; conversation_id: string; kind: 'TEXT' | 'TEMPLATE' | 'INTERACTIVE'; body: string | null; category: Category; month_key: string; attempts: number; created_at: Date; params: string[] | null; sequence: string | null }[]>`
      UPDATE "wa_messages" SET "claimed_at" = now(), "attempts" = "attempts" + 1
      WHERE "id" = ${messageId}::uuid AND "direction" = 'OUT' AND "status" = 'QUEUED'
        AND ("claimed_at" IS NULL OR "claimed_at" < now() - interval '120 seconds')
      RETURNING "id", "conversation_id", "kind", "body", "category", "month_key", "attempts", "created_at", "params", "sequence"`;
    return rows[0] ?? null;
  });
  if (!claimed) return 'SKIPPED';

  const settle = (status: 'SENT' | 'FAILED' | 'CANCELLED', data: Prisma.WaMessageUpdateInput, release: boolean) =>
    scope(async (tx) => {
      await tx.waMessage.update({ where: { id: claimed.id }, data: { status, ...data } });
      if (release) await releaseCap(tx, claimed.month_key, claimed.category, line);
    });

  // Read right before the call: the window and the STOP list as they are now.
  const ctx = await scope(async (tx) => {
    const conv = await tx.waConversation.findUnique({ where: { id: claimed.conversation_id }, select: { windowUntil: true, contact: { select: { phone: true } } } });
    if (!conv) return null;
    const blocked = claimed.kind === 'TEMPLATE' ? await templateBlock(tx, line, conv.contact.phone, now, cfg.peerMaxAgeSeconds) : null;
    // SA-5: an automated message is judged again right before it leaves (a pause, a stop or a kill switch since the queueing).
    const halt = blocked ? { cancel: blocked } : claimed.sequence ? (isSequence(claimed.sequence) ? await recheck(tx, claimed.id, claimed.sequence, now) : await recheckOther(tx, claimed.id, now)) : null;
    return { phone: conv.contact.phone, windowUntil: conv.windowUntil, blocked: halt && 'cancel' in halt ? halt.cancel : null, defer: halt && 'defer' in halt ? halt.defer : null };
  });
  if (!ctx) {
    await settle('CANCELLED', { errorCode: 'NO_CONVERSATION' }, true);
    return 'CANCELLED';
  }
  if (ctx.defer) {
    // Outside the sending hours: keep the row QUEUED, give the try back, and look again at the next opening (the sweep's lease filter).
    const until = ctx.defer;
    await scope((tx) => tx.$executeRaw`UPDATE "wa_messages" SET "claimed_at" = ${until}::timestamptz - interval '120 seconds', "attempts" = greatest("attempts" - 1, 0) WHERE "id" = ${claimed.id}::uuid`);
    return 'RETRY';
  }
  const stopped = ctx.blocked ?? (claimed.kind !== 'TEMPLATE' && !windowOpen(ctx.windowUntil, now) ? 'WINDOW_CLOSED' : null);
  if (stopped) {
    await settle('CANCELLED', { errorCode: stopped }, true);
    return 'CANCELLED';
  }

  const template = claimed.kind === 'TEMPLATE' ? (/^\[template:(.+)\]$/.exec(claimed.body ?? '')?.[1] as WaTemplateName | undefined) : undefined;
  if (claimed.kind === 'TEMPLATE' && (!template || !templateOf(line, template))) {
    await settle('FAILED', { errorCode: 'TEMPLATE_UNKNOWN' }, true);
    return 'FAILED';
  }
  let interactive: InteractiveSpec | null = null;
  if (claimed.kind === 'INTERACTIVE') {
    try {
      interactive = JSON.parse(claimed.body ?? '') as InteractiveSpec;
    } catch {
      // not JSON: refused below like a spec that breaks Meta's limits
    }
    if (!interactive || interactiveError(interactive)) {
      await settle('FAILED', { errorCode: 'INTERACTIVE_UNKNOWN' }, true);
      return 'FAILED';
    }
  }
  const outcome: MetaOutcome = await sendToMeta(
    cfg,
    claimed.kind === 'TEXT'
      ? { to: ctx.phone, type: 'text', text: claimed.body ?? '' }
      : interactive
        ? { to: ctx.phone, type: 'interactive', interactive }
        : { to: ctx.phone, type: 'template', template: template as WaTemplateName, ...(claimed.params?.length ? { params: claimed.params } : {}) },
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
  if ((outcome.why === 'HTTP_401' || outcome.why === 'HTTP_403') && authAlarms.admit(line === 'CS' ? 'meta-auth' : `meta-auth:${line}`) !== null) {
    const [number, prefix] = line === 'CS' ? [2, 'WA2'] : [3, 'WA3'];
    await (deps.alarm ?? sendAlarm)(`WhatsApp nomor ${number}: Meta refused the access token (${outcome.why}); check ${prefix}_ACCESS_TOKEN. Sends wait.`).catch(() => undefined);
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
