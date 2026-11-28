import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { CLAIM_ERROR } from '@/lib/claims/labels';
import { mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';

import { Act, one, Submit } from '../../calon-mitra/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { createClaimAction } from '../actions';
import { ClaimFields, Notice } from '../ui';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Klaim baru' };

/** AI-30: a new claim, saved as a draft; it enters the inbox only when its writer presses Ajukan. */
export default async function KlaimBaruPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/klaim/baru');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Klaim">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const oldId = one(q.pengganti);
  const old = oldId && UUID.test(oldId) ? await prisma.claim.findUnique({ where: { id: oldId } }) : null;
  const replaces = old?.status === 'APPROVED' ? old : null;
  const versions = Object.fromEntries((await prisma.prospectusVersion.findMany({ orderBy: { issuedOn: 'desc' }, select: { id: true, label: true } })).map((v) => [v.id, v.label]));
  return (
    <TimFrame section="Klaim">
      <h1 className="type-display mt-4">{replaces ? 'Klaim pengganti' : 'Klaim baru'}</h1>
      {mayWriteClaim(access) ? (
        <>
          <p className="mt-2 text-text-2">Angka hanya dari prospektus atau asumsi HQ yang diberi label. Klaim disetujui orang lain, bukan penulisnya.</p>
          <Notice e={one(q.e)} errors={CLAIM_ERROR} done={{}} />
          {replaces ? <p className="mt-2 text-text-2">Menggantikan: {replaces.text} Saat klaim ini disetujui, klaim lama diakhiri (atau berakhir sehari sebelum klaim ini mulai berlaku).</p> : null}
          <Act action={createClaimAction} hidden={replaces ? { penggantiId: replaces.id } : {}}>
            <ClaimFields v={replaces ? { ...replaces, validFrom: undefined, validTo: undefined } : {}} versions={versions} />
            <Submit>Simpan sebagai draf</Submit>
          </Act>
        </>
      ) : (
        <div className="mt-4">
          <Note title="Peran Anda hanya boleh melihat registri klaim.">Klaim ditulis oleh Marketing atau pemegang hak aiTeamManage.</Note>
        </div>
      )}
      <div className="mt-6">
        <Link variant="action" href="/klaim">
          Kembali ke registri
        </Link>
      </div>
    </TimFrame>
  );
}
