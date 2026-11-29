import type { Prisma, ProspectStage, WaSequence } from '@/generated/prisma/client';
import { newestByPurpose } from '../optouts';

/**
 * SA-5: the per-contact gate of every AUTOMATED message on number 3 (decision #29, owner confirmed 29 Nov 2026).
 * Built once: the sequences (sequences.ts) call it now, AI-24c / AI-25c / AI-28 call it for theirs. `decide` is
 * pure (facts in, verdict out); the counters below read the facts. A message passes only when every rule
 * holds, and every doubt is a refusal: a missing cap row, a paused run, a revoked ledger.
 *
 * Limits per contact: at most 1 automated message in 24 hours, 3 in 7 days, 6 in 30 days (rolling, counted from
 * wa_messages.sequence, so what was queued counts the moment it is queued). Quiet hours: Monday to Saturday
 * 08:00 up to (not including) 20:00 WIB, nothing on Sunday. Instant replies to an inbound message (no `sequence`) do not count.
 */
const WIB_MS = 7 * 3_600_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const OPEN_FROM_MINUTE = 8 * 60;
export const OPEN_UNTIL_MINUTE = 20 * 60;
/** A Sales reply pauses every active run of that chat for this long. */
export const SALES_REPLY_PAUSE_MS = 72 * HOUR;
/** A run waiting on a full or missing cap, or a pause it cannot see the end of, looks again after this. */
export const RETRY_MS = 6 * HOUR;
/** The stages in which nothing automatic is sent any more (Closing is WON). */
export const CLOSED_STAGES: readonly ProspectStage[] = ['WON', 'LOST', 'ONBOARDING'];
/** The two limits that count messages per contact, in the order they are checked. */
export const LIMITS = [
  { code: 'DAY', ms: DAY, max: 1 },
  { code: 'WEEK', ms: 7 * DAY, max: 3 },
  { code: 'MONTH', ms: 30 * DAY, max: 6 },
] as const;
/** Two automated templates in a row with no reply from the person end the sequence. */
export const NO_REPLY_AFTER = 2;
export const isSequence = (v: string): v is WaSequence => v === 'NUDGE' || v === 'FOLLOWUP' || v === 'PROPOSAL' || v === 'REENGAGE';

/** Whether `at` is inside the sending hours (WIB has no daylight saving). */
export function inSendingHours(at: Date): boolean {
  const w = new Date(at.getTime() + WIB_MS);
  const minute = w.getUTCHours() * 60 + w.getUTCMinutes();
  return w.getUTCDay() !== 0 && minute >= OPEN_FROM_MINUTE && minute < OPEN_UNTIL_MINUTE;
}

/** `at` itself when it is inside the sending hours, else the next 08:00 WIB of a day that is not a Sunday. */
export function nextOpening(at: Date): Date {
  if (inSendingHours(at)) return at;
  const w = new Date(at.getTime() + WIB_MS);
  const midnight = Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate()) - WIB_MS;
  let open = midnight + OPEN_FROM_MINUTE * 60_000;
  if (open <= at.getTime()) open += DAY;
  while (new Date(open + WIB_MS).getUTCDay() === 0) open += DAY;
  return new Date(open);
}

/** When the frequency limits next let a message through (null: now). `sent` are the contact's automated messages. */
export function frequencyWait(sent: readonly Date[], now: Date, limits: readonly (typeof LIMITS)[number][] = LIMITS): { code: (typeof LIMITS)[number]['code']; until: Date } | null {
  let worst: { code: (typeof LIMITS)[number]['code']; until: Date } | null = null;
  for (const { code, ms, max } of limits) {
    const inside = sent.map((d) => d.getTime()).filter((t) => t > now.getTime() - ms).sort((a, b) => a - b);
    if (inside.length < max) continue;
    // The message that must age out for one more to fit is the (count - max + 1)th oldest.
    const until = new Date(inside[inside.length - max]! + ms);
    if (!worst || until > worst.until) worst = { code, until };
  }
  return worst;
}

export type Facts = {
  now: Date;
  /** The message about to leave is a MARKETING template (needs the person's Boleh). */
  marketing: boolean;
  run: { state: 'ACTIVE' | 'DONE' | 'STOPPED'; pausedUntil: Date | null };
  automationPaused: boolean;
  stage: ProspectStage | null;
  /** The prospect's phone row, or null when the chat has no prospect (yet). */
  phoneWithdrawn: boolean;
  /** Newest ledger row per purpose: true granted, false revoked, undefined never asked. */
  ledger: { UTILITY?: boolean; MARKETING?: boolean };
  /** The person said Lanjut (or a form consent exists): Sales may keep and use what they wrote. */
  dataConsent: boolean;
  /** Automated messages of this contact in the last 30 days. */
  sentAt: readonly Date[];
  /** Automated templates since the person last wrote. */
  unansweredTemplates: number;
  /** The sequence's cap row: null = none = nothing is sent. */
  cap: { monthlyMessages: number; paused: boolean } | null;
  usedThisMonth: number;
  /** AI-25c (D8): a billing reminder is exempt from the 3/7 d and 6/30 d limits, never from quiet hours, 1/24 h, STOP or the cap. */
  billing?: boolean;
};
export type StopReason = 'NOT_ACTIVE' | 'STOP' | 'CLOSED' | 'CONSENT_WITHDRAWN' | 'NO_OPTIN' | 'NO_CONSENT' | 'NO_REPLY';
export type WaitReason = 'NO_CAP' | 'CAP_PAUSED' | 'CAP_FULL' | 'AUTOMATION_PAUSED' | 'RUN_PAUSED' | 'QUIET_HOURS' | 'DAY' | 'WEEK' | 'MONTH';
export type Verdict = { go: true } | { go: false; stop: StopReason } | { go: false; wait: Date; why: WaitReason };

/** The one decision. Stops end a run for good; waits move its next due time. */
export function decide(f: Facts): Verdict {
  if (f.run.state !== 'ACTIVE') return { go: false, stop: 'NOT_ACTIVE' };
  if (f.ledger.UTILITY === false || f.ledger.MARKETING === false) return { go: false, stop: 'STOP' };
  if (f.stage && CLOSED_STAGES.includes(f.stage)) return { go: false, stop: 'CLOSED' };
  if (f.phoneWithdrawn) return { go: false, stop: 'CONSENT_WITHDRAWN' };
  if (!f.dataConsent) return { go: false, stop: 'NO_CONSENT' };
  // Free text in an open window needs only the data consent (the person just wrote); a marketing template needs their own Boleh.
  if (f.marketing && f.ledger.MARKETING !== true) return { go: false, stop: 'NO_OPTIN' };
  if (f.unansweredTemplates >= NO_REPLY_AFTER) return { go: false, stop: 'NO_REPLY' };
  // Every wait must clear, so the run waits until the LATEST of them: first the hard ones (cap, paused automation, the pause
  // after a reply), then the next sending hour, then the frequency limits (re-read at that time), each moving the time on.
  let at = f.now;
  let why: WaitReason | null = null;
  const push = (reason: WaitReason, until: Date) => {
    if (until > at) {
      at = until;
      why = reason;
    }
  };
  const retry = new Date(f.now.getTime() + RETRY_MS);
  if (!f.cap) push('NO_CAP', retry);
  else if (f.cap.paused) push('CAP_PAUSED', retry);
  else if (f.usedThisMonth >= f.cap.monthlyMessages) push('CAP_FULL', retry);
  if (f.automationPaused) push('AUTOMATION_PAUSED', retry);
  if (f.run.pausedUntil) push('RUN_PAUSED', f.run.pausedUntil);
  for (let i = 0; i < 3; i++) {
    push('QUIET_HOURS', nextOpening(at));
    const freq = frequencyWait(f.sentAt, at, f.billing ? LIMITS.filter((l) => l.code === 'DAY') : LIMITS);
    if (freq) push(freq.code, freq.until);
  }
  if (why) return { go: false, wait: at, why };
  return { go: true };
}

type Tx = Prisma.TransactionClient;
const COUNTED = ['QUEUED', 'SENT', 'DELIVERED', 'READ'] as const;

/** The counters: what this contact was sent automatically (any sequence, any later feature that sets `sequence`). */
export async function automatedHistory(tx: Tx, contactId: string, now: Date): Promise<{ sentAt: Date[]; unansweredTemplates: number }> {
  const since = new Date(now.getTime() - 30 * DAY);
  const rows = await tx.waMessage.findMany({
    where: { direction: 'OUT', sequence: { not: null }, status: { in: [...COUNTED] }, createdAt: { gt: since }, conversation: { contactId } },
    select: { createdAt: true, kind: true },
  });
  const contact = await tx.waContact.findUnique({ where: { id: contactId }, select: { lastInboundAt: true } });
  const heard = contact?.lastInboundAt ?? null;
  return {
    sentAt: rows.map((r) => r.createdAt),
    unansweredTemplates: rows.filter((r) => r.kind === 'TEMPLATE' && (heard === null || r.createdAt > heard)).length,
  };
}

/** Messages of one sequence counted in a month (a cancelled or failed one is not counted: its cap is given back). */
export async function sequenceUsed(tx: Tx, sequence: string, month: string): Promise<number> {
  return tx.waMessage.count({ where: { direction: 'OUT', sequence, monthKey: month, status: { in: [...COUNTED] } } });
}

/** One advisory lock per line (not per month, so a month boundary serializes too): two ticks cannot both read "one slot left" (held until the transaction ends). */
export async function lockLine(tx: Tx, line: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wa-seq:${line}`}))`;
}

/** A Sales (CS sender) message in the last 72 hours pauses every sequence of the chat, runs started after the reply included. Null: no pause. */
export async function salesPauseUntil(tx: Tx, conversationId: string): Promise<Date | null> {
  const last = await tx.$queryRaw<{ at: Date | null }[]>`SELECT max(coalesce("sent_at", "created_at")) AS "at" FROM "wa_messages" WHERE "conversation_id" = ${conversationId}::uuid AND "direction" = 'OUT' AND "sender" = 'CS' AND "status" IN ('QUEUED', 'SENT', 'DELIVERED', 'READ')`;
  const at = last[0]?.at ?? null;
  return at ? new Date(at.getTime() + SALES_REPLY_PAUSE_MS) : null;
}

/**
 * Right before the HTTP call (deliver): has anything that makes the message wrong now happened since it was queued?
 * cancel = the message must not go (the run was stopped or paused, automation paused, the sequence's kill switch);
 * defer = outside the sending hours: keep it queued and try again at that time. null = go.
 */
export async function recheck(tx: Tx, messageId: string, sequence: WaSequence, now: Date): Promise<{ cancel: 'RUN_STOPPED' | 'RUN_PAUSED' | 'AUTOMATION_PAUSED' | 'CAP_PAUSED' } | { defer: Date } | null> {
  const msg = await tx.waMessage.findUnique({ where: { id: messageId }, select: { conversationId: true, conversation: { select: { salesState: { select: { automationPaused: true } } } } } });
  if (!msg) return null;
  if (msg.conversation.salesState?.automationPaused) return { cancel: 'AUTOMATION_PAUSED' };
  const run = await tx.waSequenceRun.findFirst({ where: { conversationId: msg.conversationId, sequence }, select: { state: true, pausedUntil: true } });
  // A run that ended DONE after its last message is fine; STOPPED is not (STOP, Closing, a withdrawal or Hentikan arrived).
  if (run?.state === 'STOPPED') return { cancel: 'RUN_STOPPED' };
  if (run?.pausedUntil && run.pausedUntil > now) return { cancel: 'RUN_PAUSED' };
  const reply = await salesPauseUntil(tx, msg.conversationId);
  if (reply && reply > now) return { cancel: 'RUN_PAUSED' };
  const cap = await tx.waSequenceCap.findUnique({ where: { line_sequence: { line: 'SALES', sequence } }, select: { paused: true } });
  if (cap?.paused) return { cancel: 'CAP_PAUSED' };
  return inSendingHours(now) ? null : { defer: nextOpening(now) };
}

/**
 * Right before the HTTP call, for a message of the SALES line whose `sequence` is NOT one of the four real sequences (the quote
 * link now, invoice reminders and upsell later): no run to ask, but the same rest. cancel = STOP in the ledger as the message's
 * category needs it (a template: its own purpose; text: either), or paused automation; defer = outside the sending hours.
 */
export async function recheckOther(tx: Tx, messageId: string, now: Date): Promise<{ cancel: 'STOPPED' | 'AUTOMATION_PAUSED' } | { defer: Date } | null> {
  const msg = await tx.waMessage.findUnique({ where: { id: messageId }, select: { kind: true, category: true, conversation: { select: { contact: { select: { phone: true } }, salesState: { select: { automationPaused: true } } } } } });
  if (!msg) return null;
  const rows = await tx.waOptout.findMany({ where: { phone: msg.conversation.contact.phone }, select: { seq: true, purpose: true, granted: true } });
  const ledger = newestByPurpose(rows.map((r) => ({ seq: Number(r.seq), purpose: r.purpose, granted: r.granted })));
  const purpose = msg.kind === 'TEMPLATE' ? (msg.category === 'MARKETING' ? 'MARKETING' : 'UTILITY') : null;
  if (purpose ? ledger[purpose] === false : ledger.UTILITY === false || ledger.MARKETING === false) return { cancel: 'STOPPED' };
  if (msg.conversation.salesState?.automationPaused) return { cancel: 'AUTOMATION_PAUSED' };
  return inSendingHours(now) ? null : { defer: nextOpening(now) };
}
