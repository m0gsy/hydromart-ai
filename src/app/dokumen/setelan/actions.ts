'use server';

// AI-24a: saves the document settings of one legal entity. SUPER_ADMIN or Finance only (the role is the session's).
import { redirect } from 'next/navigation';

import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { quotesEnabled } from '@/lib/docs/config';
import { saveDocSettings } from '@/lib/docs/settings';

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};

export async function saveDocSettingsAction(form: FormData): Promise<void> {
  const path = '/dokumen/setelan';
  const session = await requireSession(path);
  const access = await crmAccess(session.token);
  if (!quotesEnabled()) redirect(`${path}?e=OFF`);
  if (access.kind !== 'full') redirect(`${path}?e=NOT_ALLOWED`);
  const r = await saveDocSettings(prisma, access.legalEntities.map((e) => e.id), session.sub, session.role, text(form, 'entity'), {
    quoteValidDays: Number(text(form, 'hariPenawaran')),
    invoiceDueDays: Number(text(form, 'hariInvoice')),
    ppnBp: Number(text(form, 'ppnBp')),
    isPkp: form.get('pkp') === 'on',
    npwp: text(form, 'npwp'),
    legalAddress: text(form, 'alamat'),
    invoicePrefix: text(form, 'awalan'),
  });
  redirect(r.ok ? `${path}?ok=SETTINGS` : `${path}?e=${r.error}`);
}
