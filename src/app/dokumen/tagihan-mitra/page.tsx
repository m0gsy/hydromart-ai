import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip } from '@/components/data-state';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { docsConfig } from '@/lib/docs/config';
import { idr } from '@/lib/docs/invoice-rules';
import { billRows, fetchOpenBills } from '@/lib/docs/partner-reminders';
import { BILL_KIND_TEXT, FLAG_TEXT, type BillKind } from '@/lib/docs/reminder-rules';
import { longDate } from '@/lib/read/format';

import { gate, openTeam, TimFrame } from '../../tim-ai/ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tagihan mitra aktif' };

/** AI-25d: the open HD-23 bills of the active partners and what the WhatsApp reminders did. Closed (404) until INVOICES_ENABLED and PARTNER_REMINDERS_ENABLED are set. */
export default async function PartnerBillsPage() {
  const cfg = docsConfig();
  if (!cfg.invoices || !cfg.partnerReminders) notFound();
  const { session, access } = await openTeam('/dokumen/tagihan-mitra');
  const stop = gate(access);
  const crm = stop || access.kind !== 'ok' ? null : await crmAccess(session.token);
  if (stop || access.kind !== 'ok' || !crm || crm.kind !== 'full') {
    return (
      <TimFrame section="Dokumen">
        <div className="mt-4">{stop ?? <p>Badan hukum Anda tidak bisa dibaca sekarang.</p>}</div>
      </TimFrame>
    );
  }
  const open = await fetchOpenBills();
  const rows = open.kind === 'ok' ? await billRows(prisma, crm.legalEntities.map((e) => e.id), open.bills) : [];
  return (
    <TimFrame section="Dokumen">
      <h1 className="type-display mt-4">Tagihan mitra aktif</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Tagihan royalti yang belum lunas di HYDROMART. Jumlah dan jatuh tempo dibaca dari sana, tidak diketik di sini; yang lunas hilang dari daftar. Pengingat WhatsApp berjalan H-3, H+1 dan H+7 dari jatuh tempo, hanya ke nomor mitra yang sudah setuju.
      </p>
      {open.kind === 'not_granted' ? <p className="mt-4 text-text-2">Izin membaca tagihan mitra belum diberikan ke akun mesin AI.</p> : null}
      {open.kind === 'unavailable' ? <p className="mt-4 text-text-2">Tagihan mitra belum bisa dibaca dari HYDROMART sekarang.</p> : null}
      {open.kind === 'ok' && rows.length === 0 ? <p className="mt-4 text-text-2">Tidak ada tagihan mitra yang terbuka.</p> : null}
      <ul className="mt-2 divide-y divide-rule border-y border-rule">
        {rows.map((r) => (
          <li key={r.bill.id} className="flex flex-wrap items-center gap-2 p-3">
            <span>{`${r.bill.legalEntityName}, ${r.bill.monthLabel}, ${idr(r.bill.totalIdr)}`}</span>
            <span className="type-caption text-text-2">{`jatuh tempo ${longDate(r.bill.dueOn)}`}</span>
            {r.ambiguous ? <Chip kind="attention">Lebih dari satu calon mitra cocok: periksa kode depot</Chip> : r.contact ? null : <Chip kind="attention">Tanpa kontak WhatsApp: hubungi manual</Chip>}
            {r.sent.map((k) => (
              <Chip key={k} kind="complete">{`Pengingat ${BILL_KIND_TEXT[k as BillKind] ?? k} terkirim`}</Chip>
            ))}
            {r.flags.map((f) => (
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
