import type { Prisma, WaConversationState, WaSalesState } from '@/generated/prisma/client';
import { attributionOn, kodeFromText } from '@/lib/attribution/rules';
import { withdrawConsent } from '@/lib/crm/service';
import { createIntake, type IntakeVia } from '@/lib/leads/intake';
import { isQueue } from '@/lib/leads/queue';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { isAgentStopped } from '@/lib/agents/stopped';
import { mulaiPurposes, parseKeyword } from '../keywords';
import { ledgerOf, recordResume, recordStop } from '../optout-sync';
import { deliver, queueOutbound, type Outbound } from '../send';
import type { BotDeps, Claimed } from '../inbound';
import { bookingIntent, bookingOn, bookingTurn, scheduleOffer } from './booking';
import { SALES_CONSENT_SOURCE, SALES_CONSENT_VERSION, SALES_COPY as C } from './copy';
import { stopRuns } from './sequences';
import { salesStep, type Answers, type Out, type SalesAction, type SalesState, type Step } from './flow';

/**
 * SA-2: what happens to one inbound message on number 3 (the Sales line). Same skeleton as number 2's
 * `processInbound` (lease, STOP/MULAI first, hourly limit on bot lines, every line out through
 * queueOutbound), then the fixed flow of flow.ts instead of the CS menu. No LLM. The STOP ledger is
 * local: its rows are born pushed and nothing syncs with number 1.
 *
 * At-least-once windows, accepted as on number 2: a crash after the reply is queued but before the
 * message counts as answered re-runs the message; `last_ref` keeps the flow from applying it twice,
 * and a confirmation or question may be lost or sent once more (the hourly limit bounds it).
 */
const HOUR = 3_600_000;
const BOT_REPLIES_PER_HOUR = 20;
/** Stands in for the person when STOP withdraws a prospect's phone consent (history shows it as the actor). */
export const SALES_SYSTEM_ACTOR = '00000000-0000-4000-8000-000000000023';
const STEPS: readonly string[] = ['NEW', 'GREET', 'NAME', 'CITY', 'CAPITAL', 'LOCATION', 'START', 'MARKETING', 'DONE', 'HANDOFF'];

type Tx = Prisma.TransactionClient;
type Conv = { id: string; state: WaConversationState; contactId: string; contact: { phone: string } };

const scopeOf = (deps: BotDeps) => <T>(work: (tx: Tx) => Promise<T>): Promise<T> => withLegalEntities(deps.db, [entityOf(deps)], work);
const entityOf = (deps: BotDeps): string => (deps.cfg.ready ? deps.cfg.legalEntityId : '');

const stateOf = (row: WaSalesState): SalesState => ({
  step: (STEPS.includes(row.step) ? row.step : 'NEW') as Step,
  strikes: row.strikes,
  updatedAt: row.updatedAt,
  answers: { name: row.name, city: row.city, capital: row.capitalRange, location: row.locationOwnership, start: row.startPlan } satisfies Answers,
  consentAt: row.consentDataAt,
});

const asOutbound = (conversationId: string, out: Out): Outbound => ({ conversationId, sender: 'BOT', ...(out.kind === 'TEXT' ? { kind: 'TEXT', text: out.text } : { kind: 'INTERACTIVE', interactive: out.interactive }) });
const text = (t: string): Out => ({ kind: 'TEXT', text: t });

export async function processSales(deps: BotDeps, claimed: Claimed, conv: Conv, now: Date): Promise<'DONE' | 'SKIPPED'> {
  const { cfg } = deps;
  if (!cfg.ready) return 'SKIPPED';
  const entity = cfg.legalEntityId;
  const scope = scopeOf(deps);
  const phone = conv.contact.phone;
  const ref = claimed.meta_message_id ?? claimed.id;
  const typed = claimed.kind === 'TEXT' ? (claimed.body ?? '') : null;
  const replyId = claimed.kind === 'INTERACTIVE' ? claimed.body : null;
  const hourAgo = new Date(now.getTime() - HOUR);
  const botLines = (body?: string) =>
    scope((tx) => tx.waMessage.count({ where: { direction: 'OUT', sender: 'BOT', createdAt: { gte: hourAgo }, ...(body ? { conversationId: conv.id, body } : { status: { not: 'CANCELLED' }, conversation: { contactId: conv.contactId } }) } }));
  const over = (await botLines()) >= BOT_REPLIES_PER_HOUR;

  let outs: Out[] = [];
  let acted: SalesAction = { type: 'NONE' };
  let stepped = false;
  const keyword = typed === null ? null : parseKeyword(typed);

  if (keyword === 'STOP') {
    // STOP wins everything: both purposes revoked and queued templates cancelled in one transaction, then the phone's consent withdrawn.
    // A chat with no prospect yet also forgets what it held (answers, both consents), in the same transaction: a STOP mid-flow must leave no name behind.
    await scope(async (tx) => {
      await recordStop(tx, entity, phone, ref, now, 'SALES');
      // SA-5: STOP ends every automatic sequence of the chat, in the same transaction as the ledger rows.
      await stopRuns(tx, conv.id, 'STOP', now);
      await tx.waSalesState.updateMany({
        where: { conversationId: conv.id, prospectId: null },
        data: { step: 'NEW', strikes: 0, name: null, city: null, capitalRange: null, locationOwnership: null, startPlan: null, consentDataAt: null, consentMarketingAt: null, lastRef: null, updatedAt: now },
      });
    });
    await withdrawProspectConsent(deps, phone, now);
    outs = [text(C.stopped)];
    stepped = true;
  } else if (keyword === 'MULAI') {
    // Only a number that stopped can resume; otherwise MULAI is just text for the flow below.
    // MARKETING comes back only for a person who once said Boleh: typing MULAI after STOP must not create an opt-in they never gave.
    const resumed = await scope(async (tx) => {
      const askedYes = (await tx.waOptout.count({ where: { phone, purpose: 'MARKETING', granted: true, source: 'BUTTON' } })) > 0;
      return recordResume(tx, entity, phone, ref, now, mulaiPurposes(await ledgerOf(tx, phone)).filter((p) => p !== 'MARKETING' || askedYes), 'SALES');
    });
    if (resumed) {
      outs = [text(C.resumed)];
      stepped = true;
    }
  }

  if (!stepped) {
    // SA-6: JADWAL / BATAL and the slot buttons, also in a chat Sales holds (when booking is on and the person has a prospect).
    const asked = !over && claimed.kind !== 'UNSUPPORTED' && bookingOn() ? bookingIntent(typed, replyId) : null;
    // Penjadwal stopped by a person (/tim-ai): no slot is offered or taken, but a booking can still be cancelled.
    const intent = asked !== null && asked.type !== 'CANCEL' && (await isAgentStopped(deps.db, 'penjadwal')) ? null : asked;
    const booked = intent ? await bookingTurn(deps, conv, intent, now) : null;
    if (booked) {
      outs = booked;
      stepped = true;
    } else if (conv.state !== 'BOT') {
      // Sales holds the chat (or waits for it): the bot says nothing.
    } else if (claimed.kind === 'UNSUPPORTED') {
      if ((await botLines(C.unsupported)) === 0) outs = [text(C.unsupported)];
    } else if (over) {
      if ((await botLines(C.tooMany)) === 0) outs = [text(C.tooMany)];
    } else {
      const done = await advance(deps, conv, { text: typed, replyId }, ref, now);
      outs = done?.replies ?? [];
      acted = done?.action ?? { type: 'NONE' };
    }
  }
  // The limit covers every bot line; STOP and MULAI always wrote their ledger rows above. Only the single "too many" line may pass it.
  if (over && !(outs.length === 1 && outs[0]!.kind === 'TEXT' && outs[0]!.text === C.tooMany)) outs = [];

  // SA-6: once the data is handed over, the person may book a talk right away.
  if (acted.type === 'FINISH' && bookingOn() && !over && !(await isAgentStopped(deps.db, 'penjadwal'))) outs = [...outs, scheduleOffer()];
  if (acted.type === 'HANDOFF') await handoff(deps, conv.id, now);
  // A lead that finished (this message, or one a crash left unfinished) becomes a prospect before the reply goes.
  if (acted.type !== 'HANDOFF' && !stepped && conv.state === 'BOT') await finishProspect(deps, conv.id, now);

  // The replies are queued (durable) before the message counts as answered; the HTTP call is the sweep's to finish if it fails here.
  const queued: string[] = [];
  for (const out of outs) {
    const q = await queueOutbound(deps, asOutbound(conv.id, out));
    if (q.ok) queued.push(q.messageId);
  }
  await scope((tx) => tx.waMessage.update({ where: { id: claimed.id }, data: { processedAt: now } }));
  for (const id of queued) await deliver(deps, id).catch((error: unknown) => console.error('wa sales: delivery failed', (error as Error)?.name));
  return 'DONE';
}

/** One step of the flow, under a row lock so two messages of one person are applied one after the other. Null when this message was applied already. */
async function advance(deps: BotDeps, conv: Conv, input: { text: string | null; replyId: string | null }, ref: string, now: Date) {
  const entity = entityOf(deps);
  return scopeOf(deps)(async (tx) => {
    await tx.waSalesState.upsert({ where: { conversationId: conv.id }, create: { conversationId: conv.id, legalEntityId: entity }, update: {} });
    await tx.$queryRaw`SELECT 1 FROM "wa_sales_state" WHERE "conversation_id" = ${conv.id}::uuid FOR UPDATE`;
    const row = await tx.waSalesState.findUniqueOrThrow({ where: { conversationId: conv.id } });
    if (row.lastRef === ref) return null;
    const result = salesStep(stateOf(row), input, now);
    // AI-17: a `Kode:` tag in the very first message (a campaign or a referral code), kept until the prospect exists.
    const kode = row.step === 'NEW' && attributionOn() ? kodeFromText(input.text) : null;
    const a = result.next.answers;
    const marketing = result.action.type === 'FINISH' && result.action.marketing;
    await tx.waSalesState.update({
      where: { conversationId: conv.id },
      data: {
        step: result.next.step,
        strikes: result.next.strikes,
        name: a.name,
        city: a.city,
        capitalRange: a.capital,
        locationOwnership: a.location,
        startPlan: a.start,
        consentDataAt: result.next.consentAt,
        ...(marketing ? { consentMarketingAt: now } : {}),
        lastRef: ref,
        ...(kode ? { srcCode: kode } : {}),
        updatedAt: now,
      },
    });
    // The Boleh tap is the marketing opt-in: a ledger row of its own, born pushed (number 3's list never leaves this database).
    if (marketing) {
      const phone = conv.contact.phone;
      await tx.waOptout.createMany({
        // source BUTTON is only ever this Boleh tap (STOP and MULAI write KEYWORD): MULAI's askedYes matches on it.
        // SA-5: for a repeat phone (a prospect that already existed) this ledger row is the only record of Boleh,
        // prospect_phones is never edited. Sequences must gate on the ledger, not on prospect_phones.consent.
        data: [{ legalEntityId: entity, phone, purpose: 'MARKETING', granted: true, source: 'BUTTON', sourceRef: `${ref}:MARKETING`, recordedAt: now, pushedAt: now }],
        skipDuplicates: true,
      });
    }
    return result;
  });
}

/** STOP: the phone's consent on its prospect (when it has one in this entity) is withdrawn, once, under the system actor. */
async function withdrawProspectConsent(deps: BotDeps, phone: string, now: Date): Promise<void> {
  const entity = entityOf(deps);
  const found = await scopeOf(deps)((tx) => tx.prospectPhone.findFirst({ where: { e164: `+${phone}`, consent: true, withdrawnAt: null }, select: { id: true } }));
  if (found) await withdrawConsent({ db: deps.db, legalEntityIds: [entity], actor: SALES_SYSTEM_ACTOR, now }, found.id);
}

/** Too little to make a prospect (no name or city yet): the chat goes to Sales as it is. */
async function handoff(deps: BotDeps, conversationId: string, now: Date): Promise<void> {
  await scopeOf(deps)((tx) => tx.waConversation.updateMany({ where: { id: conversationId, state: 'BOT' }, data: { state: 'WAITING_CS', handoffAt: now } }));
}

/**
 * The end of the flow: the prospect, through the AI-14 intake and queue ("Ambil"), source WA_NUMBER_3.
 * Idempotent: it does nothing unless the state is DONE with no prospect yet, so the message that
 * finished, a re-run after a crash and the sweep can all call it. A phone that already belongs to a
 * prospect (form, earlier chat) is linked, never edited, and the chat goes to that prospect's PIC.
 */
export async function finishProspect(deps: BotDeps, conversationId: string, now: Date): Promise<string | null> {
  const { cfg } = deps;
  if (!cfg.ready) return null;
  const scope = scopeOf(deps);
  const row = await scope((tx) => tx.waSalesState.findUnique({ where: { conversationId }, include: { conversation: { select: { contact: { select: { phone: true } } } } } }));
  if (!row || row.step !== 'DONE' || row.prospectId || !row.consentDataAt || !row.name || !row.city) return null;
  // A STOP after the flow ended (before the sweep got here) wins: no prospect, no phone consent.
  const ledger = await scope((tx) => ledgerOf(tx, row.conversation.contact.phone));
  if (ledger.UTILITY === false || ledger.MARKETING === false) return null;
  const marketing = row.consentMarketingAt !== null;
  const via: IntakeVia = {
    source: 'WA_NUMBER_3',
    // Phone consent for later messages only when the person said Boleh; Lanjut alone covers being answered by Sales.
    consent: marketing ? { source: SALES_CONSENT_SOURCE, version: SALES_CONSENT_VERSION } : null,
    formConsentVersion: SALES_CONSENT_VERSION,
    formConsentAt: row.consentDataAt,
    createNote: 'WhatsApp nomor 3',
    repeatNote: 'chat WhatsApp nomor 3',
    ...(attributionOn() ? { attribution: { channel: 'WHATSAPP' as const, srcCode: row.srcCode } } : {}),
  };
  const result = await createIntake(
    deps.db,
    cfg.legalEntityId,
    {
      fullName: row.name,
      phone: `+${row.conversation.contact.phone}`,
      city: row.city,
      province: '',
      capitalRange: row.capitalRange ?? 'UNKNOWN',
      locationOwnership: row.locationOwnership ?? 'UNKNOWN',
      startPlan: row.startPlan ?? 'UNDECIDED',
      src: null,
    },
    now,
    via,
  );
  const pic = result.status === 'repeat' ? (await scope((tx) => tx.prospect.findUnique({ where: { id: result.prospectId }, select: { picAccountId: true } })))?.picAccountId : null;
  await scope(async (tx) => {
    // Only the pointer stays: the answers now live in the prospect.
    await tx.waSalesState.update({
      where: { conversationId },
      data: { prospectId: result.prospectId, name: null, city: null, capitalRange: null, locationOwnership: null, startPlan: null, ...(attributionOn() ? { srcCode: null } : {}), updatedAt: now },
    });
    await tx.waConversation.updateMany({
      where: { id: conversationId, state: 'BOT' },
      data: { state: 'WAITING_CS', handoffAt: now, ...(pic && !isQueue(pic) ? { assignedTo: pic } : {}) },
    });
  });
  return result.prospectId;
}

/** The sweep: states that finished but whose prospect a crash or a refusal left unmade (older than a minute, so the live path is not raced). */
export async function finishDue(deps: BotDeps, limit = 20): Promise<number> {
  const { cfg } = deps;
  if (!cfg.ready) return 0;
  const now = deps.now?.() ?? new Date();
  // Claiming bumps updated_at, so a row whose intake keeps failing is tried once a minute and never holds up the ones behind it.
  const ids = await scopeOf(deps)((tx) =>
    tx.$queryRaw<{ conversation_id: string }[]>`
      UPDATE "wa_sales_state" SET "updated_at" = now()
      WHERE "conversation_id" IN (
        SELECT "conversation_id" FROM "wa_sales_state"
        WHERE "step" = 'DONE' AND "prospect_id" IS NULL AND "consent_data_at" IS NOT NULL AND "updated_at" < now() - interval '60 seconds'
        ORDER BY "updated_at" LIMIT ${limit})
      RETURNING "conversation_id"`,
  );
  for (const { conversation_id } of ids) await finishProspect(deps, conversation_id, now).catch((error: unknown) => console.error('wa sales: finish failed', (error as Error)?.name));
  return ids.length;
}

/** The sweep: an answer set with no prospect after 30 days is deleted (it held a name and a city with nothing behind it). Returns how many. */
export async function purgeAbandoned(deps: BotDeps): Promise<number> {
  if (!deps.cfg.ready) return 0;
  // A DONE one that never became a prospect (the intake kept failing) hands the chat to Sales as it is, like the HANDOFF path, then goes too.
  return scopeOf(deps)(async (tx) => {
    await tx.$executeRaw`
      UPDATE "wa_conversations" SET "state" = 'WAITING_CS', "handoff_at" = now()
      WHERE "state" = 'BOT' AND "id" IN (SELECT "conversation_id" FROM "wa_sales_state" WHERE "prospect_id" IS NULL AND "step" = 'DONE' AND "updated_at" < now() - interval '30 days')`;
    return tx.$executeRaw`DELETE FROM "wa_sales_state" WHERE "prospect_id" IS NULL AND "updated_at" < now() - interval '30 days'`;
  });
}
