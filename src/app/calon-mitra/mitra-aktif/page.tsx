import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { docsConfig } from '@/lib/docs/config';
import { DOC_DONE, DOC_ERROR } from '@/lib/docs/labels';
import { eligiblePartners } from '@/lib/upsell/eligible';
import { longDate, wibDate } from '@/lib/read/format';

import { Notice } from '../../klaim/ui';
import { Act, blocked, CrmFrame, one, openCrm, Pick, Submit, SubNav } from '../ui';
import { offerUpsellAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Mitra aktif' };

const DAYS = { '7': '7 hari', '14': '14 hari', '30': '30 hari' };

/** AI-28: the active partners who may be offered something more now. Closed (404) until UPSELL_ENABLED is set; names and "Tawarkan" only for `full` access. */
export default async function MitraAktifPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!docsConfig().upsell) notFound();
  const q = (await searchParams) ?? {};
  const { access } = await openCrm('/calon-mitra/mitra-aktif');
  const stop = blocked(access, true);
  if (stop || (access.kind !== 'full' && access.kind !== 'aggregate')) {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const { partners, capped } = await eligiblePartners(prisma, access.legalEntities.map((e) => e.id));
  const template = await prisma.quoteTemplate.findFirst({ where: { kind: 'UPSELL', status: 'APPROVED' }, select: { title: true } });
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="mitra-aktif" />
      <h1 className="type-display mt-4">Mitra aktif yang bisa ditawari</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Depot sudah berjalan 90 hari atau lebih, mitra sudah menekan &quot;Boleh&quot; untuk pesan pemasaran, tidak ada penahanan mutu, temuan keuangan terbuka, atau tagihan tertunda. Paling banyak satu tawaran per mitra setiap 90 hari. Menawarkan tidak mengubah tahap atau mencatat apa pun selain dokumennya.
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={DOC_ERROR} done={DOC_DONE} />
      <p className="mt-3">{template ? `Tawaran yang disetujui: ${template.title}.` : 'Belum ada templat tawaran yang disetujui, jadi belum ada yang bisa dikirim. Tulis dan setujui di Templat dokumen.'}</p>
      {capped ? <p className="mt-3">Daftar dibatasi 500 mitra; persempit dengan filter.</p> : null}
      {access.kind === 'aggregate' ? <p className="mt-3">{`${partners.length} mitra aktif bisa ditawari. Nama hanya untuk akses penuh.`}</p> : null}
      {partners.length === 0 ? (
        <div className="mt-4">
          <EmptyNote title="Belum ada mitra aktif yang memenuhi syarat" />
        </div>
      ) : null}
      {access.kind === 'full' ? (
        <ul className="mt-2 divide-y divide-rule border-y border-rule">
          {partners.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 p-3">
              <Link variant="action" href={`/calon-mitra/${p.id}`}>{`${p.fullName}, depot ${p.depotCode}`}</Link>
              <span className="type-caption text-text-2">{p.onboardedAt ? `aktif sejak ${longDate(wibDate(p.onboardedAt))}` : ''}</span>
              {template ? (
                <Act action={offerUpsellAction} hidden={{ id: p.id }} className="flex flex-wrap items-end gap-3">
                  <Pick label="Masa berlaku" name="hari" options={DAYS} defaultValue="14" />
                  <Submit tone="secondary">Tawarkan</Submit>
                </Act>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </CrmFrame>
  );
}
