'use server';

// AI-25b: Finance's writes on the invoices: issue, mark paid, void. Each hands the decision to src/lib/docs/invoices.ts. The
// person's team access is asked of hydromart-digital again, and the legal entity must be one of theirs.
import { redirect } from 'next/navigation';

import { teamAccess } from '@/lib/agents/access';
import type { Who } from '@/lib/agents/control';
import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import type { Entity } from '@/lib/docs/accounts';
import { issueInvoice, markPaid, voidInvoice, type InvoiceResult } from '@/lib/docs/invoices';

import { ID, text } from '../../klaim/act';

async function act(form: FormData, run: (ids: string[], who: Who, entity: Entity, id: string) => Promise<InvoiceResult>): Promise<never> {
  const raw = text(form, 'id');
  const id = ID.test(raw) ? raw : '';
  const path = id ? `/dokumen/invoice/${id}` : '/dokumen/invoice';
  const session = await requireSession(path);
  const [access, crm] = await Promise.all([teamAccess(session.token), crmAccess(session.token)]);
  if (access.kind !== 'ok') redirect(`${path}?e=NOT_ALLOWED`);
  if (crm.kind !== 'full' && crm.kind !== 'aggregate') redirect(`${path}?e=NO_ENTITY`);
  const entity = crm.legalEntities.find((e) => e.id === text(form, 'entity').toLowerCase());
  if (!entity) redirect(`${path}?e=NO_ENTITY`);
  let r: InvoiceResult;
  try {
    r = await run(crm.legalEntities.map((e) => e.id), { sub: session.sub, role: access.role }, entity, id);
  } catch (error) {
    console.error('invoice: an action failed', (error as Error)?.name);
    redirect(`${path}?e=WRONG_STATE`);
  }
  if (!r.ok) redirect(`${path}?${new URLSearchParams({ e: r.error })}`);
  redirect(`${path}?ok=${r.done}`);
}

export async function issueInvoiceAction(form: FormData) {
  await act(form, (ids, who, entity, id) => issueInvoice(prisma, ids, who, entity, id, text(form, 'pajak')));
}
export async function markPaidAction(form: FormData) {
  await act(form, (ids, who, _entity, id) =>
    markPaid(prisma, ids, who, id, { paidOn: text(form, 'tanggal'), paidAmountIdr: Number(text(form, 'jumlah').split('.').join('')), paidRef: text(form, 'referensi') }),
  );
}
export async function voidInvoiceAction(form: FormData) {
  await act(form, (ids, who, _entity, id) => voidInvoice(prisma, ids, who, id, text(form, 'alasan')));
}
