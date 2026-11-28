import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip, EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { CLAIM_DONE, CLAIM_ERROR } from '@/lib/claims/labels';
import { mayDecideClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { longDate } from '@/lib/read/format';

import { Act, Area, Field, one, Submit } from '../../calon-mitra/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { registerVersionAction } from '../actions';
import { Notice } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Versi prospektus' };

/** AI-15: the registered prospectus versions (label + sha256 of the file). An official figure follows one of them. */
export default async function ProspektusPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/klaim/prospektus');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Klaim">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const versions = await prisma.prospectusVersion.findMany({ orderBy: { issuedOn: 'desc' }, take: 200 });
  return (
    <TimFrame section="Klaim">
      <h1 className="type-display mt-4">Versi prospektus</h1>
      <p className="mt-2 max-w-3xl text-text-2">Setiap angka resmi mengikuti satu versi prospektus yang terdaftar di sini. Mendaftarkan versi baru mengakhiri versi yang berlaku sampai hari terbitnya.</p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={CLAIM_ERROR} done={CLAIM_DONE} />
      <div className="mt-4">
        {versions.length === 0 ? (
          <EmptyNote title="Belum ada versi prospektus">Daftarkan berkas prospektus yang berlaku sebelum menulis angka resmi.</EmptyNote>
        ) : (
          <DenseTable
            columns={[
              { key: 'label', label: 'Versi' },
              { key: 'issued', label: 'Terbit' },
              { key: 'state', label: 'Keadaan' },
              { key: 'sha', label: 'SHA-256' },
              { key: 'note', label: 'Catatan' },
            ]}
            rows={versions.map((v) => ({
              id: v.id,
              cells: {
                label: v.label,
                issued: longDate(v.issuedOn),
                state: v.supersededOn ? `Diganti ${longDate(v.supersededOn)}` : <Chip kind="complete">Berlaku</Chip>,
                sha: <span className="break-all">{v.sha256}</span>,
                note: v.note,
              },
            }))}
          />
        )}
      </div>
      {mayDecideClaim(access) ? (
        <>
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Daftarkan versi baru</h2>
          <Act action={registerVersionAction}>
            <Field label="Nama versi (1 sampai 40 karakter)" name="nama" required maxLength={40} hint='Sama dengan nama versi yang dicatat saat prospektus diserahkan, misalnya "2026-12".' />
            <Field label="Hash berkas (SHA-256)" name="hash" required maxLength={64} hint="64 karakter heksadesimal dari berkas PDF yang berlaku." />
            <Field label="Terbit pada" name="terbit" type="date" required />
            <Area label="Catatan (opsional)" name="catatan" maxLength={300} />
            <Submit>Daftarkan</Submit>
          </Act>
        </>
      ) : null}
      <div className="mt-6">
        <Link variant="action" href="/klaim">
          Kembali ke registri
        </Link>
      </div>
    </TimFrame>
  );
}
