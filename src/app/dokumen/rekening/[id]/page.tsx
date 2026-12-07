import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { mayDecideClaim } from '@/lib/claims/rules';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { accountToken, maskAccount, mayEnterAccount } from '@/lib/docs/accounts';
import { invoicesEnabled } from '@/lib/docs/config';
import { ACCOUNT_STATUS, DOC_DONE, DOC_ERROR } from '@/lib/docs/labels';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { isUuid, longDate, wibClock, wibDate } from '@/lib/read/format';

import { Act, Area, one, shortId, Submit } from '../../../calon-mitra/ui';
import { Notice } from '../../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../../tim-ai/ui';
import { approveAccountAction, rejectAccountAction, retireAccountAction } from '../actions';
import { AccountForm } from '../form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Rekening resmi' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const stamp = (d: Date) => `${longDate(wibDate(d))} ${wibClock(d)}`;

/** AI-25a: one version of the official account: the editor for a draft, the second-person steps for the rest. The whole number is shown here, to compare with the bank letter. */
export default async function RekeningVersionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!invoicesEnabled()) notFound();
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam(`/dokumen/rekening/${isUuid(id) ? id : ''}`);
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
  const v = await withLegalEntities(prisma, crm.legalEntities.map((e) => e.id), (tx) => tx.officialAccount.findUnique({ where: { id } }));
  const entity = v ? crm.legalEntities.find((e) => e.id === v.legalEntityId) : undefined;
  if (!v || !entity) notFound();
  const enter = mayEnterAccount(session.role, access);
  const decide = mayDecideClaim(access);
  // The whole number goes to Finance (who may write) and to deciders (who must compare it with the bank letter); everyone else sees the last 4 digits.
  const number = enter || decide ? v.accountNumber : maskAccount(v.accountNumber);
  const own = [v.createdBy, v.submittedBy, v.lastEditedBy].includes(session.sub);
  const hidden = { accountId: v.id, entity: entity.id };
  const who = (s: string | null) => (s === null ? '' : s === session.sub ? 'Anda' : shortId(s));
  return (
    <TimFrame section="Dokumen">
      <h1 className="type-display mt-4">{`Rekening resmi ${entity.name}`}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Chip kind={v.status === 'APPROVED' ? 'complete' : v.status === 'PENDING' ? 'attention' : 'empty'}>{ACCOUNT_STATUS[v.status] ?? v.status}</Chip>
        <span className="type-caption text-text-2">{`Dibuat ${stamp(v.createdAt)} oleh ${who(v.createdBy)}${v.submittedAt ? ` · diajukan ${stamp(v.submittedAt)}` : ''}${v.approvedAt ? ` · disetujui ${stamp(v.approvedAt)} oleh ${who(v.approvedBy)}` : ''}`}</span>
      </div>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={DOC_ERROR} done={DOC_DONE} />
      {v.status === 'DRAFT' && v.rejectNote ? <p className="mt-2">Dikembalikan: {v.rejectNote}</p> : null}

      <h2 className={H2}>Isi</h2>
      <dl className="mt-2 grid max-w-xl grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-text-2">Bank</dt>
        <dd>{v.bankName}</dd>
        <dt className="text-text-2">Nomor rekening</dt>
        <dd>{number}</dd>
        <dt className="text-text-2">Atas nama</dt>
        <dd>{v.accountHolder}</dd>
        <dt className="text-text-2">Bukti</dt>
        <dd>{v.evidenceRef}</dd>
        <dt className="text-text-2">Sidik jari bukti</dt>
        <dd>{v.evidenceSha256 ?? 'tidak diisi'}</dd>
        <dt className="text-text-2">Berlaku mulai</dt>
        <dd>{longDate(v.effectiveFrom)}</dd>
      </dl>

      {v.status === 'DRAFT' && enter ? (
        <>
          <h2 className={H2}>Ubah draf</h2>
          <AccountForm entity={entity.id} id={v.id} v={v} holderHint={entity.name} />
        </>
      ) : null}

      <h2 className={H2}>Langkah</h2>
      {v.status === 'PENDING' && decide ? (
        own ? (
          <p>Anda menulis, mengajukan, atau menyunting versi ini, jadi orang lain yang menyetujuinya.</p>
        ) : (
          <>
            <p className="text-text-2">Cocokkan bank, nomor, dan nama pemilik dengan surat bank atau buku rekening sebelum menyetujui. Persetujuan membunyikan alarm.</p>
            <Act action={approveAccountAction} hidden={{ ...hidden, v: accountToken(v) }}>
              <Submit>Setujui</Submit>
            </Act>
            <Act action={rejectAccountAction} hidden={hidden}>
              <Area label="Catatan pengembalian" name="catatan" required maxLength={300} />
              <Submit tone="secondary">Kembalikan ke draf</Submit>
            </Act>
          </>
        )
      ) : null}
      {v.status === 'PENDING' && !decide ? <p>Menunggu persetujuan pemegang hak aiTeamManage.</p> : null}
      {v.status === 'DRAFT' ? <p className="text-text-2">Ajukan dari formulir di atas.</p> : null}
      {(v.status === 'DRAFT' || v.status === 'APPROVED') && decide ? (
        <Act action={retireAccountAction} hidden={hidden}>
          <p className="text-text-2">{v.status === 'APPROVED' ? 'Tanpa rekening resmi, invoice baru tidak bisa diterbitkan sampai ada versi baru yang disetujui. Alarm dibunyikan.' : 'Draf dibuang.'}</p>
          <Submit tone="secondary">{v.status === 'APPROVED' ? 'Pensiunkan rekening' : 'Buang draf'}</Submit>
        </Act>
      ) : null}
      <div className="mt-6">
        <Link variant="action" href="/dokumen/rekening">
          Kembali ke daftar rekening
        </Link>
      </div>
    </TimFrame>
  );
}
