import type { Metadata } from 'next';

import { DataState, EmptyNote, Note, type DataStatus } from '@/components/data-state';
import { WarningIcon } from '@/components/icons';
import { Link } from '@/components/ui';
import { loadSeen, recentRevisions, type HoldRead } from '@/lib/approvals/inbox';
import { readHolds } from '@/lib/ringkasan/reads';
import type { ApprovalKind } from '@/lib/approvals/rules';
import { authConfig } from '@/lib/auth/config';
import type { Session } from '@/lib/auth/session';
import { expiringClaims } from '@/lib/claims/read';
import { mayWriteClaim } from '@/lib/claims/rules';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { count, dayMonth, longDate, rupiah, wibClock, wibDate } from '@/lib/read/format';
import { readerFor, Run } from '@/lib/read/load';
import type { PendingApprovals } from '@/lib/read/types';

import { hdItemsOf, itemTime, roleLabel } from '@/lib/ringkasan/hd-items';

import { QUEUES, webLink } from '../screens';
import { gate, openTeam, TimFrame } from '../tim-ai/ui';
import { Detail, type DetailRow } from './detail';
import { BackToList, InboxHeader, InboxList, InboxTabs, PrimaryLink, type ListRow } from './view';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Inbox' };

const KIND_LABEL = { PLAYBOOK: 'Playbook agen', TARGET: 'Target mingguan', FLAG: 'Tanda Keuangan', CLAIM: 'Klaim', CONTENT: 'Naskah konten', SITUS: 'Halaman situs', TEMPLAT: 'Templat dokumen', REKENING: 'Rekening resmi', IKLAN: 'Variasi iklan', PLAFON_AGEN: 'Usulan plafon agen' } as const satisfies Record<ApprovalKind, string>;
/** "17 Nov 16.40" */
const short = (d: Date) => `${dayMonth(wibDate(d))} ${wibClock(d).replace(' WIB', '')}`;
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');

type Row = DetailRow & { createdAt: number; overdue: boolean; count: number; link?: string | null };

/** What waits in hydromart-digital's own queues (refunds, leave ...): counts and links only, read with the reader's own token. */
async function hdQueues(session: Session, now: number): Promise<{ status: DataStatus; data: PendingApprovals | null; webOrigin: string } | null> {
  if (!authConfig()) return null;
  try {
    const { reader, webOrigin } = readerFor(session);
    const view = await new Run(reader, now, session.role, '/inbox').pending();
    return { status: view.status, data: view.data, webOrigin };
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith('NEXT_REDIRECT')) throw e; // the sign-in round, not a failure
    return null;
  }
}

/** HYDROMART's Q-02, read once for the whole list; undefined when it cannot be read, so each item falls back to this app's own hold record. */
async function holdsFor(session: Session, now: number): Promise<HoldRead | undefined> {
  if (!authConfig()) return undefined;
  try {
    const { reader } = readerFor(session);
    const q02 = await readHolds(new Run(reader, now, session.role, '/inbox'));
    return { holds: q02.holds, remembered: q02.view.remembered };
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith('NEXT_REDIRECT')) throw e; // the sign-in round, not a failure
    return undefined;
  }
}

/** AK-4b: everything waiting for a decision, as the Desain Akrab lists it (a list and one item opened). */
export default async function InboxPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam('/inbox');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Inbox">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const now = new Date();
  const at = wibClock(now);
  const crm = await crmAccess(session.token);
  const entityIds = crm.kind === 'full' || crm.kind === 'aggregate' ? crm.legalEntities.map((e) => e.id) : [];
  // Q-02 runs beside the HYDROMART queues; only loadSeen waits for it. A sign-in redirect from holdsFor still propagates.
  const [seen, hd] = await Promise.all([
    holdsFor(session, now.getTime()).then((q02) => loadSeen(prisma, access, now, entityIds, q02).catch(() => null)),
    hdQueues(session, now.getTime()),
  ]);
  // Reminders, computed on read: claims ending soon that live posts still cite. Not an approval: no due time, no escalation.
  const reminders = mayWriteClaim(access) ? (await expiringClaims(prisma, wibDate(now))).filter((c) => c.cited > 0) : [];

  const aiRows: Row[] = (seen ?? []).map((i) => ({
    key: `${i.kind}:${i.id}`,
    kind: i.kind,
    id: i.id,
    kindLabel: KIND_LABEL[i.kind],
    title: i.title,
    meta: `diajukan ${short(i.createdAt)}, jatuh tempo ${short(i.dueAt)}${i.escalatedTo ? `, dieskalasi ke ${i.escalatedTo}` : ''}`,
    mine: i.mine,
    checks: i.checks,
    href: i.href,
    at,
    createdAt: i.createdAt.getTime(),
    overdue: i.overdue,
    count: 1,
  }));
  // AK-AK6b: each waiting HYDROMART item is a row of its own (source "HYDROMART", one link that opens it there); a queue that sent
  // no items, or holds more than it listed, stays one row with the rest of its count. Every row counts in the totals.
  const { items: hdItems, bare } = hdItemsOf(hd?.data?.queues ?? []);
  const hdRows: Row[] = [
    ...hdItems.map((i) => {
      return {
        key: `HD:${i.queue}:${i.id}`,
        kind: 'HD',
        id: i.id,
        kindLabel: 'HYDROMART',
        title: i.title,
        meta: [i.amountRp === null ? null : rupiah(i.amountRp), i.requesterRole ? roleLabel(i.requesterRole) : null, itemTime(i.createdAt)].filter(Boolean).join(', '),
        mine: true,
        checks: [],
        href: '',
        at,
        createdAt: Date.parse(i.createdAt),
        overdue: false,
        count: 1,
        link: hd ? webLink(hd.webOrigin, i.href) : null,
      };
    }),
    ...bare.map(({ queue: x, rest }) => ({
      key: `HD:${x.key}`,
      kind: 'HD',
      id: x.key,
      kindLabel: 'Antrean HYDROMART',
      title: `${count(rest, 'permintaan')} ${QUEUES[x.key] ?? x.key}`,
      meta: x.oldestAt ? `yang tertua diajukan ${short(new Date(x.oldestAt))}` : '',
      mine: true,
      checks: [],
      href: '',
      at,
      createdAt: x.oldestAt ? Date.parse(x.oldestAt) : now.getTime(),
      overdue: false,
      count: rest,
      link: hd ? webLink(hd.webOrigin, x.href) : null,
    })),
  ];
  // AK-7a: posts and ads asked to be revised wait for no decision: only the "Semua" list shows them.
  const revisedRows: Row[] = (await recentRevisions(prisma, now).catch(() => [])).map((r) => ({
    key: `${r.kind}:${r.id}`,
    kind: r.kind,
    id: r.id,
    kindLabel: KIND_LABEL[r.kind],
    title: r.title,
    meta: `v${r.version}, revisi diminta ${short(r.decidedAt)}`,
    mine: false,
    checks: [],
    href: r.href,
    at,
    createdAt: r.decidedAt.getTime(),
    overdue: false,
    count: 0, // a revised item waits for no decision: the tab badges do not count it
    revised: true,
  }));
  const everyRow = [...aiRows, ...hdRows, ...revisedRows];
  const mineRows = everyRow.filter((r) => r.mine);
  const sum = (rs: Row[]) => rs.reduce((n, r) => n + r.count, 0);
  const mineN = sum(mineRows);
  const allN = sum(everyRow);
  const oldest = mineRows.length > 0 ? Math.min(...mineRows.map((r) => r.createdAt)) : now.getTime();

  const tab = one(q.tampil) === 'semua' ? 'semua' : 'saya';
  const shown = tab === 'semua' ? everyRow : mineRows;
  const picked = everyRow.find((r) => r.key === one(q.item));
  const asked = one(q.item) !== '';
  // A named item that is not in what this reader sees gets a state, never another item; with none named, the first of this tab.
  const current = asked ? picked : (shown[0] ?? null);
  const listHref = tab === 'semua' ? '/inbox?tampil=semua' : '/inbox';
  const list: ListRow[] = shown.map((r) => ({
    key: r.key,
    title: r.title,
    meta: [r.kindLabel, r.meta].filter(Boolean).join(', '),
    chip: r.revised ? { kind: 'cool', text: `Revisi diminta ${dayMonth(wibDate(new Date(r.createdAt)))}` } : r.mine ? { kind: r.overdue ? 'failed' : 'attention', text: r.overdue ? 'Menunggu Anda, lewat jatuh tempo' : 'Menunggu Anda' } : { kind: 'plain', text: 'Menunggu pemegang hak' },
    href: `/inbox?${tab === 'semua' ? 'tampil=semua&' : ''}item=${encodeURIComponent(r.key)}`,
    current: r.key === current?.key,
  }));
  const back = { count: allN, href: listHref };

  // Called as a function, not as <Detail />: it reads the item from the database, and the page waits for it either way.
  const opened = asked && !current ? <Missing back={back} /> : current ? current.kind === 'HD' ? <HdDetail row={current} back={back} /> : await Detail({ row: current, who: session.sub, access, back }) : null;
  const hdNote =
    hd === null ? (
      <Note title="Antrean HYDROMART belum bisa dibaca" icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
        Yang terlihat di sini hanya permintaan AI. Muat ulang sebentar lagi.
      </Note>
    ) : hd.data === null ? (
      <DataState status={hd.status} />
    ) : null;

  const line =
    seen === null
      ? 'Daftar persetujuan tidak bisa dibaca sekarang.'
      : mineN > 0
        ? `${mineN} permintaan menunggu Anda. Yang tertua dari ${short(new Date(oldest))}.`
        : 'Tidak ada permintaan yang menunggu Anda.';
  return (
    <TimFrame section="Inbox" now={now.getTime()}>
      <InboxHeader line={line} at={at} />
      {seen === null ? (
        <div className="mt-4">
          <Note title="Daftar persetujuan tidak bisa dibaca sekarang" icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
            Muat ulang sebentar lagi. Tidak ada yang diputuskan atas nama Anda.
          </Note>
        </div>
      ) : (
        <div className="mt-4 grid gap-6 @min-[64rem]:grid-cols-[22rem_minmax(0,1fr)]">
          <div className={`flex min-w-0 flex-col gap-3 ${asked ? 'hidden @min-[64rem]:flex' : ''}`}>
            <InboxTabs tab={tab} mine={mineN} all={allN} hrefs={{ saya: '/inbox', semua: '/inbox?tampil=semua' }} />
            {hdNote}
            {list.length > 0 ? (
              <InboxList rows={list} label="Permintaan persetujuan" />
            ) : (
              <EmptyNote title="Tidak ada yang menunggu keputusan Anda">Persetujuan baru muncul di sini begitu diajukan.</EmptyNote>
            )}
          </div>
          <div className={`min-w-0 ${asked ? '' : 'hidden @min-[64rem]:block'}`}>
            {opened}
          </div>
        </div>
      )}
      {reminders.length > 0 ? (
        <>
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Pengingat</h2>
          <ul className="mt-2 divide-y divide-rule border-y border-rule">
            {reminders.map((c) => (
              <li key={c.id} className="py-3">
                <Link variant="action" href={`/klaim/${c.id}`}>
                  {c.text}
                </Link>
                <p className="text-text-2">{`Klaim berakhir ${longDate(c.validTo)} dan dikutip ${c.cited} naskah. Ganti atau perpanjang sebelum hari itu.`}</p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </TimFrame>
  );
}

/** An HYDROMART queue opened: a short card and the one button to where it is decided. No "Tolak": HYDROMART decides. */
function HdDetail({ row, back }: { row: Row; back: { count: number; href: string } }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BackToList {...back} />
      <section className="flex flex-col gap-3 rounded-hm bg-paper p-4">
        <h2 className="type-h2">{row.title}</h2>
        <p className="type-caption text-text-2">{[row.kindLabel, row.meta].filter(Boolean).join(', ')}</p>
        <p>{row.count > 1 ? 'Antrean ini diputuskan di HYDROMART, bukan di AI web. Di sini Anda hanya melihat jumlahnya.' : 'Permintaan ini diputuskan di HYDROMART, bukan di AI web. Di sini Anda hanya membukanya.'}</p>
        {row.link ? <PrimaryLink href={row.link}>Setujui di HYDROMART</PrimaryLink> : <p>Tautan antrean ini tidak bisa dibuka dari sini.</p>}
      </section>
    </div>
  );
}

/** ?item names nothing this reader sees: say so, and the way back. */
function Missing({ back }: { back: { count: number; href: string } }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BackToList {...back} />
      <Note title="Permintaan tidak ditemukan atau sudah diputuskan" icon={<WarningIcon />}>
        <Link variant="action" href={back.href}>
          Kembali ke daftar
        </Link>
      </Note>
    </div>
  );
}
