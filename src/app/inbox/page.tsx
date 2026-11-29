import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { loadInbox } from '@/lib/approvals/inbox';
import { expiringClaims } from '@/lib/claims/read';
import { mayWriteClaim } from '@/lib/claims/rules';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { dayMonth, longDate, wibClock, wibDate } from '@/lib/read/format';

import { gate, openTeam, TimFrame } from '../tim-ai/ui';
import { InboxItem, type InboxRow } from './item';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Inbox' };

const KIND_LABEL = { PLAYBOOK: 'Playbook agen', TARGET: 'Target mingguan', FLAG: 'Tanda Keuangan', CLAIM: 'Klaim', CONTENT: 'Naskah konten', SITUS: 'Halaman situs', TEMPLAT: 'Templat dokumen', REKENING: 'Rekening resmi', IKLAN: 'Variasi iklan' } as const;
const when = (d: Date) => `${dayMonth(wibDate(d))}, ${wibClock(d)}`;

/** AI-12b: everything waiting for the signed-in person's decision, with its due time and checks. */
export default async function InboxPage() {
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
  const crm = await crmAccess(session.token);
  const entityIds = crm.kind === 'full' || crm.kind === 'aggregate' ? crm.legalEntities.map((e) => e.id) : [];
  const rows: InboxRow[] = (await loadInbox(prisma, access, now, entityIds)).map((i) => ({
    key: `${i.kind}:${i.id}`,
    kindLabel: KIND_LABEL[i.kind],
    title: i.title,
    created: when(i.createdAt),
    due: when(i.dueAt),
    overdue: i.overdue,
    escalatedTo: i.escalatedTo,
    href: i.href,
    checks: i.checks,
  }));
  // Reminders, computed on read: claims ending soon that live posts still cite. Not an approval: no due time, no escalation.
  const reminders = mayWriteClaim(access) ? (await expiringClaims(prisma, wibDate(now))).filter((c) => c.cited > 0) : [];
  return (
    <TimFrame section="Inbox" now={now.getTime()}>
      <h1 className="type-display mt-4">Inbox</h1>
      <p className="mt-2 text-text-2">Yang menunggu keputusan Anda, yang paling cepat jatuh tempo di atas. Keputusannya dibuat di layar Tim AI, Klaim, atau Konten.</p>
      {rows.length === 0 ? (
        <div className="mt-4">
          <Note title="Tidak ada yang menunggu keputusan Anda">Persetujuan baru muncul di sini begitu diajukan.</Note>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-rule border-y border-rule">
          {rows.map((row) => (
            <InboxItem key={row.key} row={row} />
          ))}
        </ul>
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
