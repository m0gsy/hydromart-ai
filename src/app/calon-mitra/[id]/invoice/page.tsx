import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip, EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { getProspect } from '@/lib/crm/queries';
import { prisma } from '@/lib/db';
import { docsConfig, invoicesEnabled } from '@/lib/docs/config';
import { idr, MEMO_MAX, regularFrom } from '@/lib/docs/invoice-rules';
import { feeClaims, listInvoices } from '@/lib/docs/invoices';
import { DOC_DONE, DOC_ERROR, INVOICE_KIND_TEXT, INVOICE_STATUS } from '@/lib/docs/labels';
import { linkUrl } from '@/lib/docs/link';
import { isUuid, longDate, wibDate } from '@/lib/read/format';

import { Notice } from '../../../klaim/ui';
import { Act, Area, blocked, CrmFrame, one, openCrm, Pick, Submit } from '../../ui';
import { createInvoiceAction, discardInvoiceAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Invoice' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';

/** AI-25b: the invoices of one calon mitra. Sales drafts here; Finance issues, marks paid and voids on /dokumen/invoice. */
export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!invoicesEnabled()) notFound();
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { access } = await openCrm(`/calon-mitra/${isUuid(id) ? id : ''}/invoice`);
  const stop = blocked(access, false);
  if (stop || access.kind !== 'full') {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const entityIds = access.legalEntities.map((e) => e.id);
  const p = await getProspect(prisma, entityIds, id);
  const back = (
    <p className="mt-4">
      <Link variant="action" href={`/calon-mitra/${id}`}>
        Kembali ke calon mitra
      </Link>
    </p>
  );
  if (!p) {
    return (
      <CrmFrame access={access}>
        {back}
        <div className="mt-4">
          <EmptyNote title="Calon mitra tidak ditemukan di badan hukum Anda" />
        </div>
      </CrmFrame>
    );
  }
  const today = wibDate(new Date());
  const [invoices, fees] = await Promise.all([listInvoices(prisma, entityIds, id), feeClaims(prisma, entityIds, today)]);
  const active = p.handovers.find((h) => h.status === 'ACTIVE') ?? null;
  const day = one(q.d);
  const errors = {
    ...DOC_ERROR,
    TOO_EARLY: day && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) ? `Invoice biasa baru boleh diterbitkan mulai ${longDate(day)}, 14 hari setelah prospektus diserahkan. Biaya pendaftaran boleh lebih awal.` : DOC_ERROR.TOO_EARLY,
    LABEL_MISMATCH: `Angka mengikuti prospektus ${one(q.a) ?? '?'}, yang diserahkan ${one(q.b) ?? '?'}.`,
  };
  const cfg = docsConfig();
  return (
    <CrmFrame access={access}>
      {back}
      <h1 className="type-display mt-2">Invoice</h1>
      <p className="mt-1 text-text-2">{`${p.fullName}. Angka hanya dari klaim resmi yang disetujui dan lolos tinjauan hukum. Invoice ini bukan faktur pajak. Keuangan yang menerbitkannya dan menandai lunas setelah memeriksa mutasi bank.`}</p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={errors} done={DOC_DONE} />
      <p className="mt-3">
        {active
          ? `Prospektus aktif: ${active.versionLabel}, diserahkan ${longDate(active.handedOn)}. Biaya pendaftaran boleh ditagih kapan saja; invoice biasa mulai ${longDate(regularFrom(active.handedOn))}.`
          : 'Belum ada prospektus aktif yang diserahkan. Catat penyerahan prospektus dulu.'}
      </p>

      <h2 className={H2}>Buat draf invoice</h2>
      <Act action={createInvoiceAction} hidden={{ id }}>
        <Pick label="Jenis" name="kind" options={INVOICE_KIND_TEXT} defaultValue="BOOKING_FEE" />
        <fieldset className="border border-rule p-3">
          <legend className="type-label text-ink">Untuk invoice biasa: pilih klaim biaya dari prospektus</legend>
          {fees.length === 0 ? <p className="text-text-2">Belum ada klaim biaya yang disetujui dan lolos tinjauan hukum.</p> : null}
          {fees.map((c) => (
            <label key={c.id} className="mt-2 flex items-start gap-2">
              <input type="checkbox" name="klaim" value={c.id} className="mt-1" />
              <span>{`${c.text} (${c.sourceLabel})`}</span>
            </label>
          ))}
          <p className="mt-2 text-text-2">Biaya pendaftaran tidak memakai pilihan ini: angka dan wording pengembaliannya otomatis dari dua klaim resminya.</p>
        </fieldset>
        <Area label={`Catatan (opsional, paling banyak ${MEMO_MAX} karakter, tanpa angka)`} name="catatan" maxLength={MEMO_MAX} />
        <div>
          <Submit>Buat draf dari klaim hari ini</Submit>
        </div>
      </Act>

      <h2 className={H2}>Daftar</h2>
      {invoices.length === 0 ? <p className="mt-2 text-text-2">Belum ada invoice untuk calon mitra ini.</p> : null}
      <ul className="mt-2 divide-y divide-rule border-y border-rule">
        {invoices.map((i) => {
          const url = cfg.links && (i.status === 'ISSUED' || i.status === 'PAID') ? linkUrl(i.id, i.linkVersion, process.env, 'i') : null;
          return (
            <li key={i.id} className="p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span>{`${i.number ?? 'Draf tanpa nomor'}, ${INVOICE_KIND_TEXT[i.kind]}, total ${idr(Number(i.totalIdr))}`}</span>
                <Chip kind={i.status === 'PAID' ? 'complete' : i.status === 'ISSUED' ? 'attention' : i.status === 'VOID' ? 'hold' : 'empty'}>{INVOICE_STATUS[i.status] ?? i.status}</Chip>
                {i.dueOn ? <span className="type-caption text-text-2">{`jatuh tempo ${longDate(i.dueOn)}`}</span> : null}
              </div>
              {url ? (
                <label className="mt-2 block">
                  <span className="type-kicker text-label">Tautan untuk calon mitra (salin)</span>
                  <input readOnly value={url} className="mt-1 block w-full border border-ink p-2" />
                </label>
              ) : null}
              {i.status === 'DRAFT' ? (
                <Act action={discardInvoiceAction} hidden={{ id, i: i.id }}>
                  <Submit tone="secondary">Buang draf</Submit>
                </Act>
              ) : null}
            </li>
          );
        })}
      </ul>
    </CrmFrame>
  );
}
