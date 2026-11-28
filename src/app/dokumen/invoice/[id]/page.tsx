import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { docsConfig, invoicesEnabled } from '@/lib/docs/config';
import { idr, mayIssue } from '@/lib/docs/invoice-rules';
import { getInvoice } from '@/lib/docs/invoices';
import { DOC_DONE, DOC_ERROR, INVOICE_KIND_TEXT, INVOICE_STATUS } from '@/lib/docs/labels';
import { linkUrl } from '@/lib/docs/link';
import { isUuid, longDate, wibClock, wibDate } from '@/lib/read/format';

import { Act, Area, Field, one, Submit } from '../../../calon-mitra/ui';
import { Notice } from '../../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../../tim-ai/ui';
import { issueInvoiceAction, markPaidAction, voidInvoiceAction } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Invoice' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const stamp = (d: Date) => `${longDate(wibDate(d))} ${wibClock(d)}`;

/** AI-25b: one invoice for Finance: its lines and totals, the link, and the steps (terbitkan, tandai lunas, batalkan). */
export default async function InvoiceDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!invoicesEnabled()) notFound();
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam(`/dokumen/invoice/${isUuid(id) ? id : ''}`);
  const stop = gate(access);
  const crm = stop || access.kind !== 'ok' ? null : await crmAccess(session.token);
  if (stop || access.kind !== 'ok' || !crm || (crm.kind !== 'full' && crm.kind !== 'aggregate')) {
    return (
      <TimFrame section="Dokumen">
        <div className="mt-4">{stop ?? <p>Badan hukum Anda tidak bisa dibaca sekarang.</p>}</div>
      </TimFrame>
    );
  }
  if (!isUuid(id)) notFound();
  const v = await getInvoice(prisma, crm.legalEntities.map((e) => e.id), id);
  const entity = v ? crm.legalEntities.find((e) => e.id === v.legalEntityId) : undefined;
  if (!v || !entity) notFound();
  const act = mayIssue(session.role);
  const own = v.createdBy === session.sub;
  const hidden = { id: v.id, entity: entity.id };
  const url = docsConfig().links && (v.status === 'ISSUED' || v.status === 'PAID') ? linkUrl(v.id, v.linkVersion, process.env, 'i') : null;
  return (
    <TimFrame section="Dokumen">
      <h1 className="type-display mt-4">{v.number ?? 'Draf invoice tanpa nomor'}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Chip kind={v.status === 'PAID' ? 'complete' : v.status === 'ISSUED' ? 'attention' : v.status === 'VOID' ? 'hold' : 'empty'}>{INVOICE_STATUS[v.status] ?? v.status}</Chip>
        <span className="type-caption text-text-2">{`${INVOICE_KIND_TEXT[v.kind]} untuk ${v.billToName}, ${v.billToCity}. Draf dibuat ${stamp(v.createdAt)}.`}</span>
      </div>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={DOC_ERROR} done={DOC_DONE} />

      <h2 className={H2}>Isi</h2>
      <ul className="mt-2 divide-y divide-rule border-y border-rule">
        {v.lines.map((l) => (
          <li key={l.id} className="p-3">
            {l.role === 'AMOUNT' ? `${l.label}: ${l.qty} x ${idr(Number(l.unitIdr))} = ${idr(Number(l.amountIdr))}` : l.claimText}
            <span className="type-caption block text-text-2">{l.sourceLabel}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2">{`Subtotal ${idr(Number(v.subtotalIdr))}, PPN ${v.ppnBp / 100} persen ${idr(Number(v.ppnIdr))}, total ${idr(Number(v.totalIdr))}. Prospektus ${v.prospectusVersionLabel}.`}</p>
      {v.issueDate && v.dueOn ? <p className="mt-1">{`Terbit ${longDate(v.issueDate)}, jatuh tempo ${longDate(v.dueOn)}. Cap dokumen ${(v.snapshotSha256 ?? '').slice(0, 12)}.`}</p> : null}
      {v.bankName ? <p className="mt-1">{`Rekening yang tercetak: ${v.bankName} ${v.accountNumber} a.n. ${v.accountHolder}.`}</p> : null}
      {v.memo ? <p className="mt-1">{`Catatan: ${v.memo}`}</p> : null}
      {v.status === 'PAID' ? <p className="mt-1">{`Lunas ${v.paidOn ? longDate(v.paidOn) : ''}, referensi mutasi ${v.paidRef}.`}</p> : null}
      {v.status === 'VOID' ? <p className="mt-1">{`Dibatalkan: ${v.voidReason}`}</p> : null}
      {url ? (
        <label className="mt-3 block">
          <span className="type-kicker text-label">Tautan untuk calon mitra (salin)</span>
          <input readOnly value={url} className="mt-1 block w-full border border-ink p-2" />
        </label>
      ) : null}

      <h2 className={H2}>Langkah</h2>
      {!act ? <p className="text-text-2">Hanya Keuangan dan SUPER_ADMIN yang menerbitkan, menandai lunas, dan membatalkan.</p> : null}
      {act && v.status === 'DRAFT' ? (
        own && session.role !== 'SUPER_ADMIN' ? (
          <p>Anda yang membuat draf ini, jadi orang lain yang menerbitkannya.</p>
        ) : (
          <Act action={issueInvoiceAction} hidden={hidden}>
            <p className="text-text-2">Menerbitkan memeriksa ulang klaim, prospektus, dan aturan 14 hari, mencetak rekening resmi yang disetujui, lalu memberi nomor. Isinya dibekukan.</p>
            <Field label="Nomor seri faktur pajak (hanya bila PT PKP dengan PPN)" name="pajak" maxLength={40} />
            <Submit>Terbitkan invoice</Submit>
          </Act>
        )
      ) : null}
      {act && v.status === 'ISSUED' ? (
        <>
          {own ? (
            <p>Anda yang membuat invoice ini, jadi orang lain yang menandainya lunas.</p>
          ) : (
            <Act action={markPaidAction} hidden={hidden}>
              <p className="text-text-2">Tandai lunas hanya setelah memeriksa mutasi bank. Jumlah harus sama dengan total; pembayaran sebagian tidak dicatat di sini.</p>
              <Field label="Tanggal bayar (YYYY-MM-DD)" name="tanggal" required defaultValue={wibDate(new Date())} maxLength={10} />
              <Field label="Jumlah (rupiah, tanpa titik)" name="jumlah" required defaultValue={String(v.totalIdr)} maxLength={15} />
              <Field label="Referensi mutasi bank" name="referensi" required maxLength={200} />
              <Submit>Tandai lunas</Submit>
            </Act>
          )}
          <Act action={voidInvoiceAction} hidden={hidden}>
            <Area label="Alasan membatalkan (1 sampai 300 karakter)" name="alasan" required maxLength={300} />
            <Submit tone="secondary">Batalkan invoice</Submit>
          </Act>
        </>
      ) : null}
      <div className="mt-6">
        <Link variant="action" href="/dokumen/invoice">
          Kembali ke daftar invoice
        </Link>
      </div>
    </TimFrame>
  );
}
