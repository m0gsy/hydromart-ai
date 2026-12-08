import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { DenseTable } from '@/components/cards';
import { Link } from '@/components/ui';
import { CATEGORY_LABEL, CLAIM_DONE, CLAIM_ERROR, EVENT_LABEL, OUTCOME_LABEL, SOURCE_LABEL, STATUS_LABEL } from '@/lib/claims/labels';
import { legalOf } from '@/lib/claims/read';
import { claimVersion, LEGAL_REQUIRED, mayDecideClaim, mayWriteClaim, siteRiskCurrent, siteRiskEligible, SITE_RISK_STATEMENT, SITE_RISK_VERSION } from '@/lib/claims/rules';
import { claimUsage } from '@/lib/claims/usage';
import { prisma } from '@/lib/db';
import { longDate, wibClock, wibDate } from '@/lib/read/format';

import { Act, Area, Field, one, shortId, Submit } from '../../calon-mitra/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { acceptSiteRiskAction, approveClaimAction, revokeSiteRiskAction, setEndDayAction, submitClaimAction, updateClaimAction, withdrawClaimAction } from '../actions';
import { ClaimFields, LegalChip, Notice, StatusChip } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Klaim' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** AI-30: one claim with its history; a draft is edited here, an approved claim never. */
export default async function KlaimDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam(`/klaim/${UUID.test(id) ? id : ''}`);
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Klaim">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  if (!UUID.test(id)) notFound();
  const claim = await prisma.claim.findUnique({ where: { id }, include: { events: { orderBy: { at: 'asc' } }, prospectusVersion: { select: { label: true } }, replacedBy: { select: { id: true, status: true } }, legalItems: { include: { review: true } }, siteRisk: { where: { revokedAt: null } } } });
  if (!claim) notFound();
  const usage = await claimUsage(prisma, id);
  const versions = Object.fromEntries((await prisma.prospectusVersion.findMany({ orderBy: { issuedOn: 'desc' }, select: { id: true, label: true } })).map((v) => [v.id, v.label]));
  const successor = claim.replacedBy.find((r) => r.status === 'APPROVED');
  const own = claim.createdBy === session.sub;
  const legal = legalOf(claim, wibDate(Date.now()));
  const risk = claim.siteRisk.find((r) => siteRiskCurrent(r, claim.approvedAt)) ?? null;
  const owner = access.role === 'SUPER_ADMIN';
  const reviews = [...claim.legalItems].sort((a, b) => b.review.reviewedOn.localeCompare(a.review.reviewedOn) || b.review.recordedAt.getTime() - a.review.recordedAt.getTime());
  return (
    <TimFrame section="Klaim">
      <h1 className="type-display mt-4">Klaim</h1>
      <p className="mt-2 max-w-3xl">{claim.text}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <StatusChip status={claim.status} text={STATUS_LABEL[claim.status] ?? claim.status} />
        {successor ? (
          <Link variant="action" href={`/klaim/${successor.id}`}>
            Diganti oleh {shortId(successor.id)}
          </Link>
        ) : null}
        {claim.status === 'APPROVED' && (LEGAL_REQUIRED(claim) || legal !== 'NONE') ? <LegalChip state={legal} /> : null}
      </div>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={CLAIM_ERROR} done={CLAIM_DONE} />
      <dl className="mt-4 grid max-w-3xl grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-text-2">Kategori</dt>
        <dd>{CATEGORY_LABEL[claim.category] ?? claim.category}</dd>
        <dt className="text-text-2">Sumber</dt>
        <dd>
          {SOURCE_LABEL[claim.sourceKind] ?? claim.sourceKind}: {claim.sourceRef}
        </dd>
        {claim.sourceSha256 ? (
          <>
            <dt className="text-text-2">Hash dokumen</dt>
            <dd className="break-all">{claim.sourceSha256}</dd>
          </>
        ) : null}
        <dt className="text-text-2">Berlaku</dt>
        <dd>
          {longDate(claim.validFrom)}
          {claim.validTo ? ` sampai ${longDate(claim.validTo)}` : ', tanpa batas akhir'}
        </dd>
        {claim.figureKey ? (
          <>
            <dt className="text-text-2">Kunci angka</dt>
            <dd>{claim.figureKey}</dd>
          </>
        ) : null}
        {claim.prospectusVersion ? (
          <>
            <dt className="text-text-2">Versi prospektus</dt>
            <dd>{claim.prospectusVersion.label}</dd>
          </>
        ) : null}
        {claim.replacesId ? (
          <>
            <dt className="text-text-2">Menggantikan</dt>
            <dd>
              <Link variant="action" href={`/klaim/${claim.replacesId}`}>
                {shortId(claim.replacesId)}
              </Link>
            </dd>
          </>
        ) : null}
        <dt className="text-text-2">Ditulis oleh</dt>
        <dd>{own ? 'Anda' : shortId(claim.createdBy)}</dd>
        {claim.withdrawReason ? (
          <>
            <dt className="text-text-2">Alasan ditarik</dt>
            <dd>{claim.withdrawReason}</dd>
          </>
        ) : null}
      </dl>

      {claim.status === 'DRAFT' ? (
        <>
          <h2 className={H2}>Draf</h2>
          {mayWriteClaim(access) ? (
            <>
              <Act action={updateClaimAction} hidden={claim.replacesId ? { id, penggantiId: claim.replacesId } : { id }}>
                <ClaimFields v={claim} versions={versions} />
                <Submit tone="secondary">Simpan</Submit>
              </Act>
              <p className="mt-4 text-text-2">{claim.submittedAt ? `Diajukan ${longDate(wibDate(claim.submittedAt))}, menunggu persetujuan di inbox.` : 'Belum diajukan: klaim baru masuk inbox setelah Anda mengajukannya.'}</p>
              {claim.submittedAt ? null : (
                <Act action={submitClaimAction} hidden={{ id }}>
                  <Submit>Ajukan</Submit>
                </Act>
              )}
            </>
          ) : null}
          {mayDecideClaim(access) && claim.submittedAt ? (
            own ? (
              <p className="mt-4">Anda penulis klaim ini, jadi orang lain yang menyetujuinya.</p>
            ) : (
              <Act action={approveClaimAction} hidden={{ id, v: claimVersion(claim) }}>
                <p className="text-text-2">Buka sumbernya dan cocokkan isinya sebelum menyetujui. Setelah disetujui, teks klaim terkunci.</p>
                <Submit>Setujui</Submit>
              </Act>
            )
          ) : null}
        </>
      ) : null}

      <h2 className={H2}>Dipakai di</h2>
      {usage.length === 0 ? (
        <p className="mt-2 text-text-2">Belum ada naskah yang mengutip klaim ini.</p>
      ) : (
        <DenseTable
          columns={[
            { key: 'what', label: 'Naskah' },
            { key: 'status', label: 'Status' },
            { key: 'day', label: 'Hari' },
          ]}
          rows={usage.map((u) => ({
            id: `${u.surface}-${u.refId}`,
            cells: {
              what: (
                <Link variant="action" href={u.href}>
                  {u.label}
                </Link>
              ),
              status: u.live ? `${u.status} (aktif)` : u.status,
              day: u.day ? longDate(u.day) : '',
            },
          }))}
        />
      )}

      {claim.status === 'APPROVED' ? (
        <>
          <h2 className={H2}>Tinjauan hukum</h2>
          {reviews.length === 0 ? (
            <p className="mt-2 text-text-2">{LEGAL_REQUIRED(claim) ? 'Klaim ini butuh tinjauan hukum sebelum tampil di halaman publik, dan belum ditinjau.' : 'Belum ditinjau hukum (klaim ini tidak wajib).'}</p>
          ) : (
            <DenseTable
              columns={[
                { key: 'on', label: 'Hari tinjauan' },
                { key: 'who', label: 'Peninjau' },
                { key: 'outcome', label: 'Hasil' },
                { key: 'until', label: 'Berlaku sampai' },
              ]}
              rows={reviews.map((i) => ({
                id: i.id,
                cells: {
                  on: longDate(i.review.reviewedOn),
                  who: i.review.reviewerOrg ? `${i.review.reviewerName}, ${i.review.reviewerOrg}` : i.review.reviewerName,
                  outcome: `${OUTCOME_LABEL[i.outcome] ?? i.outcome}${i.note ? ` (${i.note})` : ''}`,
                  until: i.review.validUntil ? longDate(i.review.validUntil) : 'Tanpa batas',
                },
              }))}
            />
          )}
          <div className="mt-3">
            <Link variant="action" href="/klaim/hukum">
              Catat atau lihat tinjauan hukum
            </Link>
          </div>
        </>
      ) : null}

      {claim.status === 'APPROVED' && owner && siteRiskEligible(claim) && (legal === 'NONE' || risk) ? (
        <>
          <h2 className={H2}>Risiko diterima untuk situs</h2>
          <p className="mt-2 max-w-3xl text-text-2">Pengganti tinjauan hukum, hanya untuk halaman situs publik dan hanya untuk klaim ini. Ini bukan tinjauan hukum dan tidak dicatat sebagai tinjauan hukum.</p>
          <blockquote className="mt-2 max-w-3xl border-l-2 border-ink pl-4">{SITE_RISK_STATEMENT}</blockquote>
          {risk ? (
            <>
              <p className="mt-2">{`Risiko diterima oleh ${risk.acceptedBy === session.sub ? 'Anda' : shortId(risk.acceptedBy)} pada ${longDate(wibDate(risk.acceptedAt))} ${wibClock(risk.acceptedAt)} WIB.`}</p>
              <Act action={revokeSiteRiskAction} hidden={{ id }}>
                <p className="max-w-3xl text-text-2">Mencabut hanya menutup penayangan yang baru. Halaman yang sudah tayang tetap tayang; untuk menurunkannya dari situs, pakai &quot;Tarik&quot; di Kelola situs.</p>
                <Submit tone="secondary">Cabut</Submit>
              </Act>
            </>
          ) : claim.approvedBy === session.sub ? (
            <p className="mt-2 text-text-2">Anda yang menyetujui klaim ini, jadi orang lain yang menerima risikonya.</p>
          ) : (
            <Act action={acceptSiteRiskAction} hidden={{ id }}>
              <label className="flex items-start gap-2">
                <input type="checkbox" name="setuju" value="ya" required className="mt-1" />
                <span>Saya setuju (pernyataan versi {SITE_RISK_VERSION})</span>
              </label>
              <Submit>Terima risiko untuk situs</Submit>
            </Act>
          )}
        </>
      ) : null}

      {claim.status === 'APPROVED' && mayWriteClaim(access) ? (
        <>
          <h2 className={H2}>Pengganti</h2>
          <p className="mt-2 text-text-2">Angka atau kata yang berubah ditulis sebagai klaim baru. Setelah orang lain menyetujuinya, klaim ini berakhir.</p>
          <div className="mt-3">
            <Link variant="action" arrow href={`/klaim/baru?pengganti=${id}`}>
              Buat klaim pengganti
            </Link>
          </div>
        </>
      ) : null}

      {claim.status === 'APPROVED' && mayDecideClaim(access) ? (
        <>
          <h2 className={H2}>Hari akhir</h2>
          <p className="mt-2 text-text-2">Geser hari terakhir klaim ini berlaku (hari ini atau sesudahnya), misalnya untuk menjadwalkan pergantian harga.</p>
          <Act action={setEndDayAction} hidden={{ id }}>
            <Field label="Berlaku sampai" name="hariAkhir" type="date" required defaultValue={claim.validTo ?? undefined} />
            <Submit tone="secondary">Ubah hari akhir</Submit>
          </Act>
        </>
      ) : null}

      {claim.status === 'APPROVED' && mayDecideClaim(access) ? (
        <>
          <h2 className={H2}>Tarik klaim</h2>
          <p className="mt-2 text-text-2">Naskah yang mengutip klaim ini tidak bisa disetujui lagi. Klaim yang perlu diperbaiki ditulis ulang sebagai klaim baru.</p>
          <Act action={withdrawClaimAction} hidden={{ id }}>
            <Area label="Alasan menarik" name="alasan" required maxLength={300} />
            <Submit tone="secondary">Tarik klaim</Submit>
          </Act>
        </>
      ) : null}

      <h2 className={H2}>Riwayat</h2>
      <DenseTable
        columns={[
          { key: 'at', label: 'Waktu' },
          { key: 'kind', label: 'Peristiwa' },
          { key: 'by', label: 'Oleh' },
          { key: 'note', label: 'Catatan' },
        ]}
        rows={claim.events.map((e) => ({
          id: e.id,
          cells: { at: `${longDate(wibDate(e.at))} ${wibClock(e.at)}`, kind: EVENT_LABEL[e.kind] ?? e.kind, by: e.by === session.sub ? 'Anda' : shortId(e.by), note: e.note ?? '' },
        }))}
      />
      <div className="mt-6">
        <Link variant="action" href="/klaim">
          Kembali ke registri
        </Link>
      </div>
    </TimFrame>
  );
}
