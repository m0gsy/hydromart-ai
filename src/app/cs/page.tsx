import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip, EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { dayMonth, wibClock, wibDate } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';
import { listConversations } from '@/lib/wa/cs';
import { firstWord, isTab, maskPhone, preview, waitKind, waitText, type Tab } from '@/lib/wa/cs-rules';

import { one } from '../calon-mitra/ui';
import { CapBanner, CsFrame, CsNav, csGate, notReady, openCs, Result, StateChip } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Inbox CS' };

const SINCE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const at = (d: Date) => `${dayMonth(wibDate(d))}, ${wibClock(d)}`;

/** AI-11: the queue of WhatsApp chats handed to CS. Numbers are masked and the shared queue shows no text. */
export default async function CsPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openCs('/cs');
  const stop = csGate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <CsFrame>
        <div className="mt-4">{stop}</div>
      </CsFrame>
    );
  }
  const cfg = waConfig();
  if (!cfg.ready) {
    return (
      <CsFrame>
        <div className="mt-4">{notReady(access.manage)}</div>
      </CsFrame>
    );
  }
  const tab: Tab = isTab(one(q.tab)) ? (one(q.tab) as Tab) : 'menunggu';
  const since = one(q.setelah);
  const listing = await listConversations({ db: prisma, cfg }, { id: access.accountId }, tab, since && SINCE.test(since) ? new Date(since) : null);
  return (
    <CsFrame>
      <h1 className="type-display mt-4">Inbox CS</h1>
      <p className="mt-2 text-text-2">
        Percakapan WhatsApp nomor 2 yang diserahkan bot ke tim CS. Nomor ditutupi; buka percakapan untuk membaca dan menjawab.
      </p>
      <CapBanner level={listing?.banner ?? null} />
      <Result e={one(q.e)} ok={one(q.ok)} />
      <CsNav current={tab} manage={access.manage} />
      {listing ? (
        <>
          <p className="mt-4" aria-label="Ringkasan antrean">
            Menunggu {listing.waiting} · Terlama {listing.oldest === null ? '-' : `${listing.oldest} mnt kerja`} · Dijawab hari ini {listing.answeredToday}
          </p>
          {listing.rows.length === 0 ? (
            <div className="mt-4">
              <EmptyNote title="Tidak ada percakapan yang menunggu" />
            </div>
          ) : (
            <div className="mt-4">
              <DenseTable
                columns={[
                  { key: 'who', label: 'Pelanggan' },
                  { key: 'state', label: 'Status' },
                  { key: 'wait', label: 'Menunggu' },
                  { key: 'unread', label: 'Belum dibaca', numeric: true },
                  { key: 'last', label: tab === 'saya' ? 'Pesan terakhir' : 'Terakhir' },
                  { key: 'by', label: 'Dipegang' },
                ]}
                rows={listing.rows.map((r) => ({
                  id: r.id,
                  cells: {
                    who: (
                      <Link variant="action" href={`/cs/${r.id}`}>
                        {maskPhone(r.phone)} · {firstWord(r.profileName)}
                      </Link>
                    ),
                    state: <StateChip state={r.state} />,
                    wait: r.waitMinutes === null ? '-' : <Chip kind={waitKind(r.waitMinutes)}>{waitText(r.waitMinutes)}</Chip>,
                    unread: r.unread > 0 ? String(r.unread) : '-',
                    last: tab === 'saya' ? preview(r.preview) : at(r.closedAt ?? r.lastMessageAt),
                    by: r.assignedName ?? '-',
                  },
                }))}
              />
            </div>
          )}
          {listing.next ? (
            <div className="mt-4">
              <Link variant="action" arrow href={`/cs?tab=${tab}&setelah=${encodeURIComponent(listing.next)}`}>
                Berikutnya
              </Link>
            </div>
          ) : null}
        </>
      ) : null}
    </CsFrame>
  );
}
