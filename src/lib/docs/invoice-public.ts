// AI-25b: what the public link does to an invoice: read it. Same defences as the quote link (public.ts): the link names only the
// invoice, so the entity comes from invoice_entity() (the migration) and the read runs inside withLegalEntities for that one
// entity; every failure is the same null, so the 404 does not tell a missing invoice from a bad signature or a draft. There is no
// receipt form and no counter: an invoice is a financial record, it is not withdrawn by a claim and not expired by a day.
import type { Invoice, InvoiceLine, PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { wibDate } from '@/lib/read/format';

import { docsConfig } from './config';
import type { InvoiceView } from './invoice-page';
import { parseToken, sigMatches } from './link';

type Env = Record<string, string | undefined>;
export type OpenInvoice = (Invoice & { lines: InvoiceLine[] }) | null;

/** The invoice the token names, or null: off, malformed, unknown, a draft, a wrong or revoked signature. */
export async function openInvoice(db: PrismaClient, token: unknown, env: Env = process.env): Promise<OpenInvoice> {
  if (!docsConfig(env).links) return null;
  const t = parseToken(token);
  if (!t) return null;
  const rows = await db.$queryRaw<{ e: string | null }[]>`SELECT invoice_entity(${t.id}::uuid)::text AS e`;
  const entity = rows[0]?.e;
  if (!entity) return null;
  return withLegalEntities(db, [entity], async (tx) => {
    const inv = await tx.invoice.findUnique({ where: { id: t.id }, include: { lines: { orderBy: { position: 'asc' } } } });
    return inv && inv.status !== 'DRAFT' && sigMatches(inv.id, inv.linkVersion, t.sig, env, 'i') ? inv : null;
  });
}

/** The row as the page shows it (an issued invoice always holds every field below). */
export function invoiceView(i: NonNullable<OpenInvoice>): InvoiceView {
  return {
    kind: i.kind,
    status: i.status,
    number: i.number ?? '',
    billToName: i.billToName,
    billToCity: i.billToCity,
    issueDate: i.issueDate ?? '',
    dueOn: i.dueOn ?? '',
    lines: i.lines.map((l) => ({ role: l.role, label: l.label, claimText: l.claimText, sourceLabel: l.sourceLabel, qty: l.qty, unitIdr: Number(l.unitIdr), amountIdr: Number(l.amountIdr) })),
    subtotalIdr: Number(i.subtotalIdr),
    ppnBp: i.ppnBp,
    ppnIdr: Number(i.ppnIdr),
    totalIdr: Number(i.totalIdr),
    taxInvoiceRef: i.taxInvoiceRef,
    prospectusLabel: i.prospectusVersionLabel,
    sha: i.snapshotSha256 ?? '',
    memo: i.memo,
    bankName: i.bankName ?? '',
    accountNumber: i.accountNumber ?? '',
    accountHolder: i.accountHolder ?? '',
    sellerName: i.sellerName ?? '',
    sellerNpwp: i.sellerNpwp,
    sellerAddress: i.sellerAddress,
    paidOn: i.paidOn,
    voidedOn: i.voidedAt ? wibDate(i.voidedAt) : null,
  };
}
