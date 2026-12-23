'use server';

// AI-19b: "Saran balasan", "Draf balasan" and "Ringkas percakapan" in the CS inbox (number 2) and the Sales chat (number 3).
// Outside both isolation lists: the only code that hands a conversation to src/lib/assist/run.ts. Every action is a 404 unless
// assistReady(), checks the session, asks hydromart for the person's access AGAIN, and needs `openThread` for THAT conversation on
// THAT line's entity (CS cannot draft for a Sales chat and the reverse). A draft is stored with its placeholders, shown to the
// person who asked, and sent by nobody: "Pakai" only fills the existing reply box. The answer travels back as a code in `?ai=`.
import { notFound, redirect } from 'next/navigation';

import type { Audience } from '@/lib/assist/grounding';
import { runAssist } from '@/lib/assist/run';
import { isQualifyValue } from '@/lib/assist/sales';
import { assistReady } from '@/lib/assist/switches';
import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { CAPITAL, OWNERSHIP, SERIOUSNESS, START_PLAN } from '@/lib/crm/labels';
import { shortId } from '@/lib/crm/pics';
import { applySuggestedField, type SuggestedField } from '@/lib/crm/service';
import { prisma } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { wibDate } from '@/lib/read/format';
import { csAccess, waOn } from '@/lib/wa/access';
import { waConfig } from '@/lib/wa/config';
import { openThread, type Who } from '@/lib/wa/cs';
import { chatFacts } from '@/lib/wa/sales/inbox';
import type { WaDeps } from '@/lib/wa/send';
import { siteUrl } from '@/site/mode';

import { liveFacts } from './draf-facts';
import { takeSlot } from './draf-limits';
import { type AssistCode, isKind } from './draf-rules';

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Door = { manager: boolean; audience: Audience; id: string; path: string; deps: WaDeps & { cfg: { ready: true; legalEntityId: string } }; who: Who; role: string };

/** The same checks as the line's own reply action: a 404 while the assist gate or the line is off, then the person's access, asked again. */
async function door(form: FormData): Promise<Door> {
  if (!assistReady()) notFound();
  const audience: Audience = text(form, 'audience') === 'SALES' ? 'SALES' : 'CS';
  const id = text(form, 'id');
  const base = audience === 'SALES' ? '/calon-mitra/wa' : '/cs';
  const path = UUID.test(id) ? `${base}/${id}` : base;
  if (!waOn(process.env, audience)) notFound();
  const session = await requireSession(path);
  const cfg = waConfig(process.env, audience);
  let who: Who;
  let role = 'SALES';
  let manager = false;
  if (audience === 'CS') {
    const access = await csAccess(session.token);
    if (access.kind !== 'ok' || !access.reply) redirect(`${path}?ai=NOT_ALLOWED`);
    who = { id: access.accountId, name: access.name, reply: access.reply, manage: access.manage };
    role = access.role;
    manager = access.manage;
  } else {
    const access = await crmAccess(session.token);
    if (access.kind !== 'full') redirect(`${path}?ai=NOT_ALLOWED`);
    if (cfg.ready && !access.legalEntities.some((e) => e.id === cfg.legalEntityId)) redirect(`${path}?ai=NOT_ALLOWED`);
    who = { id: session.sub, name: `Sales ${shortId(session.sub)}`, reply: true, manage: false };
    manager = access.settings;
  }
  if (!cfg.ready) redirect(`${path}?ai=NOT_READY`);
  if (!UUID.test(id)) redirect(`${path}?ai=NOT_FOUND`);
  return { manager, audience, id, path, deps: { db: prisma, cfg }, who, role };
}

const back = (path: string, code: AssistCode): never => redirect(`${path}?ai=${code}`);

const FIELD_NAME: Record<SuggestedField['field'], string> = { capitalRange: 'Kisaran modal', locationOwnership: 'Lokasi', startPlan: 'Rencana mulai', seriousness: 'Keseriusan' };
const LABELS: Record<SuggestedField['field'], Record<string, string>> = { capitalRange: CAPITAL, locationOwnership: OWNERSHIP, startPlan: START_PLAN, seriousness: SERIOUSNESS };

/** Only the person holding the chat, or a manager of the line, may send its text to the vendor (and accept what comes back). */
const mayAsk = (d: Door, thread: { state: string; assignedTo: string | null }) => (thread.state === 'WITH_CS' && thread.assignedTo === d.who.id) || d.manager;

type SalesInput = { flowStep: string } | { quoteTexts: string[]; quoteId: string } | Record<string, never> | { code: 'NO_PROSPECT' | 'NO_QUOTE' };
/** What the Sales-only kinds need beyond the thread: the flow step (DM), the prospect (QUALIFY), the words of the newest SENT quote (PROPOSAL), or the reason there is none. */
async function salesInput(d: Door, kind: 'QUALIFY' | 'PROPOSAL' | 'DM', prospectId: string | null): Promise<SalesInput> {
  const entityId = d.deps.cfg.legalEntityId;
  if (kind === 'DM') {
    const state = await withLegalEntities(prisma, [entityId], (tx) => tx.waSalesState.findUnique({ where: { conversationId: d.id }, select: { step: true } }));
    return { flowStep: state?.step ?? 'NEW' };
  }
  if (!prospectId) return { code: 'NO_PROSPECT' };
  if (kind === 'QUALIFY') return {};
  const quote = await withLegalEntities(prisma, [entityId], (tx) => tx.quote.findFirst({ where: { prospectId, status: 'SENT' }, orderBy: { sentAt: 'desc' }, select: { id: true, snapshot: true } }));
  // The frozen snapshot's claim words only (never the note): the figures in them become slots in the door.
  const items = Array.isArray(quote?.snapshot) ? (quote.snapshot as { type?: string; text?: string }[]) : [];
  const quoteTexts = items.filter((i) => (i.type === 'CLAIM' || i.type === 'FIGURE') && typeof i.text === 'string').map((i) => i.text!);
  return quote && quoteTexts.length > 0 ? { quoteTexts, quoteId: quote.id } : { code: 'NO_QUOTE' };
}

/** Ask for a draft: FAQ (both lines), SUMMARY, and for Sales REPLY, QUALIFY (saran isian), DM and PROPOSAL (ringkasan pengantar). */
export async function assistAction(form: FormData) {
  const d = await door(form);
  const kind = text(form, 'kind');
  if (!isKind(kind) || (kind !== 'FAQ' && kind !== 'SUMMARY' && d.audience !== 'SALES')) return back(d.path, 'BAD_INPUT');
  const entityId = d.deps.cfg.legalEntityId;
  // The caller must pass openThread for this conversation, on this line's entity: a chat of the other line is not found.
  const thread = await openThread(d.deps, d.who, d.id);
  if (!thread) return back(d.path, 'NOT_FOUND');
  // Only the person holding the chat, or a manager of the line, may send its text to the vendor.
  if (!mayAsk(d, thread)) return back(d.path, 'NOT_ALLOWED');
  // AI-27: what the Sales-only kinds need is looked for BEFORE a slot is taken, so a missing prospect or quote costs nothing.
  const facts = d.audience === 'SALES' ? await chatFacts(d.deps, d.id) : null;
  const sales = kind === 'QUALIFY' || kind === 'PROPOSAL' || kind === 'DM' ? await salesInput(d, kind, facts?.prospectId ?? null) : null;
  if (sales && 'code' in sales) return back(d.path, sales.code);
  const now = Date.now();
  // Every attempt is recorded before the vendor call and counted, failed ones included (draf-limits.ts).
  const slot = await takeSlot(prisma, { entityId, personId: d.who.id, conversationId: d.id, kind, now });
  if ('limit' in slot) return back(d.path, slot.limit);
  const attempt = slot.attemptId;
  const settle = (outcome: string) => withLegalEntities(prisma, [entityId], (tx) => tx.assistAttempt.update({ where: { id: attempt }, data: { outcome } }));

  const today = wibDate(now);
  const claims = await liveFacts(today);
  const site = siteUrl();
  const result = await runAssist(prisma, {
    audience: d.audience,
    kind,
    thread: thread.messages
      // AI-1: number 2's order taps and shared pins (`ord:`, `loc:`) are not conversation: left out.
      .filter((m) => m.sender !== 'SYSTEM' && (m.kind === 'TEXT' || (m.kind === 'INTERACTIVE' && m.body !== null && !/^(ord|loc):/.test(m.body))))
      .map((m) => ({ from: m.sender === 'CUSTOMER' ? ('CUSTOMER' as const) : ('STAFF' as const), text: m.body, id: m.id })),
    claims,
    names: [thread.profileName, facts?.prospectName, d.who.name],
    today,
    entityId,
    actor: { id: d.who.id, role: d.role },
    siteHosts: site ? [new URL(site).host] : [],
    ...(sales ?? {}),
    ...(kind === 'DM' ? { channel: 'WA3' as const } : {}),
  }).catch(async (error: unknown) => {
    await settle('ERROR');
    throw error;
  });
  if (!result.ok) {
    await settle(result.reason);
    return back(d.path, result.reason);
  }
  // A suggestion is kept as the closed value it is (checked again against the enum); the draft's own text is a fixed line of labels, nothing the model wrote.
  const suggestions = (result.suggestions ?? []).filter((s) => isQualifyValue(s.field, s.value));
  if (kind === 'QUALIFY' && suggestions.length === 0) {
    await settle('NO_SOURCE');
    return back(d.path, 'NO_SOURCE');
  }
  await withLegalEntities(prisma, [entityId], (tx) =>
    tx.assistDraft.create({
      data: {
        conversationId: d.id,
        legalEntityId: entityId,
        kind: kind === 'DM' ? 'REPLY' : kind,
        channel: d.audience === 'SALES' ? 'WA3' : 'WA2',
        body: kind === 'QUALIFY' ? suggestions.map((s) => `${FIELD_NAME[s.field]}: ${LABELS[s.field][s.value]}`).join('\n') : result.text,
        citedClaimIds: result.citedClaimIds,
        model: result.model,
        requestedBy: d.who.id,
        ...(sales && 'quoteId' in sales ? { quoteId: sales.quoteId } : {}),
        ...(kind === 'QUALIFY' ? { suggestions: { create: suggestions.map((s) => ({ legalEntityId: entityId, field: s.field, value: s.value, evidenceMessageId: s.evidenceMessageId })) } } : {}),
      },
    }),
  );
  await settle('DONE');
  return back(d.path, 'DONE');
}

/** "Pakai": marks the draft used and sends the person back with it in the reply box. Nothing is sent to the customer. */
export async function useDraftAction(form: FormData) {
  const d = await door(form);
  const draft = text(form, 'draft');
  if (!UUID.test(draft)) return back(d.path, 'NOT_FOUND');
  const found = await withLegalEntities(prisma, [d.deps.cfg.legalEntityId], (tx) =>
    tx.assistDraft.updateMany({
      where: { id: draft, conversationId: d.id, requestedBy: d.who.id, discardedAt: null, kind: { in: ['FAQ', 'REPLY', 'PROPOSAL'] } },
      data: { usedAt: new Date() },
    }),
  );
  return found.count === 1 ? redirect(`${d.path}?isi=${draft}`) : back(d.path, 'NOT_FOUND');
}

/** "Buang": the draft is hidden at once and deleted by the next retention run. */
export async function discardDraftAction(form: FormData) {
  const d = await door(form);
  const draft = text(form, 'draft');
  if (UUID.test(draft)) {
    await withLegalEntities(prisma, [d.deps.cfg.legalEntityId], (tx) =>
      tx.assistDraft.updateMany({ where: { id: draft, conversationId: d.id, requestedBy: d.who.id, discardedAt: null }, data: { discardedAt: new Date() } }),
    );
  }
  return redirect(d.path);
}

/** "Terima": one suggested field, written through the existing prospect path as the person, history "diisi dari saran AI". Never the score or the stage. */
export async function acceptSuggestionAction(form: FormData) {
  const d = await door(form);
  if (d.audience !== 'SALES') return back(d.path, 'BAD_INPUT');
  const id = text(form, 'suggestion');
  if (!UUID.test(id)) return back(d.path, 'NOT_FOUND');
  const entityId = d.deps.cfg.legalEntityId;
  const thread = await openThread(d.deps, d.who, d.id);
  if (!thread) return back(d.path, 'NOT_FOUND');
  if (!mayAsk(d, thread)) return back(d.path, 'NOT_ALLOWED');
  const found = await withLegalEntities(prisma, [entityId], (tx) =>
    tx.assistSuggestion.findFirst({ where: { id, draft: { conversationId: d.id, requestedBy: d.who.id, discardedAt: null, kind: 'QUALIFY' } }, select: { field: true, value: true, draftId: true } }),
  );
  // A value the Prisma enum no longer has is never written.
  if (!found || !isQualifyValue(found.field, found.value)) return back(d.path, 'NOT_FOUND');
  const prospectId = (await chatFacts(d.deps, d.id))?.prospectId;
  if (!prospectId) return back(d.path, 'NO_PROSPECT');
  const done = await applySuggestedField({ db: prisma, legalEntityIds: [entityId], actor: d.who.id }, prospectId, found as unknown as SuggestedField);
  if (!done.ok) return back(d.path, done.error === 'PROSPECT_CLOSED' ? 'PROSPECT_CLOSED' : 'NOT_FOUND');
  // Taken: it cannot be accepted twice, and the card goes when its last suggestion does.
  await withLegalEntities(prisma, [entityId], async (tx) => {
    await tx.assistSuggestion.delete({ where: { id } });
    if ((await tx.assistSuggestion.count({ where: { draftId: found.draftId } })) === 0) await tx.assistDraft.deleteMany({ where: { id: found.draftId } });
  });
  return back(d.path, 'DONE');
}
