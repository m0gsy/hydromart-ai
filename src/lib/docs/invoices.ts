// AI-25b: the invoices of calon mitra, staff side. Sales (CRM `full`) drafts, Finance (or SUPER_ADMIN) issues, marks PAID after
// checking the bank statement, and voids. A draft cites approved, valid, legal-cleared claims only (the booking-fee claims for
// BOOKING_FEE, KEUANGAN claims of the prospectus for REGULAR) and takes each amount from the claim's own sentence. "Terbitkan"
// resolves everything again inside its transaction and prints the APPROVED official account (`officialAccount()`); the database
// then checks the same rules, takes the gapless number and refuses an invoice outside its kind (booking fee early, the rest from
// day 14). Everything runs in one transaction scoped to the caller's legal entities. No LLM (isolation.test.ts).
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import { liveClaims } from '@/lib/claims/read';
import { LEGAL_REQUIRED } from '@/lib/claims/rules';
import { history, lockProspect, type Ctx } from '@/lib/crm/service';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';

import { officialAccount, type Entity } from './accounts';
import { invoicesEnabled } from './config';
import { BOOKING_FEE_KEY, BOOKING_TERMS_KEY, dueOn, invoiceHash, invoiceProblem, isInvoiceKind, mayIssue, ppnOf, REASON_MAX, unitOf, type FeeClaim, type InvoiceKindName, type SnapshotLine } from './invoice-rules';
import type { DocDone, DocError } from './labels';

export type InvoiceResult = { ok: true; done: DocDone; id: string } | { ok: false; error: DocError; on?: string; labels?: [string, string] };
type Fail = Extract<InvoiceResult, { ok: false }>;
const fail = (error: DocError, extra: { on?: string; labels?: [string, string] } = {}): Fail => ({ ok: false, error, ...extra });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const LABEL_MAX = 200;
const MAX_CLAIMS = 10;

type Tx = Prisma.TransactionClient;
type Resolved = { ok: true; handover: { id: string; versionLabel: string; handedOn: string }; amounts: FeeClaim[]; terms: FeeClaim[]; texts: Map<string, { label: string; text: string; sourceLabel: string; figureKey: string | null }> } | Fail;

/** The claims of an invoice, resolved against the registry of the day, and every rule that does not need the money settings. */
async function resolve(tx: Tx, p: { id: string; stage: string }, kind: InvoiceKindName, amountIds: readonly string[], termIds: readonly string[], memo: string | null, day: string): Promise<Resolved> {
  const ids = [...new Set([...amountIds, ...termIds])];
  const live = ids.length ? await liveClaims(tx, { day, legal: 'ANY', ids }) : [];
  if (live.length < ids.length) return fail('CLAIM_NOT_VALID');
  if (live.some((c) => LEGAL_REQUIRED(c) && c.legal !== 'CLEARED')) return fail('NOT_CLEARED');
  const kinds = new Map((await tx.claim.findMany({ where: { id: { in: ids } }, select: { id: true, sourceKind: true } })).map((c) => [c.id, c.sourceKind as string]));
  const feeClaim = (id: string): FeeClaim => {
    const c = live.find((x) => x.id === id)!;
    return { id, text: c.text, category: c.category, figureKey: c.figureKey, sourceKind: kinds.get(id) ?? '', sourceLabel: c.sourceLabel, prospectusLabel: c.prospectusLabel };
  };
  const amounts = amountIds.map(feeClaim);
  const terms = termIds.map(feeClaim);
  const handover = await tx.prospectusHandover.findFirst({ where: { prospectId: p.id, status: 'ACTIVE' }, select: { id: true, versionLabel: true, handedOn: true } });
  const problem = invoiceProblem({ kind, stage: p.stage, handover, memo, today: day, amounts, terms });
  if (problem) return fail(problem.error, { on: problem.on, labels: problem.labels });
  const texts = new Map<string, { label: string; text: string; sourceLabel: string; figureKey: string | null }>();
  for (const c of [...amounts, ...terms]) {
    const label = c.figureKey === BOOKING_FEE_KEY ? 'Biaya pendaftaran' : c.figureKey === BOOKING_TERMS_KEY ? 'Ketentuan pengembalian' : c.text.slice(0, LABEL_MAX);
    texts.set(c.id, { label, text: c.text, sourceLabel: c.sourceLabel, figureKey: c.figureKey });
  }
  return { ok: true, handover: handover!, amounts, terms, texts };
}

export type DraftInput = { prospectId: string; kind: string; claimIds?: readonly string[]; memo?: string };

/** "Buat draf invoice": from the booking-fee claims, or from the KEUANGAN claims Sales picked. The draft has no number and no account. */
export async function createInvoiceDraft(ctx: Ctx, input: DraftInput): Promise<InvoiceResult> {
  if (!invoicesEnabled()) return fail('OFF');
  if (!isInvoiceKind(input.kind)) return fail('BAD_INVOICE_KIND');
  if (!UUID.test(input.prospectId)) return fail('NO_PROSPECT');
  const picked = [...new Set(input.claimIds ?? [])];
  if (picked.length > MAX_CLAIMS || picked.some((c) => !UUID.test(c))) return fail('NO_FEE_CLAIM');
  const memo = (input.memo ?? '').trim() || null;
  const kind = input.kind;
  const day = wibDate(ctx.now ?? new Date());
  return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx): Promise<InvoiceResult> => {
    const p = await lockProspect(tx, input.prospectId);
    if (!p) return fail('NO_PROSPECT');
    let amountIds = picked;
    let termIds: string[] = [];
    if (kind === 'BOOKING_FEE') {
      const booking = await liveClaims(tx, { day, legal: 'ANY', figureKeys: [BOOKING_FEE_KEY, BOOKING_TERMS_KEY] });
      const a = booking.find((c) => c.figureKey === BOOKING_FEE_KEY);
      const t = booking.find((c) => c.figureKey === BOOKING_TERMS_KEY);
      if (!a || !t) return fail('NO_BOOKING_CLAIM');
      amountIds = [a.id];
      termIds = [t.id];
    }
    const r = await resolve(tx, p, kind, amountIds, termIds, memo, day);
    if (!r.ok) return r;
    const settings = await tx.docSettings.findUnique({ where: { legalEntityId: p.legalEntityId }, select: { ppnBp: true } });
    const subtotal = r.amounts.reduce((n, c) => n + unitOf(c.text)!, 0);
    const ppnBp = settings?.ppnBp ?? 0;
    const ppn = ppnOf(subtotal, ppnBp);
    const row = await tx.invoice.create({
      data: {
        prospectId: p.id,
        legalEntityId: p.legalEntityId,
        kind,
        billToName: p.fullName,
        billToCity: p.city,
        subtotalIdr: BigInt(subtotal),
        ppnBp,
        ppnIdr: BigInt(ppn),
        totalIdr: BigInt(subtotal + ppn),
        prospectusVersionLabel: r.handover.versionLabel,
        handoverId: r.handover.id,
        memo,
        createdBy: ctx.actor,
      },
    });
    const line = (c: FeeClaim, role: 'AMOUNT' | 'TERMS', position: number) => {
      const t = r.texts.get(c.id)!;
      const unit = role === 'AMOUNT' ? unitOf(c.text)! : 0;
      return { invoiceId: row.id, legalEntityId: p.legalEntityId, position, role, claimId: c.id, figureKey: t.figureKey, label: t.label, claimText: t.text, sourceLabel: t.sourceLabel, qty: role === 'AMOUNT' ? 1 : 0, unitIdr: BigInt(unit), amountIdr: BigInt(unit) };
    };
    await tx.invoiceLine.createMany({ data: [...r.amounts.map((c, i) => line(c, 'AMOUNT', i + 1)), ...r.terms.map((c, i) => line(c, 'TERMS', r.amounts.length + i + 1))] });
    return { ok: true, done: 'INVOICE_DRAFTED', id: row.id };
  });
}

/** "Buang draf": only a DRAFT, which has no number, can be thrown away. */
export async function discardInvoice(ctx: Ctx, id: string): Promise<InvoiceResult> {
  if (!invoicesEnabled()) return fail('OFF');
  if (!UUID.test(id)) return fail('NO_INVOICE');
  return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx): Promise<InvoiceResult> => {
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id}::uuid FOR UPDATE`;
    const inv = await tx.invoice.findUnique({ where: { id }, select: { status: true } });
    if (!inv) return fail('NO_INVOICE');
    if (inv.status !== 'DRAFT') return fail('WRONG_STATE');
    await tx.invoice.delete({ where: { id } });
    return { ok: true, done: 'INVOICE_DISCARDED', id };
  });
}

/** What the issue trigger says when a rule fails after the service passed it (a race, or a rule only the database holds). */
function triggerFail(e: unknown): Fail | null {
  const m = e instanceof Error ? e.message : '';
  if (/approved official account/.test(m)) return fail('NO_OFFICIAL_ACCOUNT');
  if (/waits 14 days/.test(m)) return fail('TOO_EARLY');
  if (/prefix is not set/.test(m)) return fail('NO_PREFIX');
  if (/tax reference/.test(m)) return fail('TAX_REF_REQUIRED');
  if (/not from a cleared claim/.test(m)) return fail('NOT_CLEARED');
  if (/totals do not match|due day|issue day|incomplete|not written in its claim|differs from its claim/.test(m)) return fail('BAD_TOTALS');
  if (/active prospectus|another prospectus/.test(m)) return fail('NO_ACTIVE_PROSPECTUS');
  return null;
}

/**
 * "Terbitkan": Finance (or SUPER_ADMIN, flagged when it is their own draft). Resolves the draft again, snapshots the official
 * account and the PT's identity, freezes the money, and lets the trigger take the number.
 */
export async function issueInvoice(db: PrismaClient, entityIds: readonly string[], who: Who, entity: Entity, id: string, taxInvoiceRefRaw: string, now: Date = new Date()): Promise<InvoiceResult> {
  if (!invoicesEnabled()) return fail('OFF');
  if (!mayIssue(who.role)) return fail('NOT_ALLOWED');
  if (!entityIds.includes(entity.id)) return fail('NO_ENTITY');
  if (!UUID.test(id)) return fail('NO_INVOICE');
  const ref = taxInvoiceRefRaw.trim();
  if (ref !== '' && (ref.length < 3 || ref.length > 40)) return fail('TAX_REF_REQUIRED');
  const account = await officialAccount(db, entityIds, entity.id);
  if (!account) return fail('NO_OFFICIAL_ACCOUNT');
  const day = wibDate(now);
  try {
    return await withLegalEntities(db, entityIds, async (tx): Promise<InvoiceResult> => {
      const found = await tx.invoice.findUnique({ where: { id }, select: { prospectId: true, legalEntityId: true } });
      if (!found || found.legalEntityId !== entity.id) return fail('NO_INVOICE');
      const p = await lockProspect(tx, found.prospectId);
      if (!p) return fail('NO_PROSPECT');
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id}::uuid FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id }, include: { lines: { orderBy: { position: 'asc' } } } });
      if (!inv) return fail('NO_INVOICE');
      if (inv.status !== 'DRAFT') return fail('WRONG_STATE');
      const asAdmin = inv.createdBy === who.sub;
      if (asAdmin && who.role !== 'SUPER_ADMIN') return fail('SAME_PERSON');
      const r = await resolve(tx, p, inv.kind, inv.lines.filter((l) => l.role === 'AMOUNT').map((l) => l.claimId), inv.lines.filter((l) => l.role === 'TERMS').map((l) => l.claimId), inv.memo, day);
      if (!r.ok) return r;
      const s = await tx.docSettings.findUnique({ where: { legalEntityId: p.legalEntityId } });
      if (!s?.invoicePrefix) return fail('NO_PREFIX');
      if (s.isPkp && s.ppnBp > 0 && ref === '') return fail('TAX_REF_REQUIRED');
      const subtotal = inv.lines.reduce((n, l) => n + Number(l.amountIdr), 0);
      const ppn = ppnOf(subtotal, s.ppnBp);
      const issueDate = day;
      const due = dueOn(issueDate, s.invoiceDueDays);
      const lines: SnapshotLine[] = inv.lines.map((l) => ({ role: l.role, label: l.label, text: l.claimText, qty: l.qty, unitIdr: Number(l.unitIdr), amountIdr: Number(l.amountIdr) }));
      const sha = invoiceHash({
        kind: inv.kind, billToName: inv.billToName, billToCity: inv.billToCity, prospectusLabel: r.handover.versionLabel, lines, subtotalIdr: subtotal, ppnBp: s.ppnBp, ppnIdr: ppn, totalIdr: subtotal + ppn,
        issueDate, dueOn: due, bank: account.bankName, accountNumber: account.accountNumber, accountHolder: account.accountHolder, sellerName: entity.name, taxInvoiceRef: ref || null, memo: inv.memo,
      });
      const row = await tx.invoice.update({
        where: { id },
        data: {
          status: 'ISSUED',
          subtotalIdr: BigInt(subtotal),
          ppnBp: s.ppnBp,
          ppnIdr: BigInt(ppn),
          totalIdr: BigInt(subtotal + ppn),
          taxInvoiceRef: ref || null,
          prospectusVersionLabel: r.handover.versionLabel,
          handoverId: r.handover.id,
          issueDate,
          dueOn: due,
          accountId: account.id,
          bankName: account.bankName,
          accountNumber: account.accountNumber,
          accountHolder: account.accountHolder,
          sellerName: entity.name,
          sellerNpwp: s.npwp,
          sellerAddress: s.legalAddress,
          snapshotSha256: sha,
          issuedBy: who.sub,
          issuedAt: now,
          issuedAsAdmin: asAdmin,
        },
      });
      await history(tx, p, 'INVOICE', who.sub, { to: 'ISSUED', note: row.number }, now);
      return { ok: true, done: 'INVOICE_ISSUED', id };
    });
  } catch (e) {
    const f = triggerFail(e);
    if (f) return f;
    throw e;
  }
}

export type Payment = { paidOn: string; paidAmountIdr: number; paidRef: string };

/** "Tandai lunas": a manual step after Finance checked the bank statement; the amount must equal the total (no partial payments). */
export async function markPaid(db: PrismaClient, entityIds: readonly string[], who: Who, id: string, pay: Payment, now: Date = new Date()): Promise<InvoiceResult> {
  if (!invoicesEnabled()) return fail('OFF');
  if (!mayIssue(who.role)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_INVOICE');
  const ref = pay.paidRef.trim();
  if (ref.length < 3 || ref.length > 200 || !DAY.test(pay.paidOn) || addDays(pay.paidOn, 0) !== pay.paidOn || !Number.isInteger(pay.paidAmountIdr)) return fail('BAD_PAYMENT');
  try {
    return await withLegalEntities(db, entityIds, async (tx): Promise<InvoiceResult> => {
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id}::uuid FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id } });
      if (!inv) return fail('NO_INVOICE');
      if (inv.status !== 'ISSUED') return fail('WRONG_STATE');
      if (inv.createdBy === who.sub) return fail('SAME_PERSON');
      if (BigInt(pay.paidAmountIdr) !== inv.totalIdr || pay.paidOn > wibDate(now) || pay.paidOn < (inv.issueDate ?? '')) return fail('BAD_PAYMENT');
      await tx.invoice.update({ where: { id }, data: { status: 'PAID', paidOn: pay.paidOn, paidAmountIdr: inv.totalIdr, paidRef: ref, paidMarkedBy: who.sub, paidMarkedAt: now } });
      await history(tx, { id: inv.prospectId, legalEntityId: inv.legalEntityId }, 'INVOICE', who.sub, { from: 'ISSUED', to: 'PAID', note: inv.number }, now);
      return { ok: true, done: 'INVOICE_PAID', id };
    });
  } catch (e) {
    if (e instanceof Error && /payment day|out of range/.test(e.message)) return fail('BAD_PAYMENT');
    throw e;
  }
}

/** "Batalkan": an issued invoice keeps its number and is shown as cancelled; a reason is required. A paid one is not voided here. */
export async function voidInvoice(db: PrismaClient, entityIds: readonly string[], who: Who, id: string, reasonRaw: string, now: Date = new Date()): Promise<InvoiceResult> {
  if (!invoicesEnabled()) return fail('OFF');
  if (!mayIssue(who.role)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_INVOICE');
  const reason = reasonRaw.trim();
  if (reason.length < 1 || reason.length > REASON_MAX) return fail('NOTE_REQUIRED');
  return withLegalEntities(db, entityIds, async (tx): Promise<InvoiceResult> => {
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id}::uuid FOR UPDATE`;
    const inv = await tx.invoice.findUnique({ where: { id } });
    if (!inv) return fail('NO_INVOICE');
    if (inv.status !== 'ISSUED') return fail('WRONG_STATE');
    await tx.invoice.update({ where: { id }, data: { status: 'VOID', voidReason: reason, voidedBy: who.sub, voidedAt: now } });
    await history(tx, { id: inv.prospectId, legalEntityId: inv.legalEntityId }, 'INVOICE', who.sub, { from: 'ISSUED', to: 'VOID', note: inv.number }, now);
    return { ok: true, done: 'INVOICE_VOID', id };
  });
}

export type InvoiceRow = Awaited<ReturnType<typeof listInvoices>>[number];

/** The invoices of one calon mitra, newest first. */
export async function listInvoices(db: PrismaClient, entityIds: readonly string[], prospectId: string) {
  if (!UUID.test(prospectId)) return [];
  return withLegalEntities(db, entityIds, (tx) => tx.invoice.findMany({ where: { prospectId }, orderBy: { createdAt: 'desc' }, take: 50 }));
}

/** The Finance list: every invoice of the caller's entities, newest first, optionally one status. */
export async function listAllInvoices(db: PrismaClient, entityIds: readonly string[], status?: string) {
  return withLegalEntities(db, entityIds, (tx) => tx.invoice.findMany({ where: status ? { status: status as never } : {}, orderBy: { createdAt: 'desc' }, take: 200 }));
}

/** One invoice with its lines, or null. */
export async function getInvoice(db: PrismaClient, entityIds: readonly string[], id: string) {
  if (!UUID.test(id)) return null;
  return withLegalEntities(db, entityIds, (tx) => tx.invoice.findUnique({ where: { id }, include: { lines: { orderBy: { position: 'asc' } } } }));
}

/** The KEUANGAN claims of the prospectus that may be an invoice line today (cleared, one clear amount), for the picker of a regular invoice. */
export async function feeClaims(db: PrismaClient, entityIds: readonly string[], day: string) {
  return withLegalEntities(db, entityIds, async (tx) => {
    const live = await liveClaims(tx, { day, legal: 'CLEARED', categories: ['KEUANGAN'] });
    const src = new Map((await tx.claim.findMany({ where: { id: { in: live.map((c) => c.id) } }, select: { id: true, sourceKind: true } })).map((c) => [c.id, c.sourceKind as string]));
    return live.filter((c) => src.get(c.id) === 'PROSPEKTUS' && c.figureKey !== BOOKING_FEE_KEY && c.figureKey !== BOOKING_TERMS_KEY && unitOf(c.text) !== null);
  });
}
