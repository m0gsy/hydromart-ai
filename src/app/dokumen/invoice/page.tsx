import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { invoicesEnabled } from '@/lib/docs/config';
import { idr } from '@/lib/docs/invoice-rules';
import { listAllInvoices } from '@/lib/docs/invoices';
import { INVOICE_KIND_TEXT, INVOICE_STATUS } from '@/lib/docs/labels';
import { FLAG_TEXT } from '@/lib/docs/reminder-rules';
import { reminderFlags } from '@/lib/docs/reminders';
import { longDate } from '@/lib/read/format';

import { one } from '../../calon-mitra/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Invoice calon mitra' };

const STATUSES = ['DRAFT', 'ISSUED', 'PAID', 'VOID'];

/** AI-25b: the Finance list of the invoices of calon mitra. Closed (404) until INVOICES_ENABLED is set. */
export default async function InvoiceListPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!invoicesEnabled()) notFound();
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam('/dokumen/invoice');
  const stop = gate(access);
  const crm = stop || access.kind !== 'ok' ? null : await crmAccess(session.token);
  if (stop || access.kind !== 'ok' || !crm || (crm.kind !== 'full' && crm.kind !== 'aggregate')) {
    return (
      <TimFrame section="Dokumen">
        <div className="mt-4">{stop ?? <p>Badan hukum Anda tidak bisa dibaca sekarang.</p>}</div>
      </TimFrame>
    );
  }
  const status = one(q.s);
  const ids = crm.legalEntities.map((e) => e.id);
  const rows = await listAllInvoices(prisma, ids, status && STATUSES.includes(status) ? status : undefined);
  // AI-25c: what the WhatsApp reminders could not finish (no rows while INVOICE_REMINDERS_ENABLED is blank, so no flags).
  const flags = await reminderFlags(prisma, ids, rows);
  return (
    <TimFrame section="Dokumen">
      <h1 className="type-display mt-4">Invoice calon mitra</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Sales membuat draf dari halaman calon mitra. Keuangan menerbitkan (nomor berurutan tanpa lubang diambil saat terbit), menandai lunas setelah memeriksa mutasi bank, dan membatalkan. Invoice ini bukan faktur pajak; nomor yang dibatalkan tetap tercatat.
      </p>
      <nav aria-label="Status" className="mt-4 flex flex-wrap gap-x-6 border-b border-rule">
        <Link variant="action" href="/dokumen/invoice" aria-current={status ? undefined : 'page'}>
          Semua
        </Link>
        {STATUSES.map((s) => (
          <Link key={s} variant="action" href={`/dokumen/invoice?s=${s}`} aria-current={status === s ? 'page' : undefined}>
            {INVOICE_STATUS[s]}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? <p className="mt-4 text-text-2">Belum ada invoice.</p> : null}
      <ul className="mt-2 divide-y divide-rule border-y border-rule">
        {rows.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-2 p-3">
            <Link variant="action" href={`/dokumen/invoice/${i.id}`}>{`${i.number ?? 'Draf tanpa nomor'}, ${i.billToName}, ${INVOICE_KIND_TEXT[i.kind]}, ${idr(Number(i.totalIdr))}`}</Link>
            <Chip kind={i.status === 'PAID' ? 'complete' : i.status === 'ISSUED' ? 'attention' : i.status === 'VOID' ? 'hold' : 'empty'}>{INVOICE_STATUS[i.status] ?? i.status}</Chip>
            {i.dueOn ? <span className="type-caption text-text-2">{`jatuh tempo ${longDate(i.dueOn)}`}</span> : null}
            {(flags.get(i.id) ?? []).map((f) => (
              <Chip key={f} kind="attention">
                {FLAG_TEXT[f]}
              </Chip>
            ))}
          </li>
        ))}
      </ul>
    </TimFrame>
  );
}
