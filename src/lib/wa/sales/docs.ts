import { history, lockProspect, type Ctx } from '@/lib/crm/service';
import { docsConfig } from '@/lib/docs/config';
import type { DocError } from '@/lib/docs/labels';
import { linkUrl } from '@/lib/docs/link';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { longDate, wibDate } from '@/lib/read/format';
import { whyNotEligible } from '@/lib/upsell/eligible';
import { ledgerOf } from '../optout-sync';
import { deliver, queueOutbound, type WaDeps } from '../send';
import { templateOf } from '../templates';
import { windowOpen } from '../window';
import { automatedHistory, decide, lockLine } from './gate';

/**
 * AI-24c: one sent quote's public link to the calon mitra's chat on number 3. A person clicks it (a human send, not a
 * sequence), but it passes the same per-contact gate as the sequences (gate.ts: quiet hours, 1/24 h, 3/7 d, 6/30 d, STOP,
 * closed stage, withdrawn phone, data consent, and the MARKETING "Boleh" for the template). Inside the 24 h window the
 * link goes as plain text (data consent only), outside it as the MARKETING template `sales_penawaran`. The gate, the queued
 * message, `sent_via` and the history row commit together under the line's advisory lock; the HTTP call follows (deliver).
 * Needs QUOTE_WA_ENABLED + QUOTES_ENABLED + WA3_ENABLED and a ready DOC_LINKS_MODE. Never an LLM, never a free text of Sales.
 */
export const QUOTE_SEQUENCE = 'QUOTE';
/** AI-28: the sequence label of an offer to an active partner; the weekly cap of the line counts by it. */
export const UPSELL_SEQUENCE = 'UPSELL';
export const UPSELL_WEEKLY_CAP = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type QuoteWaResult = { ok: true; via: 'TEXT' | 'TEMPLATE'; messageId: string } | { ok: false; error: DocError; /** When a refusal is only a wait: the first moment it may go. */ until?: Date };
type Env = Record<string, string | undefined>;
const no = (error: DocError, until?: Date): QuoteWaResult => ({ ok: false, error, ...(until ? { until } : {}) });

/** Why the button is disabled, or null when it can be pressed (switches only; the facts of the chat are read on press). */
export function quoteWaOff(env: Env = process.env): DocError | null {
  const c = docsConfig(env);
  return c.quoteWa && c.links ? null : 'WA_OFF';
}

/** "Kirim lewat WhatsApp": `deps` is number 3's (cfg.line SALES). */
export async function sendQuoteWa(deps: WaDeps, ctx: Ctx, quoteId: string, env: Env = process.env): Promise<QuoteWaResult> {
  if (quoteWaOff(env) || !deps.cfg.ready || deps.cfg.line !== 'SALES') return no('WA_OFF');
  if (!UUID.test(quoteId)) return no('NO_QUOTE');
  const at = ctx.now ?? new Date();
  let toDeliver: string | null = null;
  const result = await withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx): Promise<QuoteWaResult> => {
    await lockLine(tx, 'SALES');
    const found = await tx.quote.findUnique({ where: { id: quoteId }, select: { prospectId: true } });
    if (!found) return no('NO_QUOTE');
    const p = await lockProspect(tx, found.prospectId);
    if (!p) return no('NO_PROSPECT');
    await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${quoteId}::uuid FOR UPDATE`;
    const q = await tx.quote.findUnique({ where: { id: quoteId }, select: { kind: true, status: true, linkVersion: true, validUntil: true, snapshotSha256: true } });
    if (!q) return no('NO_QUOTE');
    const upsell = q.kind === 'UPSELL';
    if (upsell && !docsConfig(env).upsell) return no('WA_OFF');
    // Only a SENT quote has a link worth sending, and only until its last valid day.
    if (q.status !== 'SENT' || q.validUntil < wibDate(at)) return no('WRONG_STATE');
    const url = linkUrl(quoteId, q.linkVersion, env);
    if (!url) return no('WA_OFF');

    // The primary number the person consented to; the chat is the one they began (nobody is written to first).
    const phone = await tx.prospectPhone.findFirst({ where: { prospectId: p.id, consent: true, withdrawnAt: null }, orderBy: { isPrimary: 'desc' }, select: { e164: true } });
    const digits = phone?.e164.replace(/^\+/, '');
    const chat = digits ? await tx.waConversation.findFirst({ where: { contact: { phone: digits } }, orderBy: { lastMessageAt: 'desc' }, select: { id: true, windowUntil: true, contact: { select: { id: true } }, salesState: { select: { automationPaused: true, consentDataAt: true } } } }) : null;
    if (!digits || !chat) return no('WA_NO_CHAT');

    if (upsell) {
      // An offer needs the partner to be eligible NOW (a hold, a late bill or a STOP may have come since it was made), and the line to have room this week.
      if (await whyNotEligible(tx, p.id, at, quoteId)) return no('NOT_ELIGIBLE');
      // Per entity: number 3 is the franchisor's line (one legal entity, PT Indowater Air Minum), so counting the line is counting the entity.
      const week = await tx.waMessage.count({ where: { direction: 'OUT', sequence: UPSELL_SEQUENCE, status: { in: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] }, createdAt: { gt: new Date(at.getTime() - 7 * 86_400_000) } } });
      if (week >= UPSELL_WEEKLY_CAP) return no('WA_WAIT');
    }
    const inWindow = windowOpen(chat.windowUntil, at);
    const params = [url, longDate(q.validUntil)];
    const name = upsell ? 'sales_upsell' : 'sales_penawaran';
    const def = templateOf('SALES', name)!;
    const hist = await automatedHistory(tx, chat.contact.id, at);
    const verdict = decide({
      now: at,
      marketing: !inWindow,
      // ponytail: a human send has no run and no sequence cap row (the category cap in queueOutbound is the cap), and no "two unanswered" rule.
      run: { state: 'ACTIVE', pausedUntil: null },
      automationPaused: chat.salesState?.automationPaused ?? false,
      // An active partner is past the stages the sequences close on; eligibility above is their rule.
      stage: upsell ? null : p.stage,
      phoneWithdrawn: false,
      ledger: await ledgerOf(tx, digits),
      dataConsent: chat.salesState?.consentDataAt != null,
      sentAt: hist.sentAt,
      unansweredTemplates: 0,
      cap: { monthlyMessages: 1, paused: false },
      usedThisMonth: 0,
    });
    if (!verdict.go) {
      if ('wait' in verdict) return no(verdict.why === 'AUTOMATION_PAUSED' ? 'WA_REFUSED' : 'WA_WAIT', verdict.wait);
      return no(verdict.stop === 'NO_OPTIN' || verdict.stop === 'NO_CONSENT' ? 'WA_NO_OPTIN' : 'WA_STOP');
    }

    const out = inWindow
      ? ({ kind: 'TEXT', text: def.text.replace('{{1}}', params[0]!).replace('{{2}}', params[1]!) } as const)
      : ({ kind: 'TEMPLATE', template: name, params } as const);
    // The caller's transaction: the queued row, sent_via and the history row commit together or not at all.
    const queued = await queueOutbound({ ...deps, now: () => at }, { conversationId: chat.id, sender: 'CS', senderAccount: ctx.actor, sequence: upsell ? UPSELL_SEQUENCE : QUOTE_SEQUENCE, ...out }, tx);
    if (!queued.ok) return no(queued.refusal === 'STOPPED' || queued.refusal === 'PEER_STOP_UNKNOWN' ? 'WA_STOP' : 'WA_REFUSED');
    await tx.quote.update({ where: { id: quoteId }, data: { sentVia: 'WHATSAPP' } });
    await history(tx, p, 'QUOTE', ctx.actor, { note: `${quoteId.slice(0, 8)} WA diantrekan ${q.snapshotSha256.slice(0, 12)}` }, at);
    toDeliver = queued.messageId;
    return { ok: true, via: out.kind, messageId: queued.messageId };
  });
  if (toDeliver) await deliver(deps, toDeliver).catch((error: unknown) => console.error('quote wa: delivery failed', (error as Error)?.name));
  return result;
}
