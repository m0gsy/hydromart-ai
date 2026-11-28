import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip, EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { getProspect } from '@/lib/crm/queries';
import { lastRuns } from '@/lib/crm/simulation';
import { prisma } from '@/lib/db';
import { docsConfig, quotesEnabled } from '@/lib/docs/config';
import { DOC_DONE, DOC_ERROR, KIND_TEXT, QUOTE_STATUS } from '@/lib/docs/labels';
import { linkUrl } from '@/lib/docs/link';
import { listQuotes } from '@/lib/docs/quotes';
import { defaultValidDays, DOC_KINDS, NOTE_MAX, type SnapshotItem } from '@/lib/docs/rules';
import { getDocSettings } from '@/lib/docs/settings';
import { isUuid, longDate, weekdayName, wibClock, wibDate } from '@/lib/read/format';
import { quoteWaOff } from '@/lib/wa/sales/docs';

import { Preview } from '../../../dokumen/preview';
import { Notice } from '../../../klaim/ui';
import { Act, Area, blocked, CrmFrame, one, openCrm, Pick, Submit } from '../../ui';
import { createQuoteAction, sendQuoteAction, sendQuoteWaAction, withdrawQuoteAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Penawaran' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const DAYS = { '7': '7 hari', '14': '14 hari', '30': '30 hari' };
const stamp = (d: Date) => `${longDate(wibDate(d))} ${wibClock(d)}`;
const KINDS = Object.fromEntries(DOC_KINDS.map((k) => [k, KIND_TEXT[k]!]));

/** The public link of a sent quote (AI-24b) and what the calon mitra did with it; nothing but a note while DOC_LINKS_MODE is not ready. */
function LinkBox({ quote }: { quote: { id: string; linkVersion: number; openCount: number; firstOpenedAt: Date | null; lastOpenedAt: Date | null } }) {
  const cfg = docsConfig();
  const url = cfg.links ? linkUrl(quote.id, quote.linkVersion) : null;
  return (
    <div className="mt-3">
      {url ? (
        <label className="block">
          <span className="type-kicker text-label">Tautan untuk calon mitra (salin, berlaku sampai tanggal di atas)</span>
          <input readOnly value={url} className="mt-1 block w-full border border-ink p-2" />
        </label>
      ) : (
        <p className="text-text-2">{cfg.missing.length ? `Tautan belum siap: isi ${cfg.missing.join(', ')}.` : 'Tautan publik belum dibuka (DOC_LINKS_MODE).'}</p>
      )}
      <p className="mt-1 text-text-2">{quote.openCount > 0 && quote.firstOpenedAt && quote.lastOpenedAt ? `Dibuka ${quote.openCount} kali, pertama ${stamp(quote.firstOpenedAt)}, terakhir ${stamp(quote.lastOpenedAt)}.` : 'Belum dibuka.'}</p>
    </div>
  );
}

/** "Kirim lagi mulai Senin 08.00 WIB" from the ISO moment the action sent back; the generic reason when it is missing. */
function waitText(iso: string | undefined): string {
  const at = iso ? new Date(iso) : null;
  return at && !Number.isNaN(at.getTime()) ? `${DOC_ERROR.WA_WAIT} Kirim lagi mulai ${weekdayName(wibDate(at))} ${longDate(wibDate(at))} ${wibClock(at)} WIB.` : DOC_ERROR.WA_WAIT;
}

/** AI-24a: the quotes and proposals of one calon mitra. AI-24b adds the public link and the receipt counters. */
export default async function PenawaranPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!quotesEnabled()) notFound();
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { access } = await openCrm(`/calon-mitra/${isUuid(id) ? id : ''}/penawaran`);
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
  const quotes = await listQuotes(prisma, entityIds, id);
  const wanted = one(q.q);
  const shown = (wanted && isUuid(wanted) ? quotes.find((x) => x.id === wanted) : undefined) ?? quotes[0] ?? null;
  const active = p.handovers.find((h) => h.status === 'ACTIVE') ?? null;
  const runs = await lastRuns(prisma, entityIds, id);
  const settings = await getDocSettings(prisma, entityIds, p.legalEntityId);
  const day = one(q.d);
  const refusal = one(q.e);
  const errors = {
    ...DOC_ERROR,
    CLAIM_ENDS_SOON: day && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) ? `Angka berakhir pada ${longDate(day)}, pilih masa berlaku yang lebih pendek.` : DOC_ERROR.CLAIM_ENDS_SOON,
    WA_WAIT: waitText(day),
    LABEL_MISMATCH: `Angka mengikuti prospektus ${one(q.a) ?? '?'}, yang diserahkan ${one(q.b) ?? '?'}.`,
  };
  const items = shown ? (shown.snapshot as unknown as SnapshotItem[]) : [];
  return (
    <CrmFrame access={access}>
      {back}
      <h1 className="type-display mt-2">Penawaran dan proposal</h1>
      <p className="mt-1 text-text-2">{`${p.fullName}. Angka diambil dari klaim yang disetujui hari ini dan dibekukan saat Kirim. Dokumen ini bukan perjanjian dan bukan permintaan pembayaran.`}</p>
      <Notice e={refusal} ok={one(q.ok)} errors={errors} done={DOC_DONE} />
      <p className="mt-3">{active ? `Prospektus aktif: ${active.versionLabel}, diserahkan ${longDate(active.handedOn)}.` : 'Belum ada prospektus aktif yang diserahkan. Catat penyerahan prospektus dulu.'}</p>

      <h2 className={H2}>Buat penawaran</h2>
      <Act action={createQuoteAction} hidden={{ id }}>
        <Pick label="Jenis" name="kind" options={KINDS} defaultValue="QUOTE" />
        <Pick label="Masa berlaku" name="hari" options={DAYS} defaultValue={String(defaultValidDays(settings.quoteValidDays))} />
        <Pick
          label="Simulasi yang dilampirkan (opsional)"
          name="simulasi"
          options={Object.fromEntries(runs.map((r) => [r.id, `${r.package === 'OWNER' ? 'Paket Owner' : 'Paket Grup'}, ${stamp(r.createdAt)}`]))}
          empty="Tanpa simulasi"
        />
        <Area label={`Catatan Sales (opsional, paling banyak ${NOTE_MAX} karakter, tanpa angka)`} name="catatan" maxLength={NOTE_MAX} />
        <div>
          <Submit>Buat draf dari angka hari ini</Submit>
        </div>
      </Act>

      <h2 className={H2}>Daftar</h2>
      {quotes.length === 0 ? <p className="mt-2 text-text-2">Belum ada penawaran untuk calon mitra ini.</p> : null}
      <ul className="mt-2 divide-y divide-rule border-y border-rule">
        {quotes.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-2 p-3">
            <Link variant="action" href={`/calon-mitra/${id}/penawaran?q=${x.id}`}>{`${KIND_TEXT[x.kind]} templat ${x.templateNumber}, dibuat ${stamp(x.createdAt)}`}</Link>
            <Chip kind={x.status === 'SENT' || x.status === 'ACCEPTED' ? 'complete' : x.status === 'WITHDRAWN' || x.status === 'EXPIRED' ? 'hold' : 'empty'}>{QUOTE_STATUS[x.status] ?? x.status}</Chip>
          </li>
        ))}
      </ul>

      {shown ? (
        <>
          <h2 className={H2}>{`${KIND_TEXT[shown.kind]}, ${QUOTE_STATUS[shown.status]}`}</h2>
          <p className="mt-2 text-text-2">
            {`Prospektus ${shown.prospectusVersionLabel}. Tanda tangan perjanjian paling cepat ${longDate(shown.earliestSignOn)}. Berlaku sampai ${longDate(shown.validUntil)}.`}
            {shown.sentAt ? ` Terkirim ${stamp(shown.sentAt)}. Cap dokumen ${shown.snapshotSha256.slice(0, 12)}.` : ''}
          </p>
          {shown.note ? <p className="mt-1">{`Catatan: ${shown.note}`}</p> : null}
          {shown.status === 'WITHDRAWN' && shown.withdrawReason ? <p className="mt-1">{`Ditarik: ${shown.withdrawReason}`}</p> : null}
          {shown.status === 'ACCEPTED' && shown.acceptedAt && shown.acceptedName ? <p className="mt-1">{`Diterima ${longDate(wibDate(shown.acceptedAt))} oleh ${shown.acceptedName}.`}</p> : null}
          {shown.status === 'SENT' || shown.status === 'ACCEPTED' ? <LinkBox quote={shown} /> : null}
          {shown.status === 'SENT' ? (
            quoteWaOff() ? (
              <p className="mt-3 text-text-2">{`Kirim lewat WhatsApp tidak tersedia: ${DOC_ERROR.WA_OFF}`}</p>
            ) : (
              <Act action={sendQuoteWaAction} hidden={{ id, q: shown.id }}>
                <p className="text-text-2">{`Tautan dikirim ke nomor utama calon mitra lewat nomor 3, hanya bila ia sudah menekan "Boleh", di jam kirim dan di bawah batas pesan. ${shown.sentVia === 'WHATSAPP' ? 'Sudah pernah diantrekan lewat WhatsApp (terkirim bila jam kirim dan persetujuan masih berlaku).' : ''}`}</p>
                <div>
                  <Submit tone="secondary">Kirim lewat WhatsApp</Submit>
                </div>
              </Act>
            )
          ) : null}
          <Preview items={items} label={shown.prospectusVersionLabel} />
          {shown.status === 'DRAFT' ? (
            <Act action={sendQuoteAction} hidden={{ id, q: shown.id }}>
              <p className="text-text-2">Kirim memeriksa ulang klaim, prospektus aktif, dan kata, lalu membekukan isinya. Tautan publik muncul di sini setelah terkirim.</p>
              <Pick label="Masa berlaku" name="hari" options={DAYS} defaultValue={String(defaultValidDays(settings.quoteValidDays))} />
              <div>
                <Submit>Kirim penawaran</Submit>
              </div>
            </Act>
          ) : null}
          {shown.status === 'DRAFT' || shown.status === 'SENT' || shown.status === 'ACCEPTED' ? (
            <Act action={withdrawQuoteAction} hidden={{ id, q: shown.id }}>
              <Area label="Alasan menarik (1 sampai 300 karakter)" name="alasan" required maxLength={300} />
              <Submit tone="secondary">Tarik penawaran</Submit>
            </Act>
          ) : null}
        </>
      ) : null}
    </CrmFrame>
  );
}
