import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { CHANNEL_TEXT, STATUS_TEXT } from '@/lib/content/labels';
import { prisma } from '@/lib/db';
import { addDays, dayLabel, wibDate } from '@/lib/read/format';
import { ASPECT_TEXT, renderEnabled, videoEnabled } from '@/lib/video/config';
import { ATTACH_ERROR } from '@/lib/video/clips';
import { CAP_DONE, CAP_ERROR, NARRATION_ERROR, RENDER_REQUEST_ERROR, SWITCH_DONE, SWITCH_ERROR } from '@/lib/video/render-copy';

import { one } from '../calon-mitra/ui';
import { Notice, StatusChip } from '../klaim/ui';
import { gate, openTeam, TimFrame } from '../tim-ai/ui';
import { narrationCap } from './narration-cap';
import { renderSwitch } from './render-switch';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Pustaka video' };

/** AI-18: the library of video posts and, on a second tab, the upload schedule. Videos are links only: made and uploaded by hand. */
export default async function VideoPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!videoEnabled()) notFound();
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/video');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Konten">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const jadwal = one(q.tab) === 'jadwal';
  const today = wibDate(Date.now());
  const items = await prisma.contentItem.findMany({
    where: { format: 'VIDEO', ...(jadwal ? { scheduledOn: { gte: today, lt: addDays(today, 28) }, status: { in: ['APPROVED', 'PENDING'] } } : {}) },
    include: { videoAsset: true },
    orderBy: [{ scheduledOn: jadwal ? 'asc' : 'desc' }, { createdAt: 'asc' }],
    take: 200,
  });
  // A video approved for a day that has passed and not yet marked uploaded (computed on read, no notification).
  const late = jadwal ? await prisma.contentItem.findMany({ where: { format: 'VIDEO', status: 'APPROVED', scheduledOn: { lt: today } }, include: { videoAsset: true }, orderBy: { scheduledOn: 'asc' }, take: 50 }) : [];
  const rows = jadwal ? [...late, ...items] : items;
  const channels = [...new Set(rows.map((i) => i.channel))];
  const row = (i: (typeof rows)[number]) => (
    <li key={i.id} className="flex flex-col gap-1 p-3">
      <Link variant="action" href={`/konten/${i.id}`}>
        {i.title}
      </Link>
      <p className="type-caption text-text-2">
        {CHANNEL_TEXT[i.channel]} · rencana {dayLabel(i.scheduledOn)}
        {i.videoAsset ? ` · ${i.videoAsset.durationSec} detik · ${ASPECT_TEXT[i.videoAsset.aspect]} · ${i.videoAsset.trackingCode}` : ''}
        {i.tayangOn ? ` · diunggah ${dayLabel(i.tayangOn)}` : ''}
      </p>
      <div>
        <StatusChip status={i.status} text={STATUS_TEXT[i.status] ?? i.status} />
        {i.status === 'APPROVED' && i.scheduledOn < today ? <span className="ml-2 font-semibold">Belum diunggah</span> : null}
      </div>
      {i.videoAsset?.frames ? (
        <Link variant="action" href={`/video/${i.id}`}>
          Buka storyboard
        </Link>
      ) : null}
      {i.tayangUrl ? (
        <Link variant="action" href={i.tayangUrl}>
          Lihat video
        </Link>
      ) : null}
    </li>
  );
  return (
    <TimFrame section="Konten">
      <h1 className="type-display mt-4">Pustaka video</h1>
      <p className="mt-2 text-text-2">
        {renderEnabled()
          ? 'Naskah, jadwal, klip, dan alamat publik tiap video. Klip depot dipasang per frame di halaman storyboard; tim mengunggah videonya sendiri ke kanal, lalu menandainya di halaman naskah.'
          : 'Naskah, jadwal, dan alamat publik tiap video. Tidak ada berkas video di sini: tim merekam dan mengunggahnya sendiri, lalu menandainya di halaman naskah.'}
      </p>
      {/* A storyboard form whose post id is not an id comes back here with its own code. */}
      <Notice e={one(q.e)} ok={one(q.ok)} errors={{ ...ATTACH_ERROR, ...NARRATION_ERROR, ...RENDER_REQUEST_ERROR, ...CAP_ERROR, ...SWITCH_ERROR }} done={{ ...CAP_DONE, ...SWITCH_DONE }} />
      <nav className="mt-4 flex gap-6" aria-label="Tampilan">
        <Link variant="action" href="/video">
          Pustaka
        </Link>
        <Link variant="action" href="/video?tab=jadwal">
          Jadwal unggah
        </Link>
        <Link variant="action" arrow href="/konten/baru?format=VIDEO">
          Tambah naskah video
        </Link>
      </nav>
      {renderEnabled() && access.manage ? await narrationCap() : null}
      {renderEnabled() && access.manage ? await renderSwitch() : null}
      {rows.length === 0 ? (
        <div className="mt-4">
          <Note title={jadwal ? 'Tidak ada video yang dijadwalkan di empat minggu ini' : 'Belum ada naskah video'}>Naskah video dibuat dari halaman Konten.</Note>
        </div>
      ) : jadwal ? (
        channels.map((ch) => (
          <section key={ch} className="mt-6 border-t border-ink pt-4" aria-label={CHANNEL_TEXT[ch]}>
            <h2 className="type-h2">{CHANNEL_TEXT[ch]}</h2>
            <ul className="mt-2 divide-y divide-rule border-y border-rule">{rows.filter((i) => i.channel === ch).map(row)}</ul>
          </section>
        ))
      ) : (
        <ul className="mt-4 divide-y divide-rule border-y border-rule">{rows.map(row)}</ul>
      )}
      <p className="mt-4 type-caption text-label">Jumlah calon mitra per video akan muncul di sini setelah pelacakan sumber (atribusi) aktif; kode pelacak tiap video sudah tercatat.</p>
    </TimFrame>
  );
}
