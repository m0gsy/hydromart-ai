import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Link } from '@/components/ui';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { isUuid, longDate, wibClock, wibDate } from '@/lib/read/format';
import { BLOCK_TEXT, CTA_TEXT, SITE_DONE, SITE_ERROR } from '@/lib/site/labels';
import { pickableClaims } from '@/lib/site/read';
import { blockDiff, checksPass, draftBlocks, siteChecks, siteVersionToken, type SiteCited } from '@/lib/site/rules';
import { blockRefs, parseBlocks } from '@/site/blocks';
import { pageBySlug } from '@/site/pages';
import { stepsText } from '../form';

import { Act, Area, Field, one, shortId, Submit } from '../../calon-mitra/ui';
import { Notice } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { approveVersionAction, editVersionAction, publishVersionAction, rejectVersionAction, retireVersionAction, startVersionAction } from '../actions';
import { Editor, Op, unresolvedFigures, VersionChip } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Halaman situs' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const OPEN = ['DRAFT', 'REJECTED', 'PENDING', 'APPROVED'];
const stamp = (d: Date) => `${longDate(wibDate(d))} ${wibClock(d)}`;

/** AI-15 S2: one page of the site: the editor for a draft, the steps for every other state, the preview, the changes since the live version and the history. */
export default async function KelolaSitusSlugPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const q = (await searchParams) ?? {};
  const meta = pageBySlug(slug);
  const { session, access } = await openTeam(`/kelola-situs/${meta ? slug : ''}`);
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Kelola situs">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  if (!meta) notFound();
  const versions = await prisma.sitePageVersion.findMany({ where: { page: { slug } }, orderBy: { number: 'desc' }, include: { claims: { include: { claim: true } } } });
  if (versions.length === 0) notFound();
  const wanted = one(q.versi);
  const v = (wanted && isUuid(wanted) ? versions.find((x) => x.id === wanted) : undefined) ?? versions[0]!;
  const live = versions.find((x) => x.status === 'LIVE');
  const today = wibDate(Date.now());
  const claims = await pickableClaims(prisma, today);
  const editable = mayWriteClaim(access) && (v.status === 'DRAFT' || v.status === 'REJECTED');
  const draft = draftBlocks(v.blocks) ?? [];
  const strict = parseBlocks(v.blocks);
  // The claims the version cites: the rows written on submit, or (while it is a draft) the claims its blocks point at today.
  const refs = blockRefs(draft);
  const cited: SiteCited[] =
    v.status === 'DRAFT' || v.status === 'REJECTED'
      ? claims
          .filter((c) => refs.claimIds.includes(c.id) || (c.figureKey !== null && refs.figureKeys.includes(c.figureKey)))
          .map((c) => ({ id: c.id, text: c.text, status: 'APPROVED' as const, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey }))
      : v.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey }));
  const checks = siteChecks({ title: v.title, metaTitle: v.metaTitle, metaDescription: v.metaDescription, blocks: draft }, cited, today);
  const missing = unresolvedFigures(draft, claims);
  const changes =
    live && live.id !== v.id
      ? [
          ...(live.title !== v.title ? ['Judul berubah.'] : []),
          ...(live.metaTitle !== v.metaTitle || live.metaDescription !== v.metaDescription ? ['Judul atau deskripsi mesin pencari berubah.'] : []),
          ...blockDiff(draftBlocks(live.blocks) ?? [], draft),
        ]
      : [];
  const own = [v.createdBy, v.submittedBy, v.lastEditedBy].includes(session.sub);
  const hasOpen = versions.some((x) => OPEN.includes(x.status));
  const hidden = { versionId: v.id, slug };
  const notCleared = cited.filter((c) => {
    const known = claims.find((x) => x.id === c.id);
    return known !== undefined && !known.siteCleared;
  });
  const awaiting = v.status === 'DRAFT' || v.status === 'REJECTED' || v.status === 'PENDING' || v.status === 'APPROVED';
  return (
    <TimFrame section="Kelola situs">
      <h1 className="type-display mt-4">{meta.nav}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <VersionChip status={v.status} />
        <span className="type-caption text-text-2">{`Versi ${v.number}`}</span>
      </div>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={SITE_ERROR} done={SITE_DONE} />
      {v.status === 'REJECTED' && v.rejectNote ? <p className="mt-2">Ditolak: {v.rejectNote}</p> : null}
      {v.status === 'RETIRED' && v.retiredNote ? <p className="mt-2">Ditarik: {v.retiredNote}</p> : null}

      <h2 className={H2}>Pratinjau</h2>
      <p className="mt-2 text-text-2">Tampilan persis seperti yang dilihat publik, hanya untuk staf yang masuk.</p>
      <iframe title={`Pratinjau ${meta.nav}, versi ${v.number}`} src={`/kelola-situs/${slug}/pratinjau?versi=${v.id}`} sandbox="" className="mt-2 h-[32rem] w-full rounded-hm border border-rule" />

      {editable ? (
        <>
          <h2 className={H2}>Ubah halaman</h2>
          <p className="mt-2 text-text-2">Yang sampai ke publik dari formulir ini hanya judul dan deskripsi mesin pencari. Teks, angka dan harga halaman disimpan di kode situs, jadi mengubah blok di bawah tidak mengubah halaman publik.</p>
          <Act action={editVersionAction} hidden={hidden} className="mt-3 flex max-w-3xl flex-col gap-3">
            <Field label="Judul halaman (paling banyak 120 karakter)" name="judul" required maxLength={120} defaultValue={v.title} />
            <Field label="Judul mesin pencari (paling banyak 60 karakter)" name="metaJudul" required maxLength={60} defaultValue={v.metaTitle} />
            <Area label="Deskripsi mesin pencari (paling banyak 160 karakter)" name="metaDeskripsi" required maxLength={160} defaultValue={v.metaDescription} />
            <div>
              <Op op="simpan" label="Simpan" primary />
            </div>
            <Editor blocks={draft} claims={claims} />
            <div className="flex flex-wrap gap-3">
              <Op op="simpan" label="Simpan" primary />
              <Op op="ajukan" label="Ajukan" primary />
            </div>
            <p className="type-caption text-text-2">Ajukan menyimpan dulu, lalu memeriksa kata dan angka. Setelah diajukan, isi halaman terkunci.</p>
          </Act>
        </>
      ) : (
        <>
          <h2 className={H2}>Isi halaman</h2>
          <p className="mt-2 font-semibold">{v.title}</p>
          <ol className="mt-2 list-decimal pl-6">
            {draft.map((b, i) => (
              <li key={`${i}:${b.type}`}>
                <strong>{BLOCK_TEXT[b.type]}</strong>
                {': '}
                {b.type === 'HEADING' || b.type === 'PARAGRAPH' ? b.text : null}
                {b.type === 'LIST' ? b.items.join('; ') : null}
                {b.type === 'STEPS' ? stepsText(b.items).replace(/\n/g, '; ') : null}
                {b.type === 'HERO' ? b.title : null}
                {b.type === 'CARDS' ? b.items.map((x) => x.title).join('; ') : null}
                {b.type === 'TABLE' ? `${b.caption ?? ''} ${b.columns.join(', ')}: ${b.rows.map((r) => r.label).join('; ')}`.trim() : null}
                {b.type === 'FAQ' ? b.items.map((x) => x.q).join('; ') : null}
                {b.type === 'CLAIM' ? (cited.find((c) => c.id === b.claimId)?.text ?? 'klaim tidak ditemukan') : null}
                {b.type === 'FIGURE' ? (cited.find((c) => c.figureKey === b.figureKey) ? `${b.figureKey}: ${cited.find((c) => c.figureKey === b.figureKey)!.text}` : `${b.figureKey} (belum ada klaim)`) : null}
                {b.type === 'CTA' ? CTA_TEXT[b.kind] : null}
              </li>
            ))}
          </ol>
        </>
      )}

      <h2 className={H2}>Pemeriksaan otomatis</h2>
      <ul className="mt-2 list-disc pl-6">
        <li>{checks.claims ? 'Lolos' : 'Belum lolos'}: semua klaim dan angka resmi yang dikutip disetujui dan berlaku hari ini</li>
        <li>{checks.wording ? 'Lolos' : 'Belum lolos'}: tidak ada kata terlarang</li>
        <li>{checks.numbers ? 'Lolos' : 'Belum lolos'}: semua angka berasal dari klaim yang dikutip</li>
        <li>
          {strict.ok && draft.length > 0 ? 'Lolos' : 'Belum lolos'}: isi halaman lengkap dan valid{strict.ok ? '' : ` (${strict.error})`}
        </li>
      </ul>
      {missing.length > 0 && awaiting ? (
        <p role="alert" className="mt-2 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
          {`Penghalang: angka resmi ${missing.join(', ')} belum punya klaim yang disetujui dan berlaku hari ini. Setujui atau daftarkan klaimnya di Klaim sebelum versi ini diajukan.`}
        </p>
      ) : null}
      {notCleared.length > 0 && awaiting ? (
        <p className="mt-2 text-text-2">{`${notCleared.length} klaim yang dikutip belum lolos tinjauan hukum. Itu tidak menghalangi draf atau persetujuan, tetapi menghalangi Tayangkan.`}</p>
      ) : null}

      {changes.length > 0 ? (
        <>
          <h2 className={H2}>Perubahan dari versi yang tayang</h2>
          <ul className="mt-2 list-disc pl-6">
            {changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </>
      ) : null}

      <h2 className={H2}>Langkah</h2>
      {v.status === 'PENDING' && mayDecideClaim(access) ? (
        own ? (
          <p>Anda menulis, mengajukan, atau menyunting versi ini, jadi orang lain yang menyetujuinya.</p>
        ) : (
          <>
            {checksPass(checks) ? (
              <Act action={approveVersionAction} hidden={{ ...hidden, v: siteVersionToken({ ...v, blocks: v.blocks as never }, cited) }}>
                <Submit>Setujui</Submit>
              </Act>
            ) : (
              <p>Versi belum bisa disetujui: ada pemeriksaan otomatis yang belum lolos.</p>
            )}
            <Act action={rejectVersionAction} hidden={hidden}>
              <Area label="Catatan penolakan" name="catatan" required maxLength={300} />
              <Submit tone="secondary">Tolak</Submit>
            </Act>
          </>
        )
      ) : null}
      {v.status === 'PENDING' && !mayDecideClaim(access) ? <p>Menunggu persetujuan pemegang hak aiTeamManage.</p> : null}
      {v.status === 'APPROVED' && mayDecideClaim(access) ? (
        <Act action={publishVersionAction} hidden={hidden}>
          <p className="text-text-2">
            Menayangkan menggantikan versi yang sekarang tayang, yang lalu dipensiunkan.{notCleared.length > 0 ? ' Ada klaim yang belum lolos tinjauan hukum, jadi Tayangkan akan ditolak.' : ''}
          </p>
          <Submit>Tayangkan</Submit>
        </Act>
      ) : null}
      {v.status === 'APPROVED' && !mayDecideClaim(access) ? <p>Menunggu ditayangkan oleh pemegang hak aiTeamManage.</p> : null}
      {v.status === 'LIVE' && mayDecideClaim(access) ? (
        <Act action={retireVersionAction} hidden={hidden}>
          <Area label="Alasan menarik (1 sampai 300 karakter)" name="catatan" required maxLength={300} />
          <Submit tone="secondary">Tarik dari situs</Submit>
        </Act>
      ) : null}
      {v.status === 'DRAFT' || v.status === 'REJECTED' ? <p className="text-text-2">Ajukan dari formulir di atas.</p> : null}
      {(v.status === 'LIVE' || v.status === 'RETIRED') && !hasOpen && mayWriteClaim(access) ? (
        <Act action={startVersionAction} hidden={{ slug }}>
          <p className="text-text-2">Versi baru dimulai dari salinan versi terbaru.</p>
          <Submit tone="secondary">Buat versi baru</Submit>
        </Act>
      ) : null}

      <h2 className={H2}>Riwayat versi</h2>
      <ul className="mt-2 divide-y divide-rule border-y border-rule">
        {versions.map((x) => (
          <li key={x.id} className="flex flex-col gap-1 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Link variant="action" href={`/kelola-situs/${slug}?versi=${x.id}`}>{`Versi ${x.number}`}</Link>
              <VersionChip status={x.status} />
            </div>
            <p className="type-caption text-text-2">
              {`Dibuat ${stamp(x.createdAt)} oleh ${x.createdBy === session.sub ? 'Anda' : shortId(x.createdBy)}`}
              {x.submittedAt ? ` · diajukan ${stamp(x.submittedAt)}` : ''}
              {x.decidedAt && x.decidedBy ? ` · ${x.status === 'REJECTED' ? 'ditolak' : 'disetujui'} ${stamp(x.decidedAt)} oleh ${x.decidedBy === session.sub ? 'Anda' : shortId(x.decidedBy)}` : ''}
              {x.liveFrom ? ` · tayang ${stamp(x.liveFrom)}` : ''}
              {x.retiredAt ? ` · ditarik ${stamp(x.retiredAt)}${x.retiredNote ? `: ${x.retiredNote}` : ''}` : ''}
            </p>
          </li>
        ))}
      </ul>
      <div className="mt-6">
        <Link variant="action" href="/kelola-situs">
          Kembali ke daftar halaman
        </Link>
      </div>
    </TimFrame>
  );
}
