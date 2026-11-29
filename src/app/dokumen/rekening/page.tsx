import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { maskAccount, maySeeFullAccount, mayEnterAccount } from '@/lib/docs/accounts';
import { invoicesEnabled } from '@/lib/docs/config';
import { ACCOUNT_STATUS, DOC_DONE, DOC_ERROR } from '@/lib/docs/labels';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { longDate } from '@/lib/read/format';

import { one } from '../../calon-mitra/ui';
import { Notice } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { AccountForm } from './form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Rekening resmi' };

const OPEN = ['DRAFT', 'PENDING'];

/** AI-25a: the official bank account of each legal entity. Closed (404) until INVOICES_ENABLED is set. */
export default async function RekeningPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!invoicesEnabled()) notFound();
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam('/dokumen/rekening');
  const stop = gate(access);
  const crm = stop || access.kind !== 'ok' ? null : await crmAccess(session.token);
  if (stop || access.kind !== 'ok' || !crm || (crm.kind !== 'full' && crm.kind !== 'aggregate')) {
    return (
      <TimFrame section="Dokumen">
        <div className="mt-4">{stop ?? <p>Badan hukum Anda tidak bisa dibaca sekarang.</p>}</div>
      </TimFrame>
    );
  }
  const ids = crm.legalEntities.map((e) => e.id);
  const enter = mayEnterAccount(session.role, access);
  const full = maySeeFullAccount(session.role);
  const rows = await withLegalEntities(prisma, ids, (tx) => tx.officialAccount.findMany({ orderBy: { createdAt: 'desc' } }));
  return (
    <TimFrame section="Dokumen">
      <h1 className="type-display mt-4">Rekening resmi PT</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Satu rekening resmi per badan hukum, atas nama PT itu sendiri. Keuangan mengisi, orang lain dengan hak aiTeamManage menyetujui lewat Inbox. Rekening yang disetujui tidak diubah: perubahan adalah versi baru, dan persetujuannya membunyikan alarm. Hanya rekening yang disetujui yang boleh tampil di dokumen. Isi yang sama juga ada di HYDROMART, menu HQ, Badan hukum: jaga keduanya sama.
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={DOC_ERROR} done={DOC_DONE} />
      {crm.legalEntities.map((e) => {
        const mine = rows.filter((r) => r.legalEntityId === e.id);
        return (
          <section key={e.id} className="mt-6 border-t border-ink pt-4">
            <h2 className="type-h2">{e.name}</h2>
            {mine.length === 0 ? <p className="mt-2 text-text-2">Belum ada rekening.</p> : null}
            <ul className="mt-2 divide-y divide-rule border-y border-rule">
              {mine.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 p-3">
                  <Link variant="action" href={`/dokumen/rekening/${r.id}`}>{`${r.bankName} ${full ? r.accountNumber : maskAccount(r.accountNumber)}, a.n. ${r.accountHolder}`}</Link>
                  <Chip kind={r.status === 'APPROVED' ? 'complete' : r.status === 'PENDING' ? 'attention' : 'empty'}>{ACCOUNT_STATUS[r.status] ?? r.status}</Chip>
                  <span className="type-caption text-text-2">{`berlaku ${longDate(r.effectiveFrom)}`}</span>
                </li>
              ))}
            </ul>
            {enter && !mine.some((r) => OPEN.includes(r.status)) ? (
              <>
                <h3 className="type-h3 mt-4">Versi baru</h3>
                <AccountForm entity={e.id} holderHint={e.name} />
              </>
            ) : null}
          </section>
        );
      })}
    </TimFrame>
  );
}
