import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip, Note } from '@/components/data-state';
import { Storyboard } from '@/components/storyboard';
import { Link } from '@/components/ui';
import { CHANNEL_TEXT, MADE_BY, STATUS_TEXT } from '@/lib/content/labels';
import { prisma } from '@/lib/db';
import { mayWriteClaim } from '@/lib/claims/rules';
import { isSwitchedOff } from '@/lib/llm-guard';
import { ATTACH_DONE, ATTACH_ERROR } from '@/lib/video/clips';
import { ASPECT_TEXT, renderEnabled, videoEnabled } from '@/lib/video/config';
import { framesFromBody, parseFrames } from '@/lib/video/frames';
import { keptNarration } from '@/lib/video/narration';
import { RENDER_SWITCH, rendersOf } from '@/lib/video/render';
import { NARRATION_DONE, NARRATION_ERROR, RENDER_DONE, RENDER_REQUEST_ERROR } from '@/lib/video/render-copy';
import { stpwText } from '@/lib/video/rules';
import { firstTimeline, narrationText, timeline } from '@/lib/video/timeline';

import { one, shortId } from '../../calon-mitra/ui';
import { Card } from '../../ringkasan/views';
import { Notice, StatusChip } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { RenderCard } from '../render-card';
import { FrameClip, OpenUploads, type PostClip } from './clips';
import { NarrationCard } from './narration';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Storyboard video' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The five rules of PDF page 18, in words a person can check against the frames below. */
const RULES = [
  'Gambar depot dan orang hanya rekaman asli dari depot: tanpa wajah pelanggan, staf yang tampil sudah setuju; tanpa orang, depot, atau testimoni buatan AI.',
  'Suara narasi buatan AI: saat mengunggah, nyalakan label AI bawaan platform (Instagram dan Facebook: label AI; TikTok: konten buatan AI).',
  'Subtitle besar, maksimal 2 baris, di dalam zona aman (garis hijau putus-putus), di luar zona tombol aplikasi (arsir oranye).',
  'Angka paket hanya dari klaim prospektus yang disetujui; tanpa istilah kemitraan yang dilarang, passive income, atau janji pasti balik modal.',
  'Gerak hanya untuk memandu urutan baca; setiap teks diam cukup lama untuk dibaca.',
];

/**
 * AK-7b: the storyboard of one video post. Same access as the inbox item.
 * AI-18b: with VIDEO_RENDER_ENABLED on, each frame also shows its depot clip, and a writer of a draft puts clips on frames.
 */
export default async function StoryboardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!videoEnabled()) notFound();
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam(`/video/${UUID.test(id) ? id : ''}`);
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Konten">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  if (!UUID.test(id)) notFound();
  const item = await prisma.contentItem.findUnique({ where: { id }, include: { videoAsset: true } });
  const asset = item?.videoAsset;
  if (!item || item.format !== 'VIDEO' || !asset) notFound();
  const frames = parseFrames(asset.frames, asset.durationSec);
  const stpw = frames ? await stpwText(prisma, item.scheduledOn) : null;
  const render = renderEnabled();
  const writer = render && mayWriteClaim(access);
  const editable = writer && (item.status === 'DRAFT' || item.status === 'REJECTED');
  const clips: PostClip[] = render
    ? (
        await prisma.videoClip.findMany({ where: { contentId: id, purgedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true, originalName: true, status: true, bytes: true, declaredBytes: true, attestedBy: true, sourceModifiedMs: true } })
      ).map((c) => ({ id: c.id, name: c.originalName, status: c.status, bytes: Number(c.bytes), declared: Number(c.declaredBytes), mine: c.attestedBy === session.sub.toLowerCase(), modified: c.sourceModifiedMs === null ? null : Number(c.sourceModifiedMs) }))
    : [];
  // AI-18c: the narration of the first aspect timeline's words (a 16:9 cut says the same), when it is kept.
  const spoken = render && frames ? firstTimeline(frames) : null;
  const narration = spoken ? await keptNarration(prisma, id, narrationText(spoken)) : null;
  const fit = spoken && narration ? timeline(spoken, narration.alignment, narration.durationMs / 1000, asset.durationSec) : null;
  // AI-18d: the made videos; "Buat video" for a writer of a draft (disabled while the frames cannot be read or the switch is on).
  const views = render && frames ? await rendersOf(prisma, id) : [];
  const stopped = editable ? await isSwitchedOff(prisma, RENDER_SWITCH) : false;
  const made = item.author === 'PERSON' ? `Dibuat oleh ${item.createdBy === session.sub ? 'Anda' : item.createdBy ? shortId(item.createdBy) : 'seseorang'}` : (MADE_BY[item.author] ?? '');
  return (
    <TimFrame section="Konten">
      <h1 className="type-display mt-4">Storyboard {item.title}</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Versi {item.version} untuk {CHANNEL_TEXT[item.channel]}, {asset.durationSec} detik, {ASPECT_TEXT[asset.aspect]}. {made}.
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={{ ...ATTACH_ERROR, ...NARRATION_ERROR, ...RENDER_REQUEST_ERROR }} done={{ ...ATTACH_DONE, ...NARRATION_DONE, ...RENDER_DONE }} />
      <div className="mt-2 flex flex-wrap items-center gap-4">
        {item.status === 'PENDING' ? <Chip kind="waiting">{STATUS_TEXT.PENDING}</Chip> : <StatusChip status={item.status} text={STATUS_TEXT[item.status] ?? item.status} />}
        {item.status === 'PENDING' || item.status === 'REVISI' ? (
          <Link variant="primary" arrow href={`/inbox?tampil=semua&item=${encodeURIComponent(`CONTENT:${id}`)}`}>
            Buka di inbox
          </Link>
        ) : null}
        <Link variant="action" href={`/konten/${id}`}>
          Buka naskah
        </Link>
      </div>
      <div className="mt-6">
        <Card title="Aturan yang dipakai video ini">
          <ul className="list-disc pl-5">
            {RULES.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Card>
      </div>
      {spoken ? (
        <div className="mt-6">
          <NarrationCard contentId={id} audioId={narration?.id ?? null} tooLong={fit?.ok === false} editable={editable} />
        </div>
      ) : null}
      {render && (frames || editable) ? (
        <div className="mt-6">
          <RenderCard
            contentId={id}
            aspects={frames ? [...new Set(frames.map((f) => f.aspect))] : []}
            views={views}
            make={editable}
            download={writer && (item.status === 'APPROVED' || item.status === 'TAYANG')}
            stopped={stopped}
          />
        </div>
      ) : null}
      {writer ? <OpenUploads contentId={id} clips={clips} /> : null}
      <div className="mt-6">
        {frames ? (
          <Storyboard frames={frames} durationSec={asset.durationSec} zones stpw={stpw} below={render ? (f) => <FrameClip contentId={id} frame={f} clips={clips} editable={editable} /> : undefined} />
        ) : (
          <Note title={framesFromBody(item.body, asset.durationSec, asset.aspect) ? 'Video ini dibuat sebelum ada storyboard' : 'Frame tidak bisa disusun: naskah terlalu panjang untuk durasinya.'}>
            <p className="whitespace-pre-line">{asset.shotList}</p>
            {asset.onScreenText ? <p className="mt-2 whitespace-pre-line">{asset.onScreenText}</p> : null}
          </Note>
        )}
      </div>
      <p className="mt-6 type-caption text-label">
        {render ? 'Klip depot dipasang per frame di sini. Tim mengunggah videonya sendiri ke kanal, lalu menandainya di halaman naskah.' : 'Tidak ada berkas video di sini: tim merekam dan mengunggahnya sendiri.'}
      </p>
      <div className="mt-4">
        <Link variant="action" href="/video">
          Kembali ke pustaka video
        </Link>
      </div>
    </TimFrame>
  );
}
