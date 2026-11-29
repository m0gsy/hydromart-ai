// AI-25c: WhatsApp reminders for the unpaid invoice of a calon mitra (D-3, D, D+3, D+7), on number 3 as the UTILITY template
// `sales_pengingat_tagihan`, run once a day (Mon-Sat) by n8n through POST /api/internal/n8n/doc-reminders. The one per-contact gate
// (src/lib/wa/sales/gate.ts) decides every message; a billing reminder only differs by `billing: true` (no 3/7 d and 6/30 d limits, D8).
// Each kind is written once in doc_reminders (UNIQUE source + ref + kind) under the SALES line's advisory lock, in the same transaction
// as the queued message, so two runs at once send once. The invoice, the prospect and the ledger are read again inside that transaction
// (PAID, VOID, STOP, a withdrawn number, a LOST stage all stop it). A wait (quiet hours, 1/24 h, a full cap) writes nothing: the next day's
// run tries again while the kind is still inside its catch-up window, then the kind is written MISSED. Never an LLM, no penalty wording.
import type { PrismaClient } from '@/generated/prisma/client';
import { lockProspect } from '@/lib/crm/service';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, longDate, wibDate } from '@/lib/read/format';
import { ledgerOf } from '@/lib/wa/optout-sync';
import { automatedHistory, decide, lockLine, salesPauseUntil } from '@/lib/wa/sales/gate';
import { deliver, queueOutbound, type WaDeps } from '@/lib/wa/send';

import { docsConfig } from './config';
import { idr } from './invoice-rules';
import { flagsOf, isSunday, planKinds, reasonOfStop, type Planned, type Reason, type ReminderFlag } from './reminder-rules';

export const REMINDER_SEQUENCE = 'INVOICE_REMINDER';
const TEMPLATE = 'sales_pengingat_tagihan';
const BATCH = 200;
type Env = Record<string, string | undefined>;
export type Status = 'SENT' | 'SKIPPED' | 'FAILED';

export type Counts = { day: string; planned: number; sent: number; skipped: number; missed: number; waited: number; errors: number; failed: number };
export const zero = (day: string): Counts => ({ day, planned: 0, sent: 0, skipped: 0, missed: 0, waited: 0, errors: 0, failed: 0 });

/** The one run. null = off (the switch, or number 3 not ready): nothing planned, no row written, no message. Counts only, no names or numbers. */
export async function runInvoiceReminders(d: WaDeps, env: Env = process.env): Promise<Counts | null> {
  if (!docsConfig(env).invoiceReminders || !d.cfg.ready || d.cfg.line !== 'SALES') return null;
  const now = d.now?.() ?? new Date();
  const today = wibDate(now);
  const counts = zero(today);
  if (isSunday(today)) return counts;
  const entity = d.cfg.legalEntityId;
  let ids: string[];
  try {
    // Issued, unpaid, from D-3 on, and not yet through the last kind.
    const rows = await withLegalEntities(d.db, [entity], (tx) =>
      tx.$queryRaw<{ id: string }[]>`
        SELECT i."id" FROM "invoices" i
        WHERE i."status" = 'ISSUED' AND i."due_on" IS NOT NULL AND i."due_on" <= ${addDays(today, 3)}
          AND NOT EXISTS (SELECT 1 FROM "doc_reminders" r WHERE r."source" = 'INVOICE' AND r."ref_id" = i."id" AND r."kind" = 'LATE7')
        ORDER BY i."due_on", i."id" LIMIT ${BATCH}`,
    );
    ids = rows.map((r) => r.id);
  } catch (error) {
    console.error('invoice reminders: the list failed', (error as Error)?.name);
    return { ...counts, failed: 1 };
  }
  for (const id of ids) {
    const toDeliver: string[] = [];
    // A failed invoice rolls back whole (nothing queued, nothing written) and is tried again by the next run; its counts are not kept.
    const mine = zero(today);
    try {
      await withLegalEntities(d.db, [entity], (tx) => one(d, entity, tx, id, today, now, mine, toDeliver));
    } catch (error) {
      counts.errors += 1;
      console.error('invoice reminders: one invoice failed', (error as Error)?.name);
      continue;
    }
    for (const key of ['planned', 'sent', 'skipped', 'missed', 'waited', 'errors'] as const) counts[key] += mine[key];
    for (const m of toDeliver) await deliver(d, m).catch((error: unknown) => console.error('invoice reminders: delivery failed', (error as Error)?.name));
  }
  return counts;
}

export type Tx = Parameters<Parameters<typeof withLegalEntities>[2]>[0];

async function one(d: WaDeps, entity: string, tx: Tx, id: string, today: string, now: Date, counts: Counts, toDeliver: string[]): Promise<void> {
  await lockLine(tx, 'SALES');
  const peek = await tx.invoice.findUnique({ where: { id }, select: { prospectId: true } });
  if (!peek) return;
  // Same order as the other writers: the prospect first, then the invoice row.
  const p = await lockProspect(tx, peek.prospectId);
  await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const inv = await tx.invoice.findUnique({ where: { id }, select: { status: true, number: true, totalIdr: true, dueOn: true, issueDate: true, prospectId: true } });
  if (!inv?.dueOn) return;
  const have = new Set((await tx.docReminder.findMany({ where: { source: 'INVOICE', refId: id }, select: { kind: true } })).map((r) => r.kind));
  const owed = planKinds(inv.dueOn, today, inv.issueDate ?? '').filter((k) => !have.has(k.kind));
  if (owed.length === 0) return;
  counts.planned += owed.length;
  const write = (k: Planned, status: Status, reason: Reason | null, waMessageId: string | null = null) =>
    tx.docReminder.create({ data: { legalEntityId: entity, source: 'INVOICE', refId: id, kind: k.kind, dueDay: k.day, prospectId: inv.prospectId, status, reason, waMessageId } });
  const skip = async (k: Planned, reason: Reason) => {
    await write(k, 'SKIPPED', reason);
    counts[reason === 'MISSED' ? 'missed' : 'skipped'] += 1;
  };

  const params = [inv.number ?? '', idr(Number(inv.totalIdr)).slice(2), longDate(inv.dueOn)];
  for (const k of owed) {
    if (inv.status !== 'ISSUED') {
      await skip(k, inv.status === 'PAID' ? 'PAID' : 'VOID');
      continue;
    }
    if (k.missed) {
      await skip(k, 'MISSED');
      continue;
    }
    if (!p) {
      await skip(k, 'NO_CONTACT');
      continue;
    }
    if (p.stage === 'LOST') {
      await skip(k, 'STOPPED');
      continue;
    }
    await sendKind(d, tx, p, k, now, params, counts, toDeliver, write, skip);
  }
}

export type Prospect = NonNullable<Awaited<ReturnType<typeof lockProspect>>>;
type Write = (k: Planned, status: Status, reason: Reason | null, waMessageId?: string | null) => Promise<unknown>;

/** One kind of one document to one locked prospect: the phone, the chat, the one gate, the queued template. Shared by invoices and partner bills. */
export async function sendKind(d: WaDeps, tx: Tx, p: Prospect, k: Planned, now: Date, params: string[], counts: Counts, toDeliver: string[], write: Write, skip: (k: Planned, reason: Reason) => Promise<void>): Promise<void> {
  // The number the person consented to (a withdrawn one is no consent); the chat is the one they began (nobody is written to first).
  const phone = await tx.prospectPhone.findFirst({ where: { prospectId: p.id, consent: true, withdrawnAt: null }, orderBy: { isPrimary: 'desc' }, select: { e164: true } });
  if (!phone) {
    await skip(k, (await tx.prospectPhone.count({ where: { prospectId: p.id, withdrawnAt: { not: null } } })) > 0 ? 'NO_CONSENT' : 'NO_CONTACT');
    return;
  }
  const digits = phone.e164.replace(/^\+/, '');
  const chat = await tx.waConversation.findFirst({ where: { contact: { phone: digits } }, orderBy: { lastMessageAt: 'desc' }, select: { id: true, contact: { select: { id: true } }, salesState: { select: { automationPaused: true, consentDataAt: true } } } });
  if (!chat) {
    await skip(k, 'NO_CONTACT');
    return;
  }
  const hist = await automatedHistory(tx, chat.contact.id, now);
  const verdict = decide({
    now,
    marketing: false,
    // ponytail: no sequence cap row (the (SALES, UTILITY) wa_caps row in queueOutbound is the monthly cap) and no "two unanswered" rule: a billing reminder is a fixed schedule of at most 4 that the debtor expects.
    // A Sales reply in the last 72 h pauses it (a wait, no row; the next run retries inside the catch-up window). A MARKETING-only STOP also stops it (stricter, safe).
    // If delivery fails after commit the row stays SENT while the wa_message ends FAILED/CANCELLED (never a double send).
    run: { state: 'ACTIVE', pausedUntil: await salesPauseUntil(tx, chat.id) },
    automationPaused: chat.salesState?.automationPaused ?? false,
    // Only LOST ends a reminder (checked above): a calon mitra who signed (WON, ONBOARDING) still owes the invoice.
    stage: null,
    phoneWithdrawn: false,
    ledger: await ledgerOf(tx, digits),
    dataConsent: chat.salesState?.consentDataAt != null,
    sentAt: hist.sentAt,
    unansweredTemplates: 0,
    cap: { monthlyMessages: 1, paused: false },
    usedThisMonth: 0,
    billing: true,
  });
  if ('stop' in verdict) {
    await skip(k, reasonOfStop(verdict.stop));
    return;
  }
  if ('wait' in verdict) {
    counts.waited += 1;
    return;
  }
  const queued = await queueOutbound({ ...d, now: () => now }, { conversationId: chat.id, sender: 'SYSTEM', sequence: REMINDER_SEQUENCE, kind: 'TEMPLATE', template: TEMPLATE, params }, tx);
  if (queued.ok) {
    await write(k, 'SENT', null, queued.messageId);
    counts.sent += 1;
    toDeliver.push(queued.messageId);
  } else if (queued.refusal === 'STOPPED' || queued.refusal === 'PEER_STOP_UNKNOWN') await skip(k, 'STOPPED');
  else if (queued.refusal === 'CAP' || queued.refusal === 'PAUSED' || queued.refusal === 'TEMPLATE_NOT_APPROVED' || queued.refusal === 'WINDOW_CLOSED') counts.waited += 1;
  else {
    await write(k, 'FAILED', 'GATE');
    counts.errors += 1;
  }
}

/** What Finance sees beside each issued invoice ("Hubungi manual", "Perlu ditindak manual"), from the reminder rows. */
export async function reminderFlags(db: PrismaClient, entityIds: readonly string[], invoices: readonly { id: string; status: string }[]): Promise<Map<string, ReminderFlag[]>> {
  const issued = invoices.filter((i) => i.status === 'ISSUED').map((i) => i.id);
  const out = new Map<string, ReminderFlag[]>();
  if (issued.length === 0) return out;
  const rows = await withLegalEntities(db, entityIds, (tx) => tx.docReminder.findMany({ where: { source: 'INVOICE', refId: { in: issued } }, select: { refId: true, kind: true, reason: true, status: true } }));
  for (const id of issued) {
    const flags = flagsOf('ISSUED', rows.filter((r) => r.refId === id));
    if (flags.length) out.set(id, flags);
  }
  return out;
}

/** Retention (24 months), by the owner-run function of the migration. */
export async function purgeReminders(db: PrismaClient): Promise<number> {
  const rows = await db.$queryRaw<{ n: number }[]>`SELECT doc_reminders_purge_expired() AS n`;
  return rows[0]?.n ?? 0;
}
