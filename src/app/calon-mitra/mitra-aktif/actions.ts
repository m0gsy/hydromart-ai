'use server';

// AI-28: "Tawarkan" on an eligible active partner. Like the quote tab's actions: the session, the CRM access asked again,
// only `full` may write. One press makes the UPSELL draft from the approved template and sends it (freezes the snapshot);
// the link and the WhatsApp button then live on the partner's Penawaran tab. Both steps ask the eligibility again.
import { redirect } from 'next/navigation';

import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { createQuoteDraft, sendQuote, type QuoteResult } from '@/lib/docs/quotes';
import { UPSELL, VALID_DAYS } from '@/lib/docs/rules';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = '/calon-mitra/mitra-aktif';
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};

export async function offerUpsellAction(form: FormData): Promise<void> {
  const id = text(form, 'id');
  const days = Number(text(form, 'hari'));
  const session = await requireSession(BASE);
  const access = await crmAccess(session.token);
  if (access.kind !== 'full') redirect(`${BASE}?e=NOT_ALLOWED`);
  if (!UUID.test(id) || !(VALID_DAYS as readonly number[]).includes(days)) redirect(`${BASE}?e=NO_PROSPECT`);
  const ctx = { db: prisma, legalEntityIds: access.legalEntities.map((e) => e.id), actor: session.sub };
  let made: QuoteResult;
  let sent: QuoteResult | null = null;
  try {
    made = await createQuoteDraft(ctx, { prospectId: id, kind: UPSELL, validDays: days }, true);
    if (made.ok) sent = await sendQuote(ctx, made.id, days);
  } catch (error) {
    console.error('mitra aktif: the offer failed', (error as Error)?.name);
    redirect(`${BASE}?e=WRONG_STATE`);
  }
  if (!made.ok) redirect(`${BASE}?${new URLSearchParams({ e: made.error, ...(made.on ? { d: made.on } : {}) })}`);
  const tab = `/calon-mitra/${id}/penawaran`;
  // A draft that could not be sent stays on the partner's tab with the reason.
  if (sent && !sent.ok) redirect(`${tab}?${new URLSearchParams({ e: sent.error, q: made.id, ...(sent.on ? { d: sent.on } : {}) })}`);
  redirect(`${tab}?${new URLSearchParams({ ok: 'SENT', q: made.id })}`);
}
