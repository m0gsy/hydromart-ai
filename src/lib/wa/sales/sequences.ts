import { Prisma, type WaSequence } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { monthKey } from '../cap';
import type { WaConfigResult } from '../config';
import { ledgerOf } from '../optout-sync';
import { deliver, queueOutbound, type WaDeps } from '../send';
import { templateOf, type WaTemplateName } from '../templates';
import { windowOpen } from '../window';
import { weekdayName, wibClock, wibDate } from '@/lib/read/format';
import { SALES_COPY as C } from './copy';
import { automatedHistory, CLOSED_STAGES, decide, lockLine, RETRY_MS, salesPauseUntil, SALES_REPLY_PAUSE_MS, sequenceUsed } from './gate';

/**
 * SA-5 (AI-22): the automatic sequences of number 3, run by the 30-second tick (no n8n: they need a row lease and an
 * atomic cap). A sequence is pure data (`SEQUENCES`) plus `due`; a run is one calon mitra's walk through one sequence
 * (wa_sequence_runs, at most one per chat and sequence, ever). Every send passes the one gate (gate.ts) under an
 * advisory lock per line and month, then goes through `queueOutbound` (config, window, STOP, template approval, the
 * category cap) and `deliver` (which asks the gate once more right before the HTTP call). Fixed words, no LLM, never to a
 * lead that has not written first: runs start only from a chat the person began. Off unless WA3_ENABLED and
 * SALES_SEQUENCES_ENABLED are both set and the sequence has a cap row (fail closed).
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LEASE_MS = 120_000;
const BATCH = 20;

export type SequenceDef = { label: string; /** Offsets from the anchor, one per message. */ offsetsMs: readonly number[] };
export const SEQUENCES: Record<WaSequence, SequenceDef> = {
  // The calon mitra paused in the questions: one reminder 2 hours after the last step (in the 24-hour window, a text).
  NUDGE: { label: 'Pengingat melanjutkan', offsetsMs: [2 * HOUR] },
  // After the hand-over, no Sales reply: day 1, 3 and 7 after the person last wrote.
  FOLLOWUP: { label: 'Follow-up', offsetsMs: [1 * DAY, 3 * DAY, 7 * DAY] },
  // After the prospectus was handed over: day 2 and 5.
  PROPOSAL: { label: 'Tindak lanjut prospektus', offsetsMs: [2 * DAY, 5 * DAY] },
  // Idle 30 days: day 30 and 75 after the person last wrote, then done for good.
  REENGAGE: { label: 'Hubungi kembali', offsetsMs: [30 * DAY, 75 * DAY] },
};
export const SEQUENCE_KEYS = Object.keys(SEQUENCES) as WaSequence[];

export type RunLike = { sequence: WaSequence; step: number; anchorAt: Date };
export const maxSteps = (sequence: WaSequence): number => SEQUENCES[sequence].offsetsMs.length;

/** When the run's next message is due, or null when it has sent them all. */
export function nextDue(run: RunLike): Date | null {
  const offset = SEQUENCES[run.sequence].offsetsMs[run.step];
  return offset === undefined ? null : new Date(run.anchorAt.getTime() + offset);
}
export const due = (run: RunLike, now: Date): boolean => {
  const at = nextDue(run);
  return at !== null && at.getTime() <= now.getTime();
};

/** "Follow-up 2 dari 3, berikutnya Rabu 08.10 WIB": what Sales reads next to the chat. */
export function runLabel(run: RunLike & { nextDueAt: Date }): string {
  const total = maxSteps(run.sequence);
  const next = `berikutnya ${weekdayName(wibDate(run.nextDueAt))} ${wibClock(run.nextDueAt)}`;
  return `${SEQUENCES[run.sequence].label} ${Math.min(run.step + 1, total)} dari ${total}, ${next}`;
}

export type SequenceMessage = { kind: 'TEXT'; text: string } | { kind: 'TEMPLATE'; template: WaTemplateName };
/** What a sequence says now: text inside the 24-hour window, its template outside; null = nothing can be said (the run ends). */
export function messageFor(sequence: WaSequence, inWindow: boolean): SequenceMessage | null {
  switch (sequence) {
    case 'NUDGE':
      return inWindow ? { kind: 'TEXT', text: C.nudge } : null;
    case 'FOLLOWUP':
      return inWindow ? { kind: 'TEXT', text: C.followUp } : { kind: 'TEMPLATE', template: 'sales_ringan' };
    case 'PROPOSAL':
      return inWindow ? { kind: 'TEXT', text: C.proposal } : { kind: 'TEMPLATE', template: 'sales_proposal' };
    case 'REENGAGE':
      return { kind: 'TEMPLATE', template: 'sales_reengage' };
  }
}
const isMarketing = (m: SequenceMessage): boolean => m.kind === 'TEMPLATE' && templateOf('SALES', m.template)?.category === 'MARKETING';

/** On while WA3_ENABLED is set (the config says ready) and SALES_SEQUENCES_ENABLED is true. */
export const sequencesOn = (cfg: WaConfigResult, env: Record<string, string | undefined> = process.env): boolean =>
  cfg.ready && cfg.line === 'SALES' && ['true', '1'].includes((env.SALES_SEQUENCES_ENABLED ?? '').trim().toLowerCase());

type Tx = Prisma.TransactionClient;
type Deps = WaDeps & { cfg: Extract<WaDeps['cfg'], { ready: true }> };

// ---- stops and pauses (called from the places that learn of them) ---------------------------------

/** Ends every live run of a chat (STOP, Hentikan, ...). Idempotent. */
export async function stopRuns(tx: Tx, conversationId: string, reason: string, now: Date): Promise<number> {
  const { count } = await tx.waSequenceRun.updateMany({ where: { conversationId, state: 'ACTIVE' }, data: { state: 'STOPPED', stopReason: reason, endedAt: now, leasedUntil: null } });
  return count;
}

/** A Sales reply: every live run of the chat waits 72 hours. */
export async function pauseRuns(tx: Tx, conversationId: string, now: Date): Promise<number> {
  const { count } = await tx.waSequenceRun.updateMany({ where: { conversationId, state: 'ACTIVE' }, data: { pausedUntil: new Date(now.getTime() + SALES_REPLY_PAUSE_MS) } });
  return count;
}

/** The live runs of a chat, for the inbox and the prospect page. */
export async function activeRuns(tx: Tx, conversationId: string) {
  return tx.waSequenceRun.findMany({ where: { conversationId, state: 'ACTIVE' }, orderBy: { startedAt: 'asc' }, select: { id: true, sequence: true, step: true, anchorAt: true, nextDueAt: true, pausedUntil: true } });
}

// ---- the tick -------------------------------------------------------------------------------------

export type TickResult = { started: number; ended: number; sent: number; waited: number };

/** The tick's whole job. A no-op (no query) unless sequences are on. */
export async function runSequences(deps: WaDeps, env: Record<string, string | undefined> = process.env): Promise<TickResult> {
  const out: TickResult = { started: 0, ended: 0, sent: 0, waited: 0 };
  if (!sequencesOn(deps.cfg, env) || !deps.cfg.ready) return out;
  const d = deps as Deps;
  const now = d.now?.() ?? new Date();
  out.ended = await endRuns(d, now);
  out.started = await startRuns(d, now);
  const ids = await withLegalEntities(d.db, [d.cfg.legalEntityId], (tx) =>
    // The lease: one UPDATE takes the runs, so two ticks never work one run. A paused chat is not taken at all.
    tx.$queryRaw<{ id: string }[]>`
      UPDATE "wa_sequence_runs" SET "leased_until" = ${new Date(now.getTime() + LEASE_MS)}
      WHERE "id" IN (
        SELECT r."id" FROM "wa_sequence_runs" r
        LEFT JOIN "wa_sales_state" s ON s."conversation_id" = r."conversation_id"
        WHERE r."state" = 'ACTIVE' AND r."next_due_at" <= ${now} AND (r."paused_until" IS NULL OR r."paused_until" <= ${now})
          AND (r."leased_until" IS NULL OR r."leased_until" <= ${now}) AND NOT coalesce(s."automation_paused", false)
        ORDER BY r."next_due_at" LIMIT ${BATCH} FOR UPDATE OF r SKIP LOCKED)
      RETURNING "id"`,
  );
  for (const { id } of ids) {
    const r = await runOne(d, id, now);
    if (r === 'SENT') out.sent += 1;
    else if (r === 'WAITED') out.waited += 1;
    else out.ended += 1;
  }
  return out;
}

/** Runs whose reason to exist is gone: the calon mitra closed (WON/LOST/ONBOARDING), the phone's consent withdrawn, a nudge answered. */
async function endRuns(d: Deps, now: Date): Promise<number> {
  const closed = CLOSED_STAGES as readonly string[];
  return withLegalEntities(d.db, [d.cfg.legalEntityId], async (tx) => {
    const a = await tx.$executeRaw`
      UPDATE "wa_sequence_runs" r SET "state" = 'STOPPED', "stop_reason" = 'CLOSED', "ended_at" = ${now}, "leased_until" = NULL
      WHERE r."state" = 'ACTIVE' AND EXISTS (
        SELECT 1 FROM "prospects" p WHERE p."id" = r."prospect_id" AND p."stage"::text = ANY(${closed}::text[]))`;
    const b = await tx.$executeRaw`
      UPDATE "wa_sequence_runs" r SET "state" = 'STOPPED', "stop_reason" = 'CONSENT_WITHDRAWN', "ended_at" = ${now}, "leased_until" = NULL
      WHERE r."state" = 'ACTIVE' AND EXISTS (
        SELECT 1 FROM "wa_conversations" c JOIN "wa_contacts" ct ON ct."id" = c."contact_id" AND ct."legal_entity_id" = c."legal_entity_id"
        JOIN "prospect_phones" pp ON pp."legal_entity_id" = c."legal_entity_id" AND pp."e164" = '+' || ct."phone"
        WHERE c."id" = r."conversation_id" AND pp."withdrawn_at" IS NOT NULL)`;
    // A nudge is moot once the person answered (the flow stamped the state later than the run began) or the flow finished.
    const c = await tx.$executeRaw`
      UPDATE "wa_sequence_runs" r SET "state" = 'DONE', "stop_reason" = 'ANSWERED', "ended_at" = ${now}, "leased_until" = NULL
      WHERE r."state" = 'ACTIVE' AND r."sequence" = 'NUDGE' AND EXISTS (
        SELECT 1 FROM "wa_sales_state" s WHERE s."conversation_id" = r."conversation_id" AND (s."updated_at" > r."anchor_at" OR s."prospect_id" IS NOT NULL))`;
    return a + b + c;
  });
}

/**
 * Starts the runs that are owed, once per chat and sequence for the chat's lifetime (so REENGAGE is at most 2 messages per
 * prospect, and a person who finished a sequence is not walked through it again). Only chats the person began (a row in
 * wa_conversations, with their Lanjut): a form or Lead Ads lead that never wrote has none, so is never messaged. A sequence
 * with no live cap row starts nothing. A sequence whose last message would already be stale (FOLLOWUP 8 days, PROPOSAL 6
 * days after the anchor) is not started late.
 */
async function startRuns(d: Deps, now: Date): Promise<number> {
  const entity = d.cfg.legalEntityId;
  const closed = [...CLOSED_STAGES] as string[];
  const first = (sequence: WaSequence) => SEQUENCES[sequence].offsetsMs[0]! / 1000;
  const capped = (sequence: WaSequence) =>
    Prisma.sql`EXISTS (SELECT 1 FROM "wa_sequence_caps" k WHERE k."line" = 'SALES' AND k."sequence" = ${sequence}::"WaSequence" AND NOT k."paused" AND k."monthly_messages" > 0)
      AND NOT EXISTS (SELECT 1 FROM "wa_sequence_runs" r WHERE r."conversation_id" = c."id" AND r."sequence" = ${sequence}::"WaSequence")`;
  // A chat with a prospect behind it: the pointer SA-2 keeps, else the prospect that owns the number.
  const chats = Prisma.sql`
    FROM "wa_conversations" c
    JOIN "wa_contacts" ct ON ct."id" = c."contact_id" AND ct."legal_entity_id" = c."legal_entity_id"
    JOIN "wa_sales_state" s ON s."conversation_id" = c."id" AND s."consent_data_at" IS NOT NULL
    JOIN "prospects" pr ON pr."id" = coalesce(s."prospect_id", (SELECT pp."prospect_id" FROM "prospect_phones" pp WHERE pp."legal_entity_id" = c."legal_entity_id" AND pp."e164" = '+' || ct."phone" LIMIT 1))`;
  const lastInbound = Prisma.sql`(c."window_until" - interval '24 hours')`;
  // onePerProspect: of a prospect's chats that qualify in one statement, only the newest gets the run (the NOT EXISTS of
  // REENGAGE reads one snapshot, so it cannot see a sibling chat's row inserted by the same statement).
  const insert = (tx: Tx, sequence: WaSequence, anchor: Prisma.Sql, where: Prisma.Sql, onePerProspect = false) => tx.$executeRaw`
    INSERT INTO "wa_sequence_runs" ("legal_entity_id", "conversation_id", "prospect_id", "sequence", "anchor_at", "next_due_at")
    SELECT ${onePerProspect ? Prisma.sql`DISTINCT ON (pr."id")` : Prisma.empty} c."legal_entity_id", c."id", pr."id", ${sequence}::"WaSequence", ${anchor}, ${anchor} + make_interval(secs => ${first(sequence)})
    ${chats}
    WHERE c."legal_entity_id" = ${entity}::uuid AND ${where} AND ${capped(sequence)}
    ${onePerProspect ? Prisma.sql`ORDER BY pr."id", c."window_until" DESC` : Prisma.empty}
    LIMIT ${BATCH * 5}
    ON CONFLICT DO NOTHING`;
  return withLegalEntities(d.db, [entity], async (tx) => {
    let n = 0;
    // NUDGE: the questions were left unfinished 2 hours ago (Lanjut was tapped), inside the window. No prospect yet.
    n += await tx.$executeRaw`
      INSERT INTO "wa_sequence_runs" ("legal_entity_id", "conversation_id", "sequence", "anchor_at", "next_due_at")
      SELECT c."legal_entity_id", c."id", 'NUDGE'::"WaSequence", s."updated_at", s."updated_at" + make_interval(secs => ${first('NUDGE')})
      FROM "wa_conversations" c JOIN "wa_sales_state" s ON s."conversation_id" = c."id"
      WHERE c."legal_entity_id" = ${entity}::uuid AND c."state" = 'BOT' AND c."window_until" > ${now} AND s."prospect_id" IS NULL AND s."consent_data_at" IS NOT NULL
        AND s."step" IN ('NAME', 'CITY', 'CAPITAL', 'LOCATION', 'START', 'MARKETING') AND s."updated_at" <= ${new Date(now.getTime() - 2 * HOUR)}
        AND ${capped('NUDGE')}
      LIMIT ${BATCH * 5}
      ON CONFLICT DO NOTHING`;
    // FOLLOWUP: handed over, still early in the pipeline, nobody from Sales has answered.
    n += await insert(
      tx,
      'FOLLOWUP',
      lastInbound,
      Prisma.sql`pr."stage" IN ('NEW', 'CONTACTED', 'QUALIFIED') AND ${lastInbound} > ${new Date(now.getTime() - 8 * DAY)}
        AND NOT EXISTS (SELECT 1 FROM "wa_messages" m WHERE m."conversation_id" = c."id" AND m."direction" = 'OUT' AND m."sender" = 'CS')`,
    );
    // PROPOSAL: the prospectus was handed over (the active handover row says when).
    const handed = Prisma.sql`(SELECT max(h."recorded_at") FROM "prospectus_handovers" h WHERE h."prospect_id" = pr."id" AND h."status" = 'ACTIVE')`;
    n += await insert(tx, 'PROPOSAL', handed, Prisma.sql`pr."stage" = 'PRESENTATION' AND ${handed} > ${new Date(now.getTime() - 6 * DAY)}`);
    // REENGAGE: idle 30 days (the person has not written), not closed. Once per prospect, not per chat: since quiet chats
    // close by themselves (24 Dec 2026), a calon mitra who comes back writes in a new chat, which must not re-engage them again.
    n += await insert(
      tx,
      'REENGAGE',
      lastInbound,
      Prisma.sql`pr."stage"::text <> ALL(${closed}::text[]) AND ${lastInbound} <= ${new Date(now.getTime() - 30 * DAY)}
        AND NOT EXISTS (SELECT 1 FROM "wa_sequence_runs" r2 WHERE r2."prospect_id" = pr."id" AND r2."sequence" = 'REENGAGE')`,
      true,
    );
    return n;
  });
}

// ---- one run -------------------------------------------------------------------------------------

type Outcome = 'SENT' | 'WAITED' | 'ENDED';

/**
 * Works one leased run: reads the facts, asks the gate, and either ends the run, moves its due time, or queues the
 * message. The gate and the queueing sit under one advisory lock (per line and month) that is held until the run's
 * own row is updated, so a parallel tick cannot overshoot a cap or the frequency limits: the queued message commits
 * (it is counted by `sequence`) before the lock is released. The HTTP call comes after the commit (deliver).
 */
async function runOne(d: Deps, id: string, now: Date): Promise<Outcome> {
  const month = monthKey(now);
  let toDeliver: string | null = null;
  const outcome = await withLegalEntities(d.db, [d.cfg.legalEntityId], async (tx): Promise<Outcome> => {
    await lockLine(tx, 'SALES');
    const run = await tx.waSequenceRun.findUnique({
      where: { id },
      include: { conversation: { select: { id: true, windowUntil: true, contact: { select: { id: true, phone: true } }, salesState: { select: { automationPaused: true, consentDataAt: true, prospectId: true } } } } },
    });
    if (!run || run.state !== 'ACTIVE') return 'ENDED';
    const chat = run.conversation;
    const settle = async (data: Prisma.WaSequenceRunUpdateInput): Promise<void> => {
      await tx.waSequenceRun.update({ where: { id }, data: { leasedUntil: null, ...data } });
    };
    // Re-read under the lock: another tick may have sent this step and moved the due time since the lease was taken.
    if (run.nextDueAt > now) return (await settle({}), 'WAITED');
    const end = async (state: 'DONE' | 'STOPPED', reason: string): Promise<Outcome> => {
      await settle({ state, stopReason: reason, endedAt: now });
      return 'ENDED';
    };
    const wait = async (until: Date): Promise<Outcome> => {
      await settle({ nextDueAt: until });
      return 'WAITED';
    };

    const message = messageFor(run.sequence, windowOpen(chat.windowUntil, now));
    if (!message) return end('DONE', 'WINDOW_CLOSED');
    const prospectId = run.prospectId ?? chat.salesState?.prospectId ?? (await tx.prospectPhone.findFirst({ where: { e164: `+${chat.contact.phone}` }, select: { prospectId: true } }))?.prospectId ?? null;
    const [prospect, phone, ledger, history, cap, used] = await Promise.all([
      prospectId ? tx.prospect.findUnique({ where: { id: prospectId }, select: { stage: true } }) : null,
      tx.prospectPhone.findFirst({ where: { e164: `+${chat.contact.phone}`, withdrawnAt: { not: null } }, select: { id: true } }),
      ledgerOf(tx, chat.contact.phone),
      automatedHistory(tx, chat.contact.id, now),
      tx.waSequenceCap.findUnique({ where: { line_sequence: { line: 'SALES', sequence: run.sequence } }, select: { monthlyMessages: true, paused: true } }),
      sequenceUsed(tx, run.sequence, month),
    ]);
    const verdict = decide({
      now,
      marketing: isMarketing(message),
      // A Sales reply in the last 72 hours pauses every run of the chat, also one that started after the reply.
      run: { state: run.state, pausedUntil: [run.pausedUntil, await salesPauseUntil(tx, chat.id)].reduce<Date | null>((a, b) => (a && (!b || a > b) ? a : b), null) },
      automationPaused: chat.salesState?.automationPaused ?? false,
      stage: prospect?.stage ?? null,
      phoneWithdrawn: phone !== null,
      ledger,
      dataConsent: chat.salesState?.consentDataAt != null,
      sentAt: history.sentAt,
      unansweredTemplates: history.unansweredTemplates,
      cap,
      usedThisMonth: used,
    });
    if ('stop' in verdict) return end(verdict.stop === 'NO_REPLY' ? 'DONE' : 'STOPPED', verdict.stop);
    if ('wait' in verdict) return wait(verdict.wait);

    // The caller's transaction: the queued row and the step below commit together or not at all (no double send after a crash).
    const queued = await queueOutbound(d, { conversationId: chat.id, sender: 'SYSTEM', sequence: run.sequence, ...message }, tx);
    if (!queued.ok) {
      const r = queued.refusal;
      if (r === 'STOPPED' || r === 'PEER_STOP_UNKNOWN') return end('STOPPED', 'STOP');
      if (r === 'INVALID' || r === 'OFF' || r === 'NO_CONVERSATION') return end('STOPPED', `REFUSED_${r}`);
      // CAP, PAUSED (a category's own cap or kill switch), TEMPLATE_NOT_APPROVED, WINDOW_CLOSED (it closed this second): try again later.
      return wait(new Date(now.getTime() + (r === 'WINDOW_CLOSED' ? 5 * 60_000 : RETRY_MS)));
    }
    toDeliver = queued.messageId;
    const step = run.step + 1;
    const after = nextDue({ sequence: run.sequence, step, anchorAt: run.anchorAt });
    if (after === null) await settle({ step, state: 'DONE', stopReason: 'COMPLETED', endedAt: now });
    else await settle({ step, nextDueAt: after });
    return 'SENT';
  });
  if (toDeliver) await deliver(d, toDeliver).catch((error: unknown) => console.error('wa sequences: delivery failed', (error as Error)?.name));
  return outcome;
}
