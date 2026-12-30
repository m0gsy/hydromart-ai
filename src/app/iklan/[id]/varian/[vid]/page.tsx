import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip } from '@/components/data-state';
import { RevisionNote, VersionChip } from '@/components/revision';
import { Link } from '@/components/ui';
import { AD_CTA, AD_DESTINATION, AD_DONE, AD_ERROR, AD_FORMAT, AD_STATUS } from '@/lib/ads/labels';
import { adChecksPass, adsOn, destinationUsable } from '@/lib/ads/rules';
import { checksOf, citedOf, gateOpen } from '@/lib/ads/service';
import { adVersion } from '@/lib/ads/rules';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { RULE_TEXT } from '@/lib/content/labels';
import { prisma } from '@/lib/db';
import { isUuid, longDate, wibClock, wibDate } from '@/lib/read/format';

import { Act, Area, Field, Pick, one, shortId, Submit } from '../../../../calon-mitra/ui';
import { Notice, StatusChip } from '../../../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../../../tim-ai/ui';
import { approveVariantAction, endVariantAction, liveVariantAction, nextVariantVersionAction, rejectVariantAction, reviseVariantAction, submitVariantAction, updateVariantAction } from '../../../varian-actions';
import { VariantFields } from '../../../varian-ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Variasi iklan' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';

/** AI-30c: one ad variant: its words, cited claims, checks, status and the manual LIVE/ENDED marks. Shown in Meta only by hand. Off until ADS_ENABLED. */
export default async function VariasiPage({ params, searchParams }: { params: Promise<{ id: string; vid: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!adsOn()) notFound();
  const { id, vid } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam(`/iklan/${isUuid(id) ? id : ''}/varian/${isUuid(vid) ? vid : ''}`);
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Iklan">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  if (!isUuid(id) || !isUuid(vid)) notFound();
  const v = await prisma.adVariant.findUnique({ where: { id: vid }, include: { campaign: true, claims: { include: { claim: true } }, previous: { select: { id: true, version: true, revisionNote: true } }, next: { select: { id: true, version: true } } } });
  if (!v || v.campaignId !== id) notFound();
  const cited = citedOf(v);
  const checks = checksOf(v);
  const today = wibDate(Date.now());
  const open = await gateOpen(prisma, today);
  const editable = mayWriteClaim(access) && (v.status === 'DRAFT' || v.status === 'REJECTED');
  const pickable = editable
    ? await prisma.claim.findMany({ where: { OR: [{ id: { in: cited.map((c) => c.id) } }, { status: 'APPROVED', OR: [{ validTo: null }, { validTo: { gte: today } }] }] }, orderBy: { createdAt: 'desc' }, take: 200 })
    : [];
  const own = [v.createdBy, v.submittedBy, v.lastEditedBy].includes(session.sub);
  // The checks that failed, as the choices of "Minta revisi".
  const failedRules = Object.fromEntries((Object.keys(checks) as (keyof typeof checks)[]).filter((k) => !checks[k]).map((k) => [k, RULE_TEXT[k]!]));
  // A claim withdrawn or past its end day while the ad runs: a red line, computed on read. The code never stops an ad.
  const mustStop = v.status === 'LIVE' && cited.some((c) => c.status !== 'APPROVED' || (c.validTo !== null && c.validTo < today));
  const base = (process.env.AI_WEB_URL ?? '').replace(/\/+$/, '');
  const text = (s: string) => s.split('\n').map((line, i) => <span key={`${i}:${line}`}>{i > 0 ? <br /> : null}{line}</span>);
  return (
    <TimFrame section="Iklan">
      <h1 className="type-display mt-4">{v.headline}</h1>
      <div className="mt-2 flex flex-wrap gap-2">
        <StatusChip status={v.status === 'LIVE' ? 'APPROVED' : v.status === 'ENDED' ? 'DRAFT' : v.status} text={AD_STATUS[v.status] ?? v.status} />
        <VersionChip version={v.version} />
        {!open && (v.status === 'APPROVED' || v.status === 'PENDING') ? <Chip kind="attention">Menunggu gerbang iklan</Chip> : null}
        {mustStop ? <Chip kind="hold">Hentikan iklan ini di Meta</Chip> : null}
      </div>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={AD_ERROR} done={AD_DONE} />
      <p className="mt-4 text-text-2">
        Kampanye {v.campaign.name} · kode <code>{v.code}</code> · {AD_FORMAT[v.format]} · {AD_CTA[v.cta]} · {AD_DESTINATION[v.destination]} · rencana {v.planStart} sampai {v.planEnd}
        {v.model ? ` (${v.model})` : ''}
      </p>
      {v.destination === 'FORMULIR' && base ? (
        <p className="type-caption mt-2 text-text-2">
          Tautan: <code>{`${base}/daftar-mitra?src=${v.campaign.code}&utm_content=${v.code}&utm_medium=paid`}</code>
        </p>
      ) : null}
      {v.status === 'REJECTED' && v.rejectNote ? <p className="mt-2">Ditolak: {v.rejectNote}</p> : null}
      <div className="mt-2">
        <RevisionNote
          version={v.version}
          note={v.revisionNote}
          ruleText={v.rejectRule ? (RULE_TEXT[v.rejectRule] ?? v.rejectRule) : null}
          previous={v.previous ? { href: `/iklan/${id}/varian/${v.previous.id}`, version: v.previous.version, note: v.previous.revisionNote } : null}
          next={v.next ? { href: `/iklan/${id}/varian/${v.next.id}`, version: v.next.version } : null}
        />
      </div>

      {editable ? (
        <>
          <h2 className={H2}>Ubah variasi</h2>
          <Act action={updateVariantAction} hidden={{ id: vid, kampanye: id }}>
            <VariantFields
              v={{ format: v.format, headline: v.headline, primaryText: v.primaryText, description: v.description, cta: v.cta, destination: v.destination, metaFormId: v.metaFormId ?? '', visualBrief: v.visualBrief, planStart: v.planStart, planEnd: v.planEnd }}
              claims={pickable}
              cited={cited.map((c) => c.id)}
            />
            <Submit tone="secondary">Simpan</Submit>
          </Act>
        </>
      ) : (
        <>
          <h2 className={H2}>Teks iklan</h2>
          <p className="mt-2 max-w-3xl font-semibold">{v.headline}</p>
          <p className="mt-2 max-w-3xl">{text(v.primaryText)}</p>
          {v.description ? <p className="mt-2 max-w-3xl text-text-2">{v.description}</p> : null}
          <h2 className={H2}>Brief visual</h2>
          <p className="mt-2 max-w-3xl">{v.visualBrief || 'Tidak ada.'}</p>
          <h2 className={H2}>Klaim yang dikutip</h2>
          {cited.length === 0 ? <p className="mt-2">Tidak ada.</p> : null}
          <ul className="mt-2 list-disc pl-6">
            {cited.map((c) => (
              <li key={c.id}>
                <Link variant="action" href={`/klaim/${c.id}`}>
                  {c.text}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 className={H2}>Pemeriksaan otomatis</h2>
      <ul className="mt-2 list-disc pl-6">
        <li>{checks.claims ? 'Lolos' : 'Belum lolos'}: semua klaim yang dikutip disetujui dan berlaku dari hari mulai sampai hari akhir</li>
        <li>{checks.wording ? 'Lolos' : 'Belum lolos'}: tidak ada kata terlarang atau janji dan desakan yang tidak bersumber</li>
        <li>{checks.numbers ? 'Lolos' : 'Belum lolos'}: semua angka berasal dari klaim yang dikutip</li>
        <li>{checks.limits ? 'Lolos' : 'Belum lolos'}: judul paling banyak 40, teks utama 500, deskripsi 30 karakter</li>
        <li>{checks.brief ? 'Lolos' : 'Belum lolos'}: brief visual berakhir dengan aturan foto asli tanpa orang buatan AI</li>
        <li>{destinationUsable(v.destination, v.metaFormId) ? 'Lolos' : 'Belum lolos'}: tujuan iklan bisa dipakai sekarang</li>
      </ul>
      <p className="mt-2 text-text-2">
        Gerbang iklan: {open ? 'terbuka' : 'belum terbuka'} (pendapat hukum atau risiko diterima pemilik, dan akun bisnis Meta).{' '}
        <Link variant="action" href="/iklan/gerbang">
          Lihat gerbang
        </Link>
      </p>

      <h2 className={H2}>Langkah</h2>
      {(v.status === 'DRAFT' || v.status === 'REJECTED') && mayWriteClaim(access) ? (
        <Act action={submitVariantAction} hidden={{ id: vid, kampanye: id }}>
          <p className="text-text-2">Ajukan setelah Anda membaca teksnya. Pemeriksaan di atas harus lolos.</p>
          <Submit>Ajukan</Submit>
        </Act>
      ) : null}
      {v.status === 'PENDING' && mayDecideClaim(access) ? (
        own ? (
          <p>Anda penulis, pengaju, atau penyunting variasi ini, jadi orang lain yang menyetujuinya.</p>
        ) : (
          <>
            {adChecksPass(checks) ? (
              <Act action={approveVariantAction} hidden={{ id: vid, kampanye: id, v: adVersion(v, cited) }}>
                <Submit>Setujui</Submit>
              </Act>
            ) : (
              <p>Variasi belum bisa disetujui: ada pemeriksaan otomatis yang belum lolos.</p>
            )}
            <Act action={reviseVariantAction} hidden={{ id: vid, kampanye: id }}>
              <Area label="Catatan revisi" name="catatan" required maxLength={500} />
              <Pick label="Aturan yang belum lolos (boleh dikosongkan)" name="aturan" options={failedRules} empty="Tidak menyebut aturan" />
              <Submit tone="secondary">Minta revisi</Submit>
            </Act>
            <Act action={rejectVariantAction} hidden={{ id: vid, kampanye: id }}>
              <Area label="Catatan penolakan" name="catatan" required maxLength={300} />
              <Submit tone="secondary">Tolak</Submit>
            </Act>
          </>
        )
      ) : null}
      {v.status === 'REVISI' && !v.next && mayWriteClaim(access) ? (
        <Act action={nextVariantVersionAction} hidden={{ id: vid, kampanye: id }}>
          <p className="text-text-2">Variasi ini ditutup. Versi berikutnya adalah draf baru berisi teks dan klaim yang sama untuk Anda sunting.</p>
          <Submit>Buat versi berikutnya</Submit>
        </Act>
      ) : null}
      {v.status === 'PENDING' && !mayDecideClaim(access) ? <p>Menunggu persetujuan pemegang hak aiTeamManage.</p> : null}
      {v.status === 'APPROVED' && mayWriteClaim(access) ? (
        open ? (
          <Act action={liveVariantAction} hidden={{ id: vid, kampanye: id }}>
            <p className="text-text-2">Pasang sendiri di Meta, lalu catat di sini. Mencatat tidak menayangkan apa pun. Hari tayang adalah hari ini. Setiap klaim yang dikutip harus lolos tinjauan hukum atau tercakup risiko diterima pemilik, dan Anda tidak boleh orang yang mencatat pendapat hukum atau risiko itu.</p>
            <Field label="Hari tayang sebenarnya" name="hari" type="date" required defaultValue={today} />
            <Field label="ID iklan di Meta (opsional)" name="idMeta" maxLength={30} />
            <Submit>Tandai sudah tayang</Submit>
          </Act>
        ) : (
          <p>Belum bisa ditandai tayang: pendapat hukum yang masih berlaku (atau risiko diterima pemilik) dan akun bisnis Meta harus dicatat dulu di Gerbang iklan.</p>
        )
      ) : null}
      {(v.status === 'APPROVED' || v.status === 'LIVE') && mayWriteClaim(access) ? (
        <Act action={endVariantAction} hidden={{ id: vid, kampanye: id }}>
          <p className="text-text-2">{v.status === 'LIVE' ? 'Setelah iklan dihentikan di Meta, catat di sini.' : 'Batalkan variasi yang tidak jadi dipasang.'}</p>
          <Field label="Hari selesai" name="hari" type="date" required defaultValue={today} />
          <Submit tone="secondary">Tandai selesai</Submit>
        </Act>
      ) : null}
      {v.status === 'LIVE' || v.status === 'ENDED' ? (
        <p className="mt-2">
          {v.liveOn ? `Tayang sejak ${longDate(v.liveOn)}${v.metaAdId ? ` (iklan Meta ${v.metaAdId})` : ''}.` : null} {v.endedOn ? `Selesai ${longDate(v.endedOn)}.` : null}
        </p>
      ) : null}

      <h2 className={H2}>Riwayat</h2>
      <ul className="mt-2 list-disc pl-6">
        <li>
          Dibuat {longDate(wibDate(v.createdAt))} {wibClock(v.createdAt)} oleh {v.createdBy ? (v.createdBy === session.sub ? 'Anda' : shortId(v.createdBy)) : 'agen'}
        </li>
        {v.submittedAt ? (
          <li>
            Diajukan {longDate(wibDate(v.submittedAt))} {wibClock(v.submittedAt)}
            {v.submittedBy ? '' : ' oleh agen Iklan'}
          </li>
        ) : null}
        {v.decidedAt && v.decidedBy ? (
          <li>
            {v.status === 'REJECTED' ? 'Ditolak' : v.status === 'REVISI' ? 'Revisi diminta' : 'Disetujui'} {longDate(wibDate(v.decidedAt))} {wibClock(v.decidedAt)} oleh {v.decidedBy === session.sub ? 'Anda' : shortId(v.decidedBy)}
          </li>
        ) : null}
      </ul>
      <div className="mt-6">
        <Link variant="action" href={`/iklan/${id}`}>
          Kembali ke kampanye
        </Link>
      </div>
    </TimFrame>
  );
}
