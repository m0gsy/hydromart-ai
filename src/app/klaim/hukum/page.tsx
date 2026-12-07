import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { CLAIM_DONE, CLAIM_ERROR, OUTCOME_LABEL } from '@/lib/claims/labels';
import { legalOf } from '@/lib/claims/read';
import { COMPANY_FACT_KEYS, mayDecideClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { longDate, wibDate } from '@/lib/read/format';

import { Act, Area, Field, one, Pick, Submit } from '../../calon-mitra/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { recordReviewAction } from '../actions';
import { Notice } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tinjauan hukum' };

/** AI-15: the legal reviews of claims. The reviewer is an outside person typed in as text (no account); a manager records the opinion. */
export default async function HukumPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/klaim/hukum');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Klaim">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const today = wibDate(Date.now());
  const reviews = await prisma.legalReview.findMany({
    orderBy: [{ reviewedOn: 'desc' }, { recordedAt: 'desc' }],
    take: 100,
    select: {
      id: true, reviewerName: true, reviewerOrg: true, docRef: true, docSha256: true, reviewedOn: true, validUntil: true, scopeNote: true,
      items: { select: { id: true, outcome: true, note: true, claim: { select: { id: true, text: true } } } },
    },
  });
  // Claims a page may carry only once cleared (finance, partnership, any figure but a company fact) and that are not cleared today.
  const candidates = mayDecideClaim(access)
    ? (
        await prisma.claim.findMany({
          where: { status: 'APPROVED', OR: [{ category: { in: ['KEUANGAN', 'KEMITRAAN'] } }, { figureKey: { not: null }, NOT: { figureKey: { in: [...COMPANY_FACT_KEYS] }, category: 'LAINNYA' } }] },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 1000,
          select: { id: true, text: true, legalItems: { select: { outcome: true, review: { select: { reviewedOn: true, recordedAt: true, validUntil: true } } } } },
        })
      )
        .filter((c) => legalOf(c, today) !== 'CLEARED')
        .slice(0, 200)
    : [];
  return (
    <TimFrame section="Klaim">
      <h1 className="type-display mt-4">Tinjauan hukum</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Peninjau hukum adalah orang luar yang namanya dicatat di sini; ia tidak punya akun. Klaim keuangan, kemitraan, dan angka resmi (bukan data perusahaan seperti STPW dan alamat) baru boleh tampil di halaman publik setelah lolos. &quot;Lolos dengan perubahan&quot; tidak dihitung lolos: perbaikannya ditulis sebagai klaim pengganti.
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={CLAIM_ERROR} done={CLAIM_DONE} />
      <div className="mt-4 flex flex-wrap gap-6">
        <a className="type-label underline" href="/klaim/ekspor?status=APPROVED&hukum=belum" download>
          Unduh CSV untuk peninjau
        </a>
        <Link variant="action" href="/klaim/hukum/cetak">
          Halaman cetak
        </Link>
      </div>
      <div className="mt-4">
        {reviews.length === 0 ? (
          <EmptyNote title="Belum ada tinjauan hukum">Catat pendapat hukum begitu diterima dari peninjau.</EmptyNote>
        ) : (
          <DenseTable
            columns={[
              { key: 'on', label: 'Hari tinjauan' },
              { key: 'who', label: 'Peninjau' },
              { key: 'doc', label: 'Dokumen' },
              { key: 'scope', label: 'Lingkup' },
              { key: 'until', label: 'Berlaku sampai' },
              { key: 'items', label: 'Klaim' },
            ]}
            rows={reviews.map((r) => ({
              id: r.id,
              cells: {
                on: longDate(r.reviewedOn),
                who: r.reviewerOrg ? `${r.reviewerName}, ${r.reviewerOrg}` : r.reviewerName,
                doc: (
                  <>
                    {r.docRef}
                    {r.docSha256 ? <span className="block break-all text-text-2">{r.docSha256}</span> : null}
                  </>
                ),
                scope: r.scopeNote,
                until: r.validUntil ? longDate(r.validUntil) : 'Tanpa batas',
                items: (
                  <ul>
                    {r.items.map((i) => (
                      <li key={i.id}>
                        {OUTCOME_LABEL[i.outcome] ?? i.outcome}:{' '}
                        {i.claim ? (
                          <Link variant="action" href={`/klaim/${i.claim.id}`}>
                            {i.claim.text}
                          </Link>
                        ) : null}
                        {i.note ? ` (${i.note})` : ''}
                      </li>
                    ))}
                  </ul>
                ),
              },
            }))}
          />
        )}
      </div>
      {mayDecideClaim(access) ? (
        <>
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Catat tinjauan hukum</h2>
          {candidates.length === 0 ? (
            <p className="mt-2 text-text-2">Tidak ada klaim yang menunggu tinjauan: semua klaim keuangan, kemitraan, dan angka resmi yang disetujui sudah lolos.</p>
          ) : (
            <Act action={recordReviewAction} className="mt-3 flex max-w-3xl flex-col gap-3">
              <Field label="Nama peninjau" name="peninjau" required maxLength={120} />
              <Field label="Lembaga (opsional)" name="lembaga" maxLength={120} />
              <Field label="Rujukan dokumen (judul atau nomor pendapat hukum)" name="dokumen" required maxLength={200} />
              <Field label="Hash dokumen (opsional)" name="hash" maxLength={64} hint="SHA-256 berkas pendapat hukum, 64 karakter heksadesimal." />
              <Field label="Hari tinjauan" name="tinjauan" type="date" required defaultValue={today} />
              <Field label="Berlaku sampai (opsional)" name="berlakuSampai" type="date" hint="Setelah hari ini, status lolos menjadi kedaluwarsa." />
              <Area label="Lingkup tinjauan (1 sampai 300 karakter)" name="lingkup" required maxLength={300} />
              <fieldset className="flex flex-col gap-3 rounded-hm border border-rule p-3">
                <legend className="type-label px-1 text-ink">Hasil per klaim (kosongkan yang tidak ditinjau)</legend>
                {candidates.map((c) => (
                  <fieldset key={c.id} className="flex flex-col gap-2 border-b border-rule pb-3">
                    <legend className="type-label text-ink">{c.text.length > 80 ? `${c.text.slice(0, 80)}...` : c.text}</legend>
                    <Pick label="Hasil" name={`hasil-${c.id}`} options={OUTCOME_LABEL} empty="Tidak ditinjau" />
                    <Field label="Catatan (opsional)" name={`catatan-${c.id}`} maxLength={300} />
                  </fieldset>
                ))}
              </fieldset>
              <Submit>Catat tinjauan</Submit>
            </Act>
          )}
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
