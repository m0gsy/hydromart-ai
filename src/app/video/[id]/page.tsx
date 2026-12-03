import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip, Note } from '@/components/data-state';
import { Storyboard } from '@/components/storyboard';
import { Link } from '@/components/ui';
import { CHANNEL_TEXT, MADE_BY, STATUS_TEXT } from '@/lib/content/labels';
import { prisma } from '@/lib/db';
import { ASPECT_TEXT, videoEnabled } from '@/lib/video/config';
import { parseFrames } from '@/lib/video/frames';
import { stpwText } from '@/lib/video/rules';

import { shortId } from '../../calon-mitra/ui';
import { Card } from '../../ringkasan/views';
import { StatusChip } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Storyboard video' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The five rules of PDF page 18, in words a person can check against the frames below. */
const RULES = [
  'Hanya grafik dan tipografi: tanpa orang, depot, atau testimoni buatan AI.',
  'Label "Dibuat dengan AI" di setiap frame, kiri atas.',
  'Subtitle besar, maksimal 2 baris, di dalam zona aman (garis hijau putus-putus), di luar zona tombol aplikasi (arsir oranye).',
  'Angka paket hanya dari klaim prospektus yang disetujui; tanpa istilah kemitraan yang dilarang, passive income, atau janji pasti balik modal.',
  'Gerak hanya untuk memandu urutan baca; setiap teks diam cukup lama untuk dibaca.',
];

/** AK-7b: the storyboard of one video post. Same access as the inbox item; no video file is made or linked. */
export default async function StoryboardPage({ params }: { params: Promise<{ id: string }> }) {
  if (!videoEnabled()) notFound();
  const { id } = await params;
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
  const made = item.author === 'PERSON' ? `Dibuat oleh ${item.createdBy === session.sub ? 'Anda' : item.createdBy ? shortId(item.createdBy) : 'seseorang'}` : (MADE_BY[item.author] ?? '');
  return (
    <TimFrame section="Konten">
      <h1 className="type-display mt-4">Storyboard {item.title}</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Versi {item.version} untuk {CHANNEL_TEXT[item.channel]}, {asset.durationSec} detik, {ASPECT_TEXT[asset.aspect]}. {made}.
      </p>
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
      <div className="mt-6">
        {frames ? (
          <Storyboard frames={frames} durationSec={asset.durationSec} zones stpw={stpw} />
        ) : (
          <Note title="Video ini dibuat sebelum ada storyboard">
            <p className="whitespace-pre-line">{asset.shotList}</p>
            {asset.onScreenText ? <p className="mt-2 whitespace-pre-line">{asset.onScreenText}</p> : null}
          </Note>
        )}
      </div>
      <p className="mt-6 type-caption text-label">Tidak ada berkas video di sini: tim merekam dan mengunggahnya sendiri.</p>
      <div className="mt-4">
        <Link variant="action" href="/video">
          Kembali ke pustaka video
        </Link>
      </div>
    </TimFrame>
  );
}
