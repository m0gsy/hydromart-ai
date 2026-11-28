import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip, EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { CATEGORY_LABEL, CLAIM_DONE, CLAIM_ERROR, SOURCE_LABEL, STATUS_LABEL } from '@/lib/claims/labels';
import { expiringClaims, legalOf } from '@/lib/claims/read';
import { LEGAL_REQUIRED, mayWriteClaim } from '@/lib/claims/rules';
import { validOn } from '@/lib/content/rules';
import { prisma } from '@/lib/db';
import { longDate, wibDate } from '@/lib/read/format';

import { one, Pick } from '../calon-mitra/ui';
import { gate, openTeam, TimFrame } from '../tim-ai/ui';
import { LegalChip, Notice, StatusChip } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Registri klaim' };

/** AI-30: every claim the brand may say, with its source and validity. Read by aiTeamRead; Marketing writes. */
export default async function KlaimPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/klaim');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Klaim">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const status = Object.hasOwn(STATUS_LABEL, one(q.status) ?? '') ? one(q.status) : undefined;
  const category = Object.hasOwn(CATEGORY_LABEL, one(q.kategori) ?? '') ? one(q.kategori) : undefined;
  const today = wibDate(Date.now());
  const expiring = await expiringClaims(prisma, today);
  const soon = one(q['akan-berakhir']) === '1';
  const claims = await prisma.claim.findMany({
    where: { ...(status ? { status: status as never } : {}), ...(category ? { category: category as never } : {}), ...(soon ? { id: { in: expiring.map((e) => e.id) } } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { legalItems: { select: { outcome: true, review: { select: { reviewedOn: true, recordedAt: true, validUntil: true } } } } },
  });
  return (
    <TimFrame section="Klaim">
      <h1 className="type-display mt-4">Registri klaim</h1>
      <p className="mt-2 text-text-2">Setiap klaim yang dipakai di konten harus punya sumber. Hanya klaim yang disetujui dan masih berlaku yang boleh dikutip naskah.</p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={CLAIM_ERROR} done={CLAIM_DONE} />
      {expiring.length > 0 ? (
        <p role="status" className="mt-4 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
          {expiring.length} klaim akan berakhir dalam 14 hari (30 hari untuk angka resmi dan klaim yang butuh tinjauan hukum).{' '}
          <Link variant="action" href="/klaim?akan-berakhir=1">
            Lihat
          </Link>
        </p>
      ) : null}
      <form method="get" className="mt-4 flex flex-wrap items-end gap-4">
        <Pick label="Status" name="status" options={STATUS_LABEL} defaultValue={status} empty="Semua" />
        <Pick label="Kategori" name="kategori" options={CATEGORY_LABEL} defaultValue={category} empty="Semua" />
        <button type="submit" className="inline-flex min-h-11 items-center rounded-hm border border-ink px-5 font-semibold">
          Terapkan
        </button>
      </form>
      <div className="mt-4 flex flex-wrap gap-6">
        {mayWriteClaim(access) ? (
          <Link variant="action" arrow href="/klaim/baru">
            Klaim baru
          </Link>
        ) : null}
        <Link variant="action" href="/klaim/prospektus">
          Versi prospektus
        </Link>
        <Link variant="action" href="/klaim/hukum">
          Tinjauan hukum
        </Link>
      </div>
      <div className="mt-4">
        {claims.length === 0 ? (
          <EmptyNote title="Belum ada klaim">Tanpa klaim yang disetujui, agen Konten tidak menyusun naskah apa pun.</EmptyNote>
        ) : (
          <DenseTable
            columns={[
              { key: 'text', label: 'Klaim' },
              { key: 'category', label: 'Kategori' },
              { key: 'source', label: 'Sumber' },
              { key: 'status', label: 'Status' },
              { key: 'valid', label: 'Berlaku' },
            ]}
            rows={claims.map((c) => ({
              id: c.id,
              cells: {
                text: (
                  <Link variant="action" href={`/klaim/${c.id}`}>
                    {c.text}
                  </Link>
                ),
                category: CATEGORY_LABEL[c.category] ?? c.category,
                source: `${SOURCE_LABEL[c.sourceKind] ?? c.sourceKind}: ${c.sourceRef}`,
                status: (
                  <span className="flex flex-wrap gap-2">
                    <StatusChip status={c.status} text={STATUS_LABEL[c.status] ?? c.status} />
                    {validOn(c, today) ? <Chip kind="complete">Berlaku hari ini</Chip> : null}
                    {c.status === 'APPROVED' && (LEGAL_REQUIRED(c) || legalOf(c, today) !== 'NONE') ? <LegalChip state={legalOf(c, today)} /> : null}
                  </span>
                ),
                valid: `${longDate(c.validFrom)}${c.validTo ? ` sampai ${longDate(c.validTo)}` : ', tanpa batas akhir'}`,
              },
            }))}
          />
        )}
      </div>
    </TimFrame>
  );
}
