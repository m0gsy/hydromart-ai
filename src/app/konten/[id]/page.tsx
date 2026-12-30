import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { RevisionNote, VersionChip } from '@/components/revision';
import { Link } from '@/components/ui';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { AUTHOR_TEXT, CHANNEL_TEXT, CONTENT_DONE, CONTENT_ERROR, FORMAT_TEXT, RULE_TEXT, STATUS_TEXT, TOPIC_TEXT } from '@/lib/content/labels';
import { checksPass, contentChecks, contentVersion, withVideo } from '@/lib/content/rules';
import { prisma } from '@/lib/db';
import { gbpConfig } from '@/lib/gbp/config';
import { GBP_DONE, GBP_ERROR, PUBLICATION_TEXT } from '@/lib/gbp/labels';
import { gbpPostOk } from '@/lib/gbp/publish';
import { longDate, wibClock, wibDate } from '@/lib/read/format';
import { ASPECT_TEXT, videoLinks } from '@/lib/video/config';
import { AI_LABEL_CHECK, stpwText, videoRuleChecks, videoRuleInput, videoRulesPass } from '@/lib/video/rules';

import { Act, Area, Field, Pick, one, shortId, Submit } from '../../calon-mitra/ui';
import { Notice, StatusChip } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { approveContentAction, nextContentVersionAction, rejectContentAction, reviseContentAction, submitContentAction, takeBackContentAction, tayangContentAction, updateContentAction } from '../actions';
import { retryPublicationAction } from '../gbp-actions';
import { ContentFields } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Naskah' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** AI-30: one post: its words, cited claims, checks, status and history. A post is only ever published by hand on the channel. */
export default async function KontenDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam(`/konten/${UUID.test(id) ? id : ''}`);
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Konten">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  if (!UUID.test(id)) notFound();
  const item = await prisma.contentItem.findUnique({ where: { id }, include: { claims: { include: { claim: true } }, videoAsset: true, previous: { select: { id: true, version: true, revisionNote: true } }, next: { select: { id: true, version: true } } } });
  if (!item) notFound();
  const google = item.channel === 'GOOGLE_BUSINESS';
  if (google && !gbpConfig().enabled) notFound();
  const [places, publications] = google
    ? await Promise.all([
        item.status === 'PENDING' ? prisma.gbpLocation.findMany({ where: { active: true, verified: true }, orderBy: { title: 'asc' }, take: 100 }) : [],
        prisma.gbpPublication.findMany({ where: { contentItemId: id }, include: { location: true }, orderBy: { createdAt: 'asc' } }),
      ])
    : [[], []];
  const gbpOk = !google || gbpPostOk(item.body);
  const cited = item.claims.map(({ claim: c }) => c);
  const checked = withVideo(item, item.videoAsset);
  const checks = contentChecks(checked, cited);
  const asset = item.videoAsset;
  const links = asset ? videoLinks(asset.trackingCode) : null;
  const editable = mayWriteClaim(access) && (item.status === 'DRAFT' || item.status === 'REJECTED');
  const today = wibDate(Date.now());
  const pickable = editable
    ? await prisma.claim.findMany({
        where: { OR: [{ id: { in: cited.map((c) => c.id) } }, { status: 'APPROVED', OR: [{ validTo: null }, { validTo: { gte: today } }] }] },
        orderBy: { createdAt: 'desc' },
        take: 200,
      })
    : [];
  const own = item.createdBy === session.sub;
  // The checks that failed, as the choices of "Minta revisi".
  // AI-AK7b: a video with frames is held to its 8 rules; a post, or a video made before frames, to the four it always had.
  const videoIn = asset?.frames ? videoRuleInput(item, cited, await stpwText(prisma, item.scheduledOn)) : null;
  const videoChecks = videoIn ? videoRuleChecks(videoIn) : null;
  const failedRules = Object.fromEntries(
    videoChecks
      ? videoChecks.filter((c) => c.result === 'fail' && c.code).map((c) => [c.code!, RULE_TEXT[c.code!] ?? c.code!])
      : (['claims', 'wording', 'numbers', 'fits'] as const).filter((k) => checks[k] === false).map((k) => [k, RULE_TEXT[k]!]),
  );
  return (
    <TimFrame section="Konten">
      <h1 className="type-display mt-4">{item.title}</h1>
      <div className="mt-2 flex flex-wrap gap-2">
        <StatusChip status={item.status} text={STATUS_TEXT[item.status] ?? item.status} />
        <VersionChip version={item.version} />
      </div>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={{ ...CONTENT_ERROR, ...GBP_ERROR }} done={{ ...CONTENT_DONE, ...GBP_DONE }} />
      <p className="mt-4 text-text-2">
        Tayang {longDate(item.scheduledOn)} · {CHANNEL_TEXT[item.channel]} · {FORMAT_TEXT[item.format]} · {TOPIC_TEXT[item.topic]} · {AUTHOR_TEXT[item.author]}
        {item.model ? ` (${item.model})` : ''}
      </p>
      {item.status === 'REJECTED' && item.rejectNote ? <p className="mt-2">Ditolak: {item.rejectNote}</p> : null}
      <div className="mt-2">
        <RevisionNote
          version={item.version}
          note={item.revisionNote}
          ruleText={item.rejectRule ? (RULE_TEXT[item.rejectRule] ?? item.rejectRule) : null}
          previous={item.previous ? { href: `/konten/${item.previous.id}`, version: item.previous.version, note: item.previous.revisionNote } : null}
          next={item.next ? { href: `/konten/${item.next.id}`, version: item.next.version } : null}
        />
      </div>

      {editable ? (
        <>
          <h2 className={H2}>Ubah naskah</h2>
          <Act action={updateContentAction} hidden={{ id }}>
            <ContentFields
              v={{ scheduledOn: item.scheduledOn, channel: item.channel, format: item.format, topic: item.topic, title: item.title, body: item.body, visualBrief: item.visualBrief, video: asset ? { durationSec: asset.durationSec, aspect: asset.aspect, shotList: asset.shotList, onScreenText: asset.onScreenText } : undefined }}
              claims={pickable}
              cited={cited.map((c) => c.id)}
            />
            <Submit tone="secondary">Simpan</Submit>
          </Act>
        </>
      ) : (
        <>
          <h2 className={H2}>Isi naskah</h2>
          <p className="mt-2 max-w-3xl whitespace-pre-wrap">{item.body}</p>
          <h2 className={H2}>Brief visual</h2>
          <p className="mt-2 max-w-3xl">{item.visualBrief || 'Tidak ada.'}</p>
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

      {asset && links ? (
        <>
          <h2 className={H2}>Video</h2>
          <p className="mt-2">
            {asset.durationSec} detik · {ASPECT_TEXT[asset.aspect]} · kode pelacak <strong>{asset.trackingCode}</strong>
          </p>
          <h3 className="type-label mt-2 text-ink">Daftar adegan</h3>
          <p className="max-w-3xl whitespace-pre-wrap">{asset.shotList}</p>
          <h3 className="type-label mt-2 text-ink">Teks di layar</h3>
          <p className="max-w-3xl whitespace-pre-wrap">{asset.onScreenText || 'Tidak ada.'}</p>
          {asset.frames ? (
            <p className="mt-2">
              <Link variant="action" arrow href={`/video/${id}`}>
                Buka storyboard
              </Link>
            </p>
          ) : null}
          <p className="mt-2 text-text-2">Taruh salah satu tautan ini di deskripsi, bio, atau komentar yang disematkan, supaya calon mitra dari video ini terhitung.</p>
          <ul className="list-disc pl-6">
            <li>Formulir: {links.form ?? 'AI_WEB_URL belum diatur'}</li>
            <li>WhatsApp: {links.whatsapp ?? 'WA3_PUBLIC_E164 belum diatur'}</li>
          </ul>
        </>
      ) : null}

      <h2 className={H2}>Pemeriksaan otomatis</h2>
      <ul className="mt-2 list-disc pl-6">
        {videoChecks
          ? videoChecks.map((c) => (
              <li key={c.text}>
                {c.result === 'pass' ? 'Lolos' : c.result === 'manual' ? 'Cek manual' : 'Belum lolos'}: {c.text}
              </li>
            ))
          : null}
        {videoChecks ? null : (
          <>
            <li>{checks.claims ? 'Lolos' : 'Belum lolos'}: semua klaim yang dikutip disetujui dan berlaku pada tanggal tayang</li>
            <li>{checks.wording ? 'Lolos' : 'Belum lolos'}: tidak ada kata terlarang</li>
            <li>{checks.numbers ? 'Lolos' : 'Belum lolos'}: semua angka berasal dari klaim yang dikutip</li>
            {checks.fits === undefined ? null : <li>{checks.fits ? 'Lolos' : 'Belum lolos'}: narasi muat dalam durasi video</li>}
          </>
        )}
        {google ? <li>{gbpOk ? 'Lolos' : 'Belum lolos'}: untuk Google Bisnis, paling banyak 1400 karakter, tanpa nomor telepon, email, atau alamat web, dan ditutup kalimat ajakan tetap</li> : null}
      </ul>
      {google && publications.length > 0 ? (
        <>
          <h2 className={H2}>Google Bisnis</h2>
          <ul className="mt-2 divide-y divide-rule border-y border-rule">
            {publications.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <span className={p.status === 'FAILED' ? 'text-attention-text' : ''}>
                  {p.location.title || p.location.googleName}: {p.status === 'QUEUED' && !(p.location.active && p.location.verified) ? 'Menunggu lokasi aktif' : PUBLICATION_TEXT[p.status]}
                  {p.errorCode ? ` (${p.errorCode})` : ''}
                  {p.status === 'FAILED' && p.errorCode === 'AMBIGUOUS' ? <span className="block">Periksa di Google dulu: posting ini mungkin sudah tayang.</span> : null}
                  {p.searchUrl ? (
                    <>
                      {' '}
                      <Link variant="action" href={p.searchUrl}>
                        Lihat postingan
                      </Link>
                    </>
                  ) : null}
                </span>
                {p.status === 'FAILED' && mayWriteClaim(access) ? (
                  <Act action={retryPublicationAction} hidden={{ id, pub: p.id }} className="flex">
                    {p.errorCode === 'AMBIGUOUS' ? (
                      <label className="flex min-h-12 items-center gap-2">
                        <input type="checkbox" name="sudah" value="ya" />
                        <span>Saya sudah memeriksa Google, posting ini belum ada</span>
                      </label>
                    ) : null}
                    <Submit tone="secondary">Coba lagi</Submit>
                  </Act>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h2 className={H2}>Langkah</h2>
      {(item.status === 'DRAFT' || item.status === 'REJECTED') && mayWriteClaim(access) ? (
        <Act action={submitContentAction} hidden={{ id }}>
          <p className="text-text-2">Ajukan setelah Anda membaca naskahnya. Pemeriksaan di atas harus lolos.</p>
          <Submit>Ajukan</Submit>
        </Act>
      ) : null}
      {item.status === 'PENDING' && mayDecideClaim(access) ? (
        own ? (
          <p>Anda penulis naskah ini, jadi orang lain yang menyetujuinya.</p>
        ) : (
          <>
            {checksPass(checks) && gbpOk && (!videoChecks || videoRulesPass(videoChecks)) ? (
              <Act action={approveContentAction} hidden={{ id, v: contentVersion(checked, cited) }}>
                {google ? (
                  <fieldset className="flex flex-col gap-2">
                    <legend className="type-label text-ink">Lokasi tujuan (aktif dan terverifikasi)</legend>
                    {places.length === 0 ? <p>Belum ada lokasi aktif. Aktifkan di halaman kalender.</p> : null}
                    {places.map((l) => (
                      <label key={l.id} className="flex min-h-12 items-center gap-2">
                        <input type="checkbox" name="lokasi" value={l.id} />
                        <span>{l.title || l.googleName}</span>
                      </label>
                    ))}
                  </fieldset>
                ) : null}
                <Submit>Setujui</Submit>
              </Act>
            ) : (
              <p>Naskah belum bisa disetujui: ada pemeriksaan otomatis yang belum lolos.</p>
            )}
            <Act action={reviseContentAction} hidden={{ id }}>
              <Area label="Catatan revisi" name="catatan" required maxLength={500} />
              <Pick label="Aturan yang belum lolos (boleh dikosongkan)" name="aturan" options={failedRules} empty="Tidak menyebut aturan" />
              <Submit tone="secondary">Minta revisi</Submit>
            </Act>
            <Act action={rejectContentAction} hidden={{ id }}>
              <Area label="Catatan penolakan" name="catatan" required maxLength={300} />
              <Submit tone="secondary">Tolak</Submit>
            </Act>
          </>
        )
      ) : null}
      {item.status === 'REVISI' && !item.next && mayWriteClaim(access) ? (
        <Act action={nextContentVersionAction} hidden={{ id }}>
          <p className="text-text-2">Naskah ini ditutup. Versi berikutnya adalah draf baru berisi naskah dan klaim yang sama untuk Anda sunting.</p>
          <Submit>Buat versi berikutnya</Submit>
        </Act>
      ) : null}
      {item.status === 'PENDING' && !mayDecideClaim(access) ? <p>Menunggu persetujuan pemegang hak aiTeamManage.</p> : null}
      {item.status === 'APPROVED' && google ? <p>Tayang otomatis ke lokasi yang dicentang saat jadwalnya tiba, bila posting tidak sedang dijeda.</p> : null}
      {item.status === 'APPROVED' && !google && mayWriteClaim(access) ? (
        <Act action={tayangContentAction} hidden={{ id }}>
          <p className="text-text-2">Tayangkan sendiri di kanal, lalu catat di sini. Mencatat tidak menayangkan apa pun.{asset ? ` Video wajib punya alamat publik (YouTube, TikTok, Instagram, atau Facebook), dan klaim yang wajib tinjauan hukum harus sudah lolos. ${AI_LABEL_CHECK}.` : ''}</p>
          <Field label="Hari tayang sebenarnya" name="hari" type="date" required defaultValue={item.scheduledOn} />
          <Field label={asset ? 'Alamat publik video (https)' : 'Tautan postingan (opsional, https)'} name="tautan" required={Boolean(asset)} maxLength={300} />
          <Submit>{asset ? 'Tandai sudah diunggah' : 'Tandai sudah tayang'}</Submit>
        </Act>
      ) : null}
      {item.status === 'APPROVED' && !item.decidedBy && mayDecideClaim(access) ? (
        <Act action={takeBackContentAction} hidden={{ id }}>
          <p className="text-text-2">Menarik persetujuan otomatis: naskah kembali menjadi draf dan menunggu orang.</p>
          <Submit tone="secondary">Tarik kembali</Submit>
        </Act>
      ) : null}
      {item.status === 'TAYANG' ? (
        <p>
          Sudah tayang {item.tayangOn ? longDate(item.tayangOn) : ''}.{' '}
          {item.tayangUrl ? (
            <Link variant="action" href={item.tayangUrl}>
              Lihat postingan
            </Link>
          ) : null}
        </p>
      ) : null}

      <h2 className={H2}>Riwayat</h2>
      <ul className="mt-2 list-disc pl-6">
        <li>
          Dibuat {longDate(wibDate(item.createdAt))} {wibClock(item.createdAt)} oleh {item.createdBy ? (own ? 'Anda' : shortId(item.createdBy)) : AUTHOR_TEXT[item.author]}
        </li>
        {item.submittedAt ? (
          <li>
            Diajukan {longDate(wibDate(item.submittedAt))} {wibClock(item.submittedAt)}
          </li>
        ) : null}
        {item.decidedAt && !item.decidedBy ? (
          <li>
            Disetujui otomatis: lulus semua pemeriksaan. {longDate(wibDate(item.decidedAt))} {wibClock(item.decidedAt)}
          </li>
        ) : null}
        {item.decidedAt && item.decidedBy ? (
          <li>
            {item.status === 'REJECTED' ? 'Ditolak' : item.status === 'REVISI' ? 'Revisi diminta' : 'Disetujui'} {longDate(wibDate(item.decidedAt))} {wibClock(item.decidedAt)} oleh {item.decidedBy === session.sub ? 'Anda' : shortId(item.decidedBy)}
          </li>
        ) : null}
      </ul>
      <div className="mt-6">
        <Link variant="action" href="/konten">
          Kembali ke kalender
        </Link>
      </div>
    </TimFrame>
  );
}
