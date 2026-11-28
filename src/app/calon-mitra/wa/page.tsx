import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip, EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { dayMonth, wibClock, wibDate } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';
import { firstWord, maskPhone, preview } from '@/lib/wa/cs-rules';
import { listSales, salesCounts } from '@/lib/wa/sales/inbox';
import { isSalesTab, SLA_KIND, SLA_TEXT, type SalesTab } from '@/lib/wa/sales/inbox-rules';
import { windowLeft } from '@/lib/wa/window';

import { CrmFrame, one, openCrm, SubNav } from '../ui';
import { SalesStateChip, waGate, WaResult, WaTabs } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'WhatsApp nomor 3' };

const SINCE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const at = (d: Date) => `${dayMonth(wibDate(d))}, ${wibClock(d)}`;

/**
 * SA-3: the Sales inbox of number 3 inside the CRM. `full` sees names and chips (the number masked, text only on
 * "Saya"); `aggregate` sees counts only; everyone else sees nothing. Chats of number 2 are in another legal entity
 * and never appear here.
 */
export default async function SalesInboxPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm('/calon-mitra/wa');
  const cfg = waConfig(process.env, 'SALES');
  const stop = waGate(access, cfg);
  if (stop || !cfg.ready || (access.kind !== 'full' && access.kind !== 'aggregate')) {
    return (
      <CrmFrame access={access}>
        <SubNav access={access} current="wa" />
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const deps = { db: prisma, cfg };
  if (access.kind === 'aggregate') {
    const counts = await salesCounts(deps);
    return (
      <CrmFrame access={access}>
        <SubNav access={access} current="wa" />
        <h1 className="type-display mt-4">WhatsApp nomor 3</h1>
        <p className="mt-2 text-text-2">Peran Anda hanya boleh melihat jumlah. Nama, nomor, dan isi percakapan tidak ditampilkan.</p>
        <p className="mt-4" aria-label="Ringkasan antrean">
          Menunggu Sales {counts?.waiting ?? 0} · Dipegang Sales {counts?.withSales ?? 0} · Lewat 30 mnt kerja {counts?.late ?? 0}
        </p>
      </CrmFrame>
    );
  }
  const tab: SalesTab = isSalesTab(one(q.tab)) ? (one(q.tab) as SalesTab) : 'antrean';
  const since = one(q.setelah);
  const listing = await listSales(deps, { id: session.sub }, tab, since && SINCE.test(since) ? new Date(since) : null);
  const now = new Date();
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="wa" />
      <h1 className="type-display mt-4">WhatsApp nomor 3</h1>
      <p className="mt-2 text-text-2">Percakapan calon mitra di WhatsApp nomor 3. Nomor ditutupi; buka percakapan untuk membaca, menjawab, dan melihat nomor.</p>
      <WaResult e={one(q.e)} ok={one(q.ok)} />
      <WaTabs current={tab} />
      {listing ? (
        <>
          <p className="mt-4" aria-label="Ringkasan antrean">
            Menunggu {listing.waiting} · Terlama {listing.oldest === null ? '-' : `${listing.oldest} mnt kerja`}
          </p>
          {listing.rows.length === 0 ? (
            <div className="mt-4">
              <EmptyNote title="Tidak ada percakapan di tab ini" />
            </div>
          ) : (
            <div className="mt-4">
              <DenseTable
                columns={[
                  { key: 'who', label: 'Calon mitra' },
                  { key: 'state', label: 'Status' },
                  { key: 'sla', label: 'SLA' },
                  { key: 'window', label: 'Jendela 24 jam' },
                  { key: 'unread', label: 'Belum dibaca', numeric: true },
                  { key: 'last', label: tab === 'saya' ? 'Pesan terakhir' : 'Terakhir' },
                  { key: 'by', label: 'Dipegang' },
                ]}
                rows={listing.rows.map((r) => {
                  const left = windowLeft(r.windowUntil, now);
                  return {
                    id: r.id,
                    cells: {
                      who: (
                        <Link variant="action" href={`/calon-mitra/wa/${r.id}`}>
                          {maskPhone(r.phone)} · {r.prospectName ? firstWord(r.prospectName) : firstWord(r.profileName)}
                        </Link>
                      ),
                      state: (
                        <span className="flex flex-wrap items-center gap-1">
                          <SalesStateChip state={r.state} />
                          {r.stopped ? <Chip kind="hold">STOP</Chip> : null}
                          {r.unaccompanied && r.state !== 'CLOSED' ? <Chip kind="empty">Belum didampingi</Chip> : null}
                          {r.automationPaused ? <Chip kind="note">Otomatisasi dijeda</Chip> : null}
                        </span>
                      ),
                      sla: r.level === null ? '-' : <Chip kind={SLA_KIND[r.level]}>{SLA_TEXT[r.level]}</Chip>,
                      window: left ? `sisa ${left}` : 'tertutup',
                      unread: r.unread > 0 ? String(r.unread) : '-',
                      last: tab === 'saya' ? preview(r.preview) : at(r.lastMessageAt),
                      by: r.assignedName ?? '-',
                    },
                  };
                })}
              />
            </div>
          )}
          {listing.next ? (
            <div className="mt-4">
              <Link variant="action" arrow href={`/calon-mitra/wa?tab=${tab}&setelah=${encodeURIComponent(listing.next)}`}>
                Berikutnya
              </Link>
            </div>
          ) : null}
        </>
      ) : null}
    </CrmFrame>
  );
}
