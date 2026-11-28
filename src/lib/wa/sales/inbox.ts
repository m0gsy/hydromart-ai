import type { Prisma, PrismaClient, WaSequence } from '@/generated/prisma/client';
import { assignPic, takeFromQueue, type Ctx } from '@/lib/crm/service';
import { oneLine } from '@/lib/events/contract';
import { isQueue } from '@/lib/leads/queue';
import { workingMinutesBetween } from '@/lib/leads/sla';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import type { WaConfigResult } from '../config';
import { claim, replyTemplate, type Res, type Who } from '../cs';
import type { ErrorCode } from '../cs-rules';
import { ledgerOf } from '../optout-sync';
import { newestByPurpose } from '../optouts';
import type { WaDeps } from '../send';
import { templateOf, type WaTemplateName } from '../templates';
import { monthKey } from '../cap';
import { sequenceUsed } from './gate';
import { activeRuns, runLabel, SEQUENCE_KEYS, SEQUENCES, stopRuns } from './sequences';
import { SALES_ESCALATE_MINUTES, SALES_REMIND_MINUTES, slaLevel, type SalesTab, type SlaLevel } from './inbox-rules';

/**
 * SA-3: what the Sales inbox (/calon-mitra/wa) reads and writes on number 3. The conversation actions
 * (claim, release, close, reopen, reply, reveal, settings) are AI-11's cs.ts, which takes the line from the
 * config it is given; this file adds what only Sales has: the prospect behind a chat, the SLA chips, Ambil
 * that also takes the prospect from the queue, Alihkan through assignPic, and the per-chat automation pause.
 * Everything runs inside the one legal entity of number 3 (RLS). No list or count selects a message body
 * except the "Saya" preview; nothing here logs a number or a text.
 */
type Ready = WaDeps & { cfg: Extract<WaDeps['cfg'], { ready: true }> };
type Tx = Prisma.TransactionClient;
const OPEN_STATES = ['WAITING_CS', 'WITH_CS'] as const;
const PAGE = 25;
const BATCH = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (error: ErrorCode): { ok: false; error: ErrorCode } => ({ ok: false, error });
const ready = (d: WaDeps): d is Ready => d.cfg.ready;
const nowOf = (d: WaDeps) => d.now?.() ?? new Date();
const scope = <T>(d: Ready, work: (tx: Tx) => Promise<T>) => withLegalEntities(d.db, [d.cfg.legalEntityId], work);
const audit = (tx: Tx, d: Ready, who: Who, action: Prisma.WaAuditCreateInput['action'], conversationId: string | null, detail: Prisma.InputJsonObject = {}) =>
  tx.waAudit.create({ data: { legalEntityId: d.cfg.legalEntityId, actor: who.id, action, conversationId, detail } });

/** The prospect behind a chat: the pointer SA-2 keeps, else the prospect that owns the number (a form lead who wrote first). */
export async function prospectOfChat(tx: Tx, conversationId: string, phone: string): Promise<string | null> {
  const s = await tx.waSalesState.findUnique({ where: { conversationId }, select: { prospectId: true } });
  if (s?.prospectId) return s.prospectId;
  return (await tx.prospectPhone.findFirst({ where: { e164: `+${phone}` }, select: { prospectId: true } }))?.prospectId ?? null;
}

// ---- the list -----------------------------------------------------------------------------------

export type SalesRow = {
  id: string;
  phone: string;
  profileName: string | null;
  prospectId: string | null;
  prospectName: string | null;
  state: 'BOT' | 'WAITING_CS' | 'WITH_CS' | 'CLOSED';
  waitMinutes: number | null;
  level: SlaLevel | null;
  windowUntil: Date;
  unread: number;
  assignedName: string | null;
  assignedTo: string | null;
  lastMessageAt: Date;
  /// STOP: the person revoked a purpose, so no template leaves.
  stopped: boolean;
  /// Nobody from Sales has answered yet.
  unaccompanied: boolean;
  automationPaused: boolean;
  /** Only on the "Saya" tab. */
  preview: string | null;
};
export type SalesListing = { rows: SalesRow[]; next: string | null; waiting: number; oldest: number | null };

export async function listSales(d: WaDeps, who: Pick<Who, 'id'>, tab: SalesTab, after: Date | null): Promise<SalesListing | null> {
  if (!ready(d)) return null;
  const now = nowOf(d);
  return scope(d, async (tx) => {
    const where: Prisma.WaConversationWhereInput =
      tab === 'antrean' ? { state: 'WAITING_CS', assignedTo: null } : tab === 'saya' ? { state: { in: [...OPEN_STATES] }, assignedTo: who.id } : { state: { in: [...OPEN_STATES] } };
    const key = tab === 'antrean' ? 'handoffAt' : 'lastMessageAt';
    const asc = tab === 'antrean';
    const found = await tx.waConversation.findMany({
      where: after ? { AND: [where, { [key]: asc ? { gt: after } : { lt: after } }] } : where,
      orderBy: { [key]: asc ? 'asc' : 'desc' },
      take: PAGE + 1,
      select: {
        id: true, state: true, handoffAt: true, unread: true, assignedName: true, assignedTo: true, lastMessageAt: true, windowUntil: true, firstResponseAt: true,
        contact: { select: { phone: true, profileName: true } },
        salesState: { select: { prospectId: true, automationPaused: true } },
        ...(tab === 'saya' ? { messages: { orderBy: { createdAt: 'desc' as const }, take: 1, select: { body: true } } } : {}),
      },
    });
    const page = found.slice(0, PAGE);
    const last = page.at(-1);
    const prospectIds = [...new Set(page.flatMap((c) => (c.salesState?.prospectId ? [c.salesState.prospectId] : [])))];
    const [names, ledger, waiting, oldest] = await Promise.all([
      prospectIds.length ? tx.prospect.findMany({ where: { id: { in: prospectIds } }, select: { id: true, fullName: true } }) : Promise.resolve([]),
      page.length ? tx.waOptout.findMany({ where: { phone: { in: page.map((c) => c.contact.phone) } }, select: { phone: true, seq: true, purpose: true, granted: true } }) : Promise.resolve([]),
      tx.waConversation.count({ where: { state: 'WAITING_CS' } }),
      tx.waConversation.findFirst({ where: { state: 'WAITING_CS', handoffAt: { not: null } }, orderBy: { handoffAt: 'asc' }, select: { handoffAt: true } }),
    ]);
    const nameOf = new Map(names.map((p) => [p.id, p.fullName]));
    const stopped = (phone: string) => {
      const n = newestByPurpose(ledger.filter((r) => r.phone === phone).map((r) => ({ seq: Number(r.seq), purpose: r.purpose, granted: r.granted })));
      return n.UTILITY === false || n.MARKETING === false;
    };
    return {
      rows: page.map((c) => {
        const waitMinutes = c.state === 'WAITING_CS' && c.handoffAt ? workingMinutesBetween(c.handoffAt, now) : null;
        const prospectId = c.salesState?.prospectId ?? null;
        return {
          id: c.id,
          phone: c.contact.phone,
          profileName: c.contact.profileName,
          prospectId,
          prospectName: prospectId ? (nameOf.get(prospectId) ?? null) : null,
          state: c.state,
          waitMinutes,
          level: waitMinutes === null ? null : slaLevel(waitMinutes),
          windowUntil: c.windowUntil,
          unread: c.unread,
          assignedName: c.assignedName,
          assignedTo: c.assignedTo,
          lastMessageAt: c.lastMessageAt,
          stopped: stopped(c.contact.phone),
          unaccompanied: c.firstResponseAt === null,
          automationPaused: c.salesState?.automationPaused ?? false,
          preview: 'messages' in c ? ((c.messages as { body: string | null }[])[0]?.body ?? null) : null,
        };
      }),
      next: found.length > PAGE && last ? (last[key] as Date).toISOString() : null,
      waiting,
      oldest: oldest?.handoffAt ? workingMinutesBetween(oldest.handoffAt, now) : null,
    };
  });
}

/** What a person with the aggregate level may see: counts, no name, no number, no text. */
export async function salesCounts(d: WaDeps): Promise<{ waiting: number; withSales: number; late: number } | null> {
  if (!ready(d)) return null;
  const now = nowOf(d);
  return scope(d, async (tx) => {
    const [waiting, withSales, handoffs] = await Promise.all([
      tx.waConversation.count({ where: { state: 'WAITING_CS' } }),
      tx.waConversation.count({ where: { state: 'WITH_CS' } }),
      tx.waConversation.findMany({ where: { state: 'WAITING_CS', handoffAt: { not: null } }, select: { handoffAt: true }, orderBy: { handoffAt: 'asc' }, take: BATCH }),
    ]);
    return { waiting, withSales, late: handoffs.filter((h) => workingMinutesBetween(h.handoffAt as Date, now) >= SALES_REMIND_MINUTES).length };
  });
}

// ---- the prospect <-> chat link -----------------------------------------------------------------

/** The newest chat of a prospect (by the SA-2 pointer, else by its phone numbers), for the chat panel on the prospect page. */
export async function chatOfProspect(d: WaDeps, prospectId: string): Promise<string | null> {
  if (!ready(d) || !UUID.test(prospectId)) return null;
  return scope(d, async (tx) => {
    const byState = await tx.waSalesState.findFirst({ where: { prospectId }, orderBy: { conversation: { lastMessageAt: 'desc' } }, select: { conversationId: true } });
    if (byState) return byState.conversationId;
    const phones = (await tx.prospectPhone.findMany({ where: { prospectId }, select: { e164: true } })).map((p) => p.e164.replace(/^\+/, ''));
    if (phones.length === 0) return null;
    return (await tx.waConversation.findFirst({ where: { contact: { phone: { in: phones } } }, orderBy: { lastMessageAt: 'desc' }, select: { id: true } }))?.id ?? null;
  });
}

export type ChatFacts = { prospectId: string | null; prospectName: string | null; automationPaused: boolean; stopped: boolean; marketingOk: boolean; /** SA-5: the live automatic sequences ("Follow-up 2 dari 3, berikutnya ..."). */ runs: { id: string; label: string }[] };

/** What the thread page shows next to the messages: the prospect, the automation pause, STOP and the marketing opt-in. */
export async function chatFacts(d: WaDeps, id: string): Promise<ChatFacts | null> {
  if (!ready(d)) return null;
  return scope(d, async (tx) => {
    const c = await tx.waConversation.findUnique({ where: { id }, select: { contact: { select: { phone: true } }, salesState: { select: { automationPaused: true } } } });
    if (!c) return null;
    const prospectId = await prospectOfChat(tx, id, c.contact.phone);
    const runs = (await activeRuns(tx, id)).map((r) => ({ id: r.id, label: runLabel({ sequence: r.sequence, step: r.step, anchorAt: r.anchorAt, nextDueAt: r.pausedUntil && r.pausedUntil > r.nextDueAt ? r.pausedUntil : r.nextDueAt }) }));
    const [p, ledger] = await Promise.all([prospectId ? tx.prospect.findUnique({ where: { id: prospectId }, select: { fullName: true } }) : null, ledgerOf(tx, c.contact.phone)]);
    return { prospectId: p ? prospectId : null, prospectName: p?.fullName ?? null, automationPaused: c.salesState?.automationPaused ?? false, stopped: ledger.UTILITY === false || ledger.MARKETING === false, marketingOk: ledger.MARKETING === true, runs };
  });
}

// ---- the actions only Sales has ---------------------------------------------------------------------

/** Ambil: the chat and, in the same action, its prospect leave the shared queue. The chat is claimed first (of two people one wins both); if the prospect cannot follow, the chat goes back, so its holder always equals the PIC. */
export async function takeChat(d: WaDeps, ctx: Ctx, who: Who, id: string): Promise<Res> {
  const taken = await claim(d, who, id, 'CLAIM');
  if (!taken.ok || !ready(d)) return taken;
  const undo = (error: ErrorCode) =>
    scope(d, (tx) => tx.waConversation.updateMany({ where: { id, state: 'WITH_CS', assignedTo: who.id }, data: { state: 'WAITING_CS', assignedTo: null, assignedName: null } })).then(() => fail(error));
  try {
    const prospectId = await scope(d, async (tx) => {
      const c = await tx.waConversation.findUnique({ where: { id }, select: { contact: { select: { phone: true } } } });
      return c ? prospectOfChat(tx, id, c.contact.phone) : null;
    });
    if (prospectId) {
      const t = await takeFromQueue(ctx, prospectId);
      if (!t.ok && t.error !== 'ALREADY_TAKEN') return await undo('FAILED');
      if (!t.ok) {
        // The prospect already has a PIC: fine when it is this person, otherwise the chat must not stay with someone who is not the PIC.
        const pic = await scope(d, (tx) => tx.prospect.findUnique({ where: { id: prospectId }, select: { picAccountId: true } }));
        if (pic?.picAccountId !== who.id) return await undo('PIC_OTHER');
      }
    }
  } catch (error) {
    console.error('wa sales: taking the prospect failed', (error as Error)?.name);
    return undo('FAILED');
  }
  return taken;
}

/**
 * Alihkan ke PIC lain. The chat moves first with a conditional update (state and holder as they were read, so a chat that
 * changed in between moves nothing), then the prospect's PIC through assignPic (history row included); if that fails the chat
 * is put back. Passing a waiting chat gives it to the target (WITH_CS), so another person's Ambil is told TAKEN.
 */
export async function passChat(d: WaDeps, ctx: Ctx, who: Who, id: string, pic: string, picName: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.reply) return fail('NOT_ALLOWED');
  if (!UUID.test(pic) || isQueue(pic)) return fail('BAD_INPUT');
  const target = pic.toLowerCase();
  const name = picName.replace(/[ -]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
  const chat = await scope(d, async (tx) => {
    const c = await tx.waConversation.findUnique({ where: { id }, select: { state: true, assignedTo: true, assignedName: true, contact: { select: { phone: true } } } });
    return c ? { ...c, prospectId: await prospectOfChat(tx, id, c.contact.phone) } : null;
  });
  if (!chat) return fail('NOT_FOUND');
  if (!(OPEN_STATES as readonly string[]).includes(chat.state)) return fail('BAD_STATE');
  if (chat.assignedTo !== null && chat.assignedTo !== who.id && !who.manage) return fail('NOT_YOURS');
  if (!chat.prospectId) return fail('NO_PROSPECT');
  const prospectId = chat.prospectId;
  const moved = await scope(d, (tx) => tx.waConversation.updateMany({ where: { id, state: chat.state, assignedTo: chat.assignedTo }, data: { state: 'WITH_CS', assignedTo: target, assignedName: name } }));
  if (moved.count === 0) return fail('BAD_STATE');
  const putBack = (error: ErrorCode) =>
    scope(d, (tx) => tx.waConversation.updateMany({ where: { id, state: 'WITH_CS', assignedTo: target }, data: { state: chat.state, assignedTo: chat.assignedTo, assignedName: chat.assignedName } })).then(() => fail(error));
  let result: Awaited<ReturnType<typeof assignPic>>;
  try {
    result = await assignPic(ctx, prospectId, target);
  } catch (error) {
    console.error('wa sales: assignPic failed', (error as Error)?.name);
    return putBack('FAILED');
  }
  if (!result.ok) return putBack(result.error === 'NOT_FOUND' ? 'NOT_FOUND' : 'FAILED');
  await scope(d, (tx) => audit(tx, d, who, 'ASSIGN', id, { mode: 'PASS', to: target }));
  return { ok: true, done: 'PASSED' };
}

/**
 * Jeda otomatisasi: one flag on the chat's sales state. SA-5: the tick never takes a run of a paused chat, the gate checks it again
 * before every send and deliver once more right before the call, so the flag alone pauses the runs (and lifting it resumes them).
 */
export async function setAutomation(d: WaDeps, who: Who, id: string, paused: boolean): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.reply) return fail('NOT_ALLOWED');
  const now = nowOf(d);
  return scope(d, async (tx) => {
    const c = await tx.waConversation.findUnique({ where: { id }, select: { id: true } });
    if (!c) return fail('NOT_FOUND');
    await tx.waSalesState.upsert({ where: { conversationId: id }, create: { conversationId: id, legalEntityId: d.cfg.legalEntityId, automationPaused: paused }, update: { automationPaused: paused, updatedAt: now } });
    await audit(tx, d, who, paused ? 'PAUSE' : 'RESUME', id, { automation: true });
    return { ok: true, done: paused ? 'AUTOMATION_PAUSED' : 'AUTOMATION_RESUMED' } as const;
  });
}

/** Hentikan: ends the chat's live automatic runs for good (they are not started again for this chat). */
export async function stopAutomation(d: WaDeps, who: Who, id: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.reply) return fail('NOT_ALLOWED');
  const now = nowOf(d);
  return scope(d, async (tx) => {
    const c = await tx.waConversation.findUnique({ where: { id }, select: { id: true } });
    if (!c) return fail('NOT_FOUND');
    const n = await stopRuns(tx, id, 'STAFF', now);
    await audit(tx, d, who, 'PAUSE', id, { automation: true, stopped: n });
    return { ok: true, done: 'AUTOMATION_PAUSED' } as const;
  });
}

export type SequenceCapRow = { sequence: WaSequence; label: string; monthlyMessages: number; paused: boolean; used: number };

/** The per-sequence caps of number 3 for the settings card: no row shows 0 (nothing is sent), never a guessed default. */
export async function loadSequenceCaps(d: WaDeps, who: Pick<Who, 'manage'>): Promise<SequenceCapRow[] | null> {
  if (!ready(d) || !who.manage) return null;
  const month = monthKey(nowOf(d));
  return scope(d, async (tx) => {
    const caps = await tx.waSequenceCap.findMany({ where: { line: 'SALES' } });
    return Promise.all(
      SEQUENCE_KEYS.map(async (sequence) => {
        const cap = caps.find((c) => c.sequence === sequence);
        return { sequence, label: SEQUENCES[sequence].label, monthlyMessages: cap?.monthlyMessages ?? 0, paused: cap?.paused ?? false, used: await sequenceUsed(tx, sequence, month) };
      }),
    );
  });
}

/** The monthly cap of one sequence (settings access). A cap of 0 sends nothing. */
export async function setSequenceCap(d: WaDeps, who: Who, sequence: string, messages: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.manage) return fail('NOT_ALLOWED');
  const key = SEQUENCE_KEYS.find((s) => s === sequence);
  const monthlyMessages = /^\d{1,6}$/.test(messages.trim()) ? Number(messages) : null;
  if (!key || monthlyMessages === null) return fail('BAD_INPUT');
  return scope(d, async (tx) => {
    const data = { monthlyMessages, updatedBy: who.id, updatedAt: nowOf(d) };
    await tx.waSequenceCap.upsert({ where: { line_sequence: { line: 'SALES', sequence: key } }, create: { line: 'SALES', sequence: key, ...data }, update: data });
    await audit(tx, d, who, 'CAP_EDIT', null, { sequence: key, monthlyMessages });
    return { ok: true, done: 'CAP_SAVED' } as const;
  });
}

/** The kill switch of one sequence: runs keep their place and wait (no message, no lost step) until it is resumed. */
export async function setSequencePaused(d: WaDeps, who: Who, sequence: string, paused: boolean): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  if (!who.manage) return fail('NOT_ALLOWED');
  const key = SEQUENCE_KEYS.find((s) => s === sequence);
  if (!key) return fail('BAD_INPUT');
  return scope(d, async (tx) => {
    const { count } = await tx.waSequenceCap.updateMany({ where: { line: 'SALES', sequence: key }, data: { paused, updatedBy: who.id, updatedAt: nowOf(d) } });
    if (count === 0) return fail('NO_CAP');
    await audit(tx, d, who, paused ? 'PAUSE' : 'RESUME', null, { sequence: key });
    return { ok: true, done: paused ? 'PAUSED' : 'RESUMED' } as const;
  });
}

export type ApprovedTemplate = { name: WaTemplateName; text: string; category: 'UTILITY' | 'MARKETING' };

/** The SALES templates Meta approved that a person may send by hand: no parameter, and the category Meta approved is the one we declared. */
export async function approvedTemplates(d: WaDeps): Promise<ApprovedTemplate[]> {
  if (!ready(d)) return [];
  const rows = await scope(d, (tx) => tx.waTemplate.findMany({ where: { line: 'SALES', status: 'APPROVED' }, select: { name: true, category: true } }));
  const out: ApprovedTemplate[] = [];
  for (const r of rows) {
    const def = templateOf('SALES', r.name);
    if (def && def.bodyParams === 0 && def.category === r.category) out.push({ name: r.name as WaTemplateName, text: def.text, category: def.category });
  }
  return out;
}

/**
 * A template outside the window. A MARKETING one needs the person's own "Boleh" (the ledger's newest MARKETING row
 * granted): the STOP check in the send only refuses a revoke, and a person who never opted in must not get marketing.
 */
export async function sendTemplate(d: WaDeps, who: Who, id: string, requestId: string, name: string): Promise<Res> {
  if (!ready(d)) return fail('NOT_READY');
  const def = templateOf('SALES', name);
  if (!def || def.bodyParams !== 0) return fail('BAD_INPUT');
  if (def.category === 'MARKETING') {
    const ok = await scope(d, async (tx) => {
      const c = await tx.waConversation.findUnique({ where: { id }, select: { contact: { select: { phone: true } } } });
      return c ? (await ledgerOf(tx, c.contact.phone)).MARKETING === true : null;
    });
    if (ok === null) return fail('NOT_FOUND');
    if (!ok) return fail('NO_OPTIN');
  }
  return replyTemplate(d, who, id, requestId, name as WaTemplateName);
}

// ---- the SLA ------------------------------------------------------------------------------------

export type SalesSweep = { reminded: number; escalated: number };

/**
 * A chat that waited for Sales past 30 (REMIND) or 120 (ESCALATE) working minutes is marked once per level in
 * wa_sla_marks. Only a chat with a prospect raises `ai.lead_overdue` (the event and workflows of AI-14, whose
 * eventId names the prospect and the level, so the lead sweep and this one never notify twice for one level);
 * before a prospect exists the chat is in nobody's queue and nothing is overdue. Idempotent.
 */
export async function sweepSalesChats(db: PrismaClient, cfg: WaConfigResult, now: Date): Promise<SalesSweep> {
  const out: SalesSweep = { reminded: 0, escalated: 0 };
  if (!cfg.ready) return out;
  await withLegalEntities(db, [cfg.legalEntityId], async (tx) => {
    const waiting = await tx.waConversation.findMany({
      where: { state: 'WAITING_CS', handoffAt: { not: null, lte: now } },
      select: { id: true, handoffAt: true, slaMarks: { select: { level: true } }, contact: { select: { phone: true } } },
      orderBy: { handoffAt: 'asc' },
      take: BATCH,
    });
    // First to fire wins: the event id names the prospect and the level only, so the lead sweep (sweepLeads) and this one never notify twice
    // for one level, and a chat reopened later raises no second ai.lead_overdue for the same prospect and level. A chat with no prospect is
    // still marked (the marks drive the chips) but raises nothing: before a prospect exists it is in nobody's queue.
    for (const chat of waiting) {
      const waited = workingMinutesBetween(chat.handoffAt as Date, now);
      const marked = new Set(chat.slaMarks.map((m) => m.level));
      for (const [level, limit] of [['REMIND', SALES_REMIND_MINUTES], ['ESCALATE', SALES_ESCALATE_MINUTES]] as const) {
        if (waited < limit || marked.has(level)) continue;
        const { count } = await tx.waSlaMark.createMany({ data: [{ conversationId: chat.id, legalEntityId: cfg.legalEntityId, level }], skipDuplicates: true });
        if (count === 0) continue;
        if (level === 'REMIND') out.reminded += 1;
        else out.escalated += 1;
        const prospectId = await prospectOfChat(tx, chat.id, chat.contact.phone);
        const p = prospectId ? await tx.prospect.findUnique({ where: { id: prospectId }, select: { city: true, province: true, picAccountId: true } }) : null;
        if (!prospectId || !p) continue;
        await tx.hdEvent.createMany({
          data: [
            {
              eventId: `ai-lead-overdue:${prospectId}:${level}`,
              event: 'ai.lead_overdue',
              deliveryId: crypto.randomUUID(),
              occurredAt: now,
              data: { prospectId, legalEntityId: cfg.legalEntityId, level, city: oneLine(p.city), province: oneLine(p.province ?? ''), ...(isQueue(p.picAccountId) ? {} : { picAccountId: p.picAccountId }) },
              state: 'PENDING',
            },
          ],
          skipDuplicates: true,
        });
      }
    }
  });
  return out;
}
