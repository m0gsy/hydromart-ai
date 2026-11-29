'use server';

// AI-19b: "Saran balasan", "Draf balasan" and "Ringkas percakapan" in the CS inbox (number 2) and the Sales chat (number 3).
// Outside both isolation lists: the only code that hands a conversation to src/lib/assist/run.ts. Every action is a 404 unless
// assistReady(), checks the session, asks hydromart for the person's access AGAIN, and needs `openThread` for THAT conversation on
// THAT line's entity (CS cannot draft for a Sales chat and the reverse). A draft is stored with its placeholders, shown to the
// person who asked, and sent by nobody: "Pakai" only fills the existing reply box. The answer travels back as a code in `?ai=`.
import { notFound, redirect } from 'next/navigation';

import type { Audience } from '@/lib/assist/grounding';
import { runAssist } from '@/lib/assist/run';
import { assistReady } from '@/lib/assist/switches';
import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { shortId } from '@/lib/crm/pics';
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

/** Ask for a draft: FAQ (both lines), REPLY (Sales only) or SUMMARY. */
export async function assistAction(form: FormData) {
  const d = await door(form);
  const kind = text(form, 'kind');
  if (!isKind(kind) || (kind === 'REPLY' && d.audience !== 'SALES')) return back(d.path, 'BAD_INPUT');
  const entityId = d.deps.cfg.legalEntityId;
  // The caller must pass openThread for this conversation, on this line's entity: a chat of the other line is not found.
  const thread = await openThread(d.deps, d.who, d.id);
  if (!thread) return back(d.path, 'NOT_FOUND');
  // Only the person holding the chat, or a manager of the line, may send its text to the vendor.
  if (!(thread.state === 'WITH_CS' && thread.assignedTo === d.who.id) && !d.manager) return back(d.path, 'NOT_ALLOWED');
  const now = Date.now();
  // Every attempt is recorded before the vendor call and counted, failed ones included (draf-limits.ts).
  const slot = await takeSlot(prisma, { entityId, personId: d.who.id, conversationId: d.id, kind, now });
  if ('limit' in slot) return back(d.path, slot.limit);
  const attempt = slot.attemptId;
  const settle = (outcome: string) => withLegalEntities(prisma, [entityId], (tx) => tx.assistAttempt.update({ where: { id: attempt }, data: { outcome } }));

  const today = wibDate(now);
  const claims = await liveFacts(today);
  const facts = d.audience === 'SALES' ? await chatFacts(d.deps, d.id) : null;
  const site = siteUrl();
  const result = await runAssist(prisma, {
    audience: d.audience,
    kind,
    thread: thread.messages
      .filter((m) => m.sender !== 'SYSTEM' && (m.kind === 'TEXT' || (m.kind === 'INTERACTIVE' && m.body !== null)))
      .map((m) => ({ from: m.sender === 'CUSTOMER' ? ('CUSTOMER' as const) : ('STAFF' as const), text: m.body })),
    claims,
    names: [thread.profileName, facts?.prospectName, d.who.name],
    today,
    entityId,
    actor: { id: d.who.id, role: d.role },
    siteHosts: site ? [new URL(site).host] : [],
  }).catch(async (error: unknown) => {
    await settle('ERROR');
    throw error;
  });
  if (!result.ok) {
    await settle(result.reason);
    return back(d.path, result.reason);
  }
  await withLegalEntities(prisma, [entityId], (tx) =>
    tx.assistDraft.create({
      data: {
        conversationId: d.id,
        legalEntityId: entityId,
        kind,
        channel: d.audience === 'SALES' ? 'WA3' : 'WA2',
        body: result.text,
        citedClaimIds: result.citedClaimIds,
        model: result.model,
        requestedBy: d.who.id,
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
      where: { id: draft, conversationId: d.id, requestedBy: d.who.id, discardedAt: null, kind: { in: ['FAQ', 'REPLY'] } },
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
