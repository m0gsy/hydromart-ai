import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { mayWriteClaim } from '@/lib/claims/rules';
import { CONTENT_ERROR } from '@/lib/content/labels';
import { prisma } from '@/lib/db';
import { wibDate } from '@/lib/read/format';

import { Act, one, Submit } from '../../calon-mitra/ui';
import { Notice } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { createContentAction } from '../actions';
import { ContentFields } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tambah naskah' };

/** AI-30: a post written by a person, saved as a draft. */
export default async function KontenBaruPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/konten/baru');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Konten">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const today = wibDate(Date.now());
  const claims = mayWriteClaim(access)
    ? await prisma.claim.findMany({ where: { status: 'APPROVED', OR: [{ validTo: null }, { validTo: { gte: today } }] }, orderBy: { createdAt: 'desc' }, take: 200 })
    : [];
  return (
    <TimFrame section="Konten">
      <h1 className="type-display mt-4">Tambah naskah</h1>
      {mayWriteClaim(access) ? (
        <>
          <Notice e={one(q.e)} errors={CONTENT_ERROR} done={{}} />
          <Act action={createContentAction}>
            <ContentFields claims={claims} />
            <Submit>Simpan sebagai draf</Submit>
          </Act>
        </>
      ) : (
        <div className="mt-4">
          <Note title="Peran Anda hanya boleh melihat kalender konten.">Naskah ditulis oleh Marketing atau pemegang hak aiTeamManage.</Note>
        </div>
      )}
      <div className="mt-6">
        <Link variant="action" href="/konten">
          Kembali ke kalender
        </Link>
      </div>
    </TimFrame>
  );
}
