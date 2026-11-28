'use server';

// AI-24a: the writes of the quote tab. Like src/app/calon-mitra/actions.ts: the session, the CRM access asked again
// (a form posted after the grant was taken back must not work), only `full` may write, the person is the session's.
// What went wrong travels back as a code of src/lib/docs/labels.ts in the query string, never as text.
import { redirect } from 'next/navigation';

import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import type { Ctx } from '@/lib/crm/service';
import { prisma } from '@/lib/db';
import { createQuoteDraft, sendQuote, withdrawQuote, type QuoteResult } from '@/lib/docs/quotes';
import { waConfig } from '@/lib/wa/config';
import { sendQuoteWa } from '@/lib/wa/sales/docs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};

async function open(path: string): Promise<Ctx | null> {
  const session = await requireSession(path);
  const access = await crmAccess(session.token);
  return access.kind === 'full' ? { db: prisma, legalEntityIds: access.legalEntities.map((e) => e.id), actor: session.sub } : null;
}

/** Runs one call and goes back to the tab: to the quote on success, with the code of the refusal otherwise. */
async function onQuote(form: FormData, call: (ctx: Ctx, id: string, prospectId: string) => Promise<QuoteResult>): Promise<never> {
  const prospectId = text(form, 'id');
  const base = UUID.test(prospectId) ? `/calon-mitra/${prospectId}/penawaran` : '/calon-mitra';
  const ctx = await open(base);
  if (!ctx) redirect(`${base}?e=NOT_ALLOWED`);
  let r: QuoteResult;
  try {
    r = await call(ctx, text(form, 'q'), prospectId);
  } catch (error) {
    console.error('penawaran: an action failed', (error as Error)?.name);
    redirect(`${base}?e=WRONG_STATE`);
  }
  if (!r.ok) redirect(`${base}?${new URLSearchParams({ e: r.error, ...(r.on ? { d: r.on } : {}), ...(r.labels ? { a: r.labels[0], b: r.labels[1] } : {}) })}`);
  redirect(`${base}?${new URLSearchParams({ ok: r.done, q: r.id })}`);
}

export async function createQuoteAction(form: FormData): Promise<void> {
  await onQuote(form, (ctx, _q, prospectId) =>
    createQuoteDraft(ctx, { prospectId, kind: text(form, 'kind'), simulationId: text(form, 'simulasi') || undefined, note: text(form, 'catatan'), validDays: Number(text(form, 'hari')) || undefined }),
  );
}
export async function sendQuoteAction(form: FormData): Promise<void> {
  await onQuote(form, (ctx, q) => sendQuote(ctx, q, Number(text(form, 'hari'))));
}
/** AI-24c: the link of a sent quote to number 3's chat. A wait comes back with `u`, the first moment it may go. */
export async function sendQuoteWaAction(form: FormData): Promise<void> {
  await onQuote(form, async (ctx, q) => {
    const r = await sendQuoteWa({ db: prisma, cfg: waConfig(process.env, 'SALES') }, ctx, q);
    if (r.ok) return { ok: true, done: 'WA_SENT', id: q };
    return { ok: false, error: r.error, ...(r.until ? { on: r.until.toISOString() } : {}) };
  });
}
export async function withdrawQuoteAction(form: FormData): Promise<void> {
  await onQuote(form, (ctx, q) => withdrawQuote(ctx, q, text(form, 'alasan')));
}
