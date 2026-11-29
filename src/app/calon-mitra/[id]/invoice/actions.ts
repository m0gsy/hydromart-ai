'use server';

// AI-25b: the writes of the invoice tab (Sales drafts and discards; Finance issues on /dokumen/invoice). Like the quote tab: the
// session, the CRM access asked again, only `full` may write, the person is the session's, and what went wrong travels back as a
// code of src/lib/docs/labels.ts in the query string.
import { redirect } from 'next/navigation';

import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import type { Ctx } from '@/lib/crm/service';
import { prisma } from '@/lib/db';
import { createInvoiceDraft, discardInvoice, type InvoiceResult } from '@/lib/docs/invoices';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};

async function onInvoice(form: FormData, call: (ctx: Ctx, prospectId: string) => Promise<InvoiceResult>): Promise<never> {
  const prospectId = text(form, 'id');
  const base = UUID.test(prospectId) ? `/calon-mitra/${prospectId}/invoice` : '/calon-mitra';
  const session = await requireSession(base);
  const access = await crmAccess(session.token);
  if (access.kind !== 'full') redirect(`${base}?e=NOT_ALLOWED`);
  const ctx: Ctx = { db: prisma, legalEntityIds: access.legalEntities.map((e) => e.id), actor: session.sub };
  let r: InvoiceResult;
  try {
    r = await call(ctx, prospectId);
  } catch (error) {
    console.error('invoice tab: an action failed', (error as Error)?.name);
    redirect(`${base}?e=WRONG_STATE`);
  }
  if (!r.ok) redirect(`${base}?${new URLSearchParams({ e: r.error, ...(r.on ? { d: r.on } : {}), ...(r.labels ? { a: r.labels[0], b: r.labels[1] } : {}) })}`);
  redirect(`${base}?${new URLSearchParams({ ok: r.done })}`);
}

export async function createInvoiceAction(form: FormData): Promise<void> {
  await onInvoice(form, (ctx, prospectId) =>
    createInvoiceDraft(ctx, { prospectId, kind: text(form, 'kind'), claimIds: form.getAll('klaim').filter((v): v is string => typeof v === 'string'), memo: text(form, 'catatan') }),
  );
}
export async function discardInvoiceAction(form: FormData): Promise<void> {
  await onInvoice(form, (ctx) => discardInvoice(ctx, text(form, 'i')));
}
