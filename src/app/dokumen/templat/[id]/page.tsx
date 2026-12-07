import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { quotesEnabled } from '@/lib/docs/config';
import { DOC_DONE, DOC_ERROR, KIND_TEXT, TEMPLATE_STATUS } from '@/lib/docs/labels';
import { buildSnapshot, checksPass, templateBlocks, templateChecks, templateToken } from '@/lib/docs/rules';
import { isUuid, longDate, wibClock, wibDate } from '@/lib/read/format';
import { pickableClaims } from '@/lib/site/read';
import type { SiteCited } from '@/lib/site/rules';
import { blockRefs } from '@/site/blocks';

import { Act, Area, Field, one, shortId, Submit } from '../../../calon-mitra/ui';
import { BLOCK_TEXT } from '@/lib/site/labels';
import { Editor, Op, unresolvedFigures } from '../../../kelola-situs/ui';
import { Notice } from '../../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../../tim-ai/ui';
import { Preview } from '../../preview';
import { approveTemplateAction, editTemplateAction, rejectTemplateAction, retireTemplateAction } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Templat dokumen' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const stamp = (d: Date) => `${longDate(wibDate(d))} ${wibClock(d)}`;
const TYPES = Object.fromEntries(Object.entries(BLOCK_TEXT).filter(([k]) => k !== 'FAQ' && k !== 'CTA'));

/** AI-24a: one template: the editor for a draft, the second-person steps for the rest, the preview against today's claims. */
export default async function TemplatPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!quotesEnabled()) notFound();
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam(`/dokumen/templat/${isUuid(id) ? id : ''}`);
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Dokumen">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  if (!isUuid(id)) notFound();
  const v = await prisma.quoteTemplate.findUnique({ where: { id }, include: { claims: { include: { claim: true } } } });
  if (!v) notFound();
  const today = wibDate(Date.now());
  const claims = await pickableClaims(prisma, today);
  const editable = mayWriteClaim(access) && v.status === 'DRAFT';
  const draft = templateBlocks(v.blocks) ?? [];
  const refs = blockRefs(draft);
  const cited: SiteCited[] =
    v.status === 'DRAFT'
      ? claims
          .filter((c) => refs.claimIds.includes(c.id) || (c.figureKey !== null && refs.figureKeys.includes(c.figureKey)))
          .map((c) => ({ id: c.id, text: c.text, status: 'APPROVED' as const, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey }))
      : v.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey }));
  const checks = templateChecks({ title: v.title, blocks: draft }, cited, today);
  const missing = unresolvedFigures(draft, claims);
  const notCleared = cited.filter((c) => {
    const known = claims.find((x) => x.id === c.id);
    return known !== undefined && known.legal !== 'CLEARED';
  });
  const items = buildSnapshot(draft, claims);
  const own = [v.createdBy, v.submittedBy, v.lastEditedBy].includes(session.sub);
  const hidden = { templateId: v.id };
  return (
    <TimFrame section="Dokumen">
      <h1 className="type-display mt-4">{`${KIND_TEXT[v.kind]}, templat ${v.number}`}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Chip kind={v.status === 'APPROVED' ? 'complete' : v.status === 'PENDING' ? 'attention' : 'empty'}>{TEMPLATE_STATUS[v.status] ?? v.status}</Chip>
        <span className="type-caption text-text-2">{`Dibuat ${stamp(v.createdAt)} oleh ${v.createdBy === session.sub ? 'Anda' : shortId(v.createdBy)}${v.submittedAt ? ` · diajukan ${stamp(v.submittedAt)}` : ''}${v.approvedAt && v.approvedBy ? ` · disetujui ${stamp(v.approvedAt)} oleh ${v.approvedBy === session.sub ? 'Anda' : shortId(v.approvedBy)}` : ''}`}</span>
      </div>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={DOC_ERROR} done={DOC_DONE} />
      {v.status === 'DRAFT' && v.rejectNote ? <p className="mt-2">Dikembalikan: {v.rejectNote}</p> : null}

      <h2 className={H2}>Pratinjau</h2>
      <p className="mt-2 text-text-2">Dibaca dengan angka hari ini, persis seperti yang dibekukan saat penawaran dikirim.</p>
      {items ? <Preview items={items} label="yang diserahkan ke calon mitra" /> : <p className="mt-2 text-attention-text">Pratinjau belum bisa dibuat: ada klaim atau angka yang belum disetujui dan berlaku hari ini.</p>}

      {editable ? (
        <>
          <h2 className={H2}>Ubah templat</h2>
          <Act action={editTemplateAction} hidden={hidden} className="mt-3 flex max-w-3xl flex-col gap-3">
            <Field label="Judul templat (paling banyak 120 karakter)" name="judul" required maxLength={120} defaultValue={v.title} />
            <div>
              <Op op="simpan" label="Simpan" primary />
            </div>
            <Editor blocks={draft} claims={claims} types={TYPES} />
            <div className="flex flex-wrap gap-3">
              <Op op="simpan" label="Simpan" primary />
              <Op op="ajukan" label="Ajukan" primary />
            </div>
            <p className="type-caption text-text-2">Ajukan menyimpan dulu, lalu memeriksa kata dan angka. Setelah diajukan, isi templat terkunci.</p>
          </Act>
        </>
      ) : null}

      <h2 className={H2}>Pemeriksaan otomatis</h2>
      <ul className="mt-2 list-disc pl-6">
        <li>{checks.claims ? 'Lolos' : 'Belum lolos'}: semua klaim dan angka resmi yang dikutip disetujui dan berlaku hari ini</li>
        <li>{checks.wording ? 'Lolos' : 'Belum lolos'}: tidak ada kata terlarang</li>
        <li>{checks.numbers ? 'Lolos' : 'Belum lolos'}: semua angka berasal dari klaim yang dikutip</li>
      </ul>
      {missing.length > 0 && v.status === 'DRAFT' ? (
        <p role="alert" className="mt-2 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
          {`Penghalang: angka resmi ${missing.join(', ')} belum punya klaim yang disetujui dan berlaku hari ini.`}
        </p>
      ) : null}
      {notCleared.length > 0 && v.status !== 'RETIRED' ? <p className="mt-2 text-text-2">{`${notCleared.length} klaim yang dikutip belum lolos tinjauan hukum. Itu tidak menghalangi draf, tetapi menghalangi persetujuan.`}</p> : null}

      <h2 className={H2}>Langkah</h2>
      {v.status === 'PENDING' && mayDecideClaim(access) ? (
        own ? (
          <p>Anda menulis, mengajukan, atau menyunting templat ini, jadi orang lain yang menyetujuinya.</p>
        ) : (
          <>
            {checksPass(checks) ? (
              <Act action={approveTemplateAction} hidden={{ ...hidden, v: templateToken({ title: v.title, blocks: draft, status: v.status, submittedAt: v.submittedAt }, cited) }}>
                <Submit>Setujui</Submit>
              </Act>
            ) : (
              <p>Templat belum bisa disetujui: ada pemeriksaan otomatis yang belum lolos.</p>
            )}
            <Act action={rejectTemplateAction} hidden={hidden}>
              <Area label="Catatan pengembalian" name="catatan" required maxLength={300} />
              <Submit tone="secondary">Kembalikan ke draf</Submit>
            </Act>
          </>
        )
      ) : null}
      {v.status === 'PENDING' && !mayDecideClaim(access) ? <p>Menunggu persetujuan pemegang hak aiTeamManage.</p> : null}
      {v.status === 'DRAFT' ? <p className="text-text-2">Ajukan dari formulir di atas.</p> : null}
      {(v.status === 'DRAFT' || v.status === 'APPROVED') && mayDecideClaim(access) ? (
        <Act action={retireTemplateAction} hidden={hidden}>
          <p className="text-text-2">{v.status === 'APPROVED' ? 'Penawaran yang sudah terkirim tetap memegang isinya sendiri. Tanpa templat yang disetujui, penawaran baru tidak bisa dibuat.' : 'Draf dibuang.'}</p>
          <Submit tone="secondary">{v.status === 'APPROVED' ? 'Pensiunkan templat' : 'Buang draf'}</Submit>
        </Act>
      ) : null}
      <div className="mt-6">
        <Link variant="action" href="/dokumen/templat">
          Kembali ke daftar templat
        </Link>
      </div>
    </TimFrame>
  );
}
