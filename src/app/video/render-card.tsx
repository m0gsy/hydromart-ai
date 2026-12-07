// AI-18d: the made video of a post (plan section 1, items 3, 5 and 6). On /video/<post> the "Video" card: per aspect timeline
// the status of its newest render, the player of its newest finished one, "Unduh MP4" of the video of the frames of the
// moment for a writer once the post is approved, and "Buat video" for a writer of a draft; the page fetches itself again
// every 15 s while a render waits or runs. The inbox shows the same players to the approver.
import { ASPECT_NAME } from '@/components/storyboard';
import { Button } from '@/components/ui';
import type { Frame } from '@/lib/video/frames';
import type { RenderRow, RenderView } from '@/lib/video/render';
import { RENDER_ERROR, RENDER_REQUEST_ERROR, RENDER_STATUS } from '@/lib/video/render-copy';

import { Act, Submit } from '../calon-mitra/ui';
import { Card } from '../ringkasan/views';
import { renderAction } from './actions';
import { AutoRefresh } from './auto-refresh';

type Aspect = Frame['aspect'];

const working = (r: RenderRow | undefined): boolean => r?.status === 'QUEUED' || r?.status === 'RUNNING';

/** "Antre", "Sedang dibuat", "Selesai" ("Selesai (versi lama)" from older frames), or "Gagal: <why>"; "Belum dibuat" before the first. */
export function statusLine(r: RenderRow | undefined): string {
  if (!r) return 'Belum dibuat';
  if (r.status === 'FAILED') return `${RENDER_STATUS.FAILED}: ${r.errorCode && Object.hasOwn(RENDER_ERROR, r.errorCode) ? RENDER_ERROR[r.errorCode] : RENDER_ERROR.RENDER_FAILED}`;
  if (r.status === 'DONE' && !r.current) return `${RENDER_STATUS.DONE} (versi lama)`;
  return RENDER_STATUS[r.status] ?? r.status;
}

/** One finished video in its own shape (9:16 narrow, 16:9 wide), played from the volume. */
export function RenderPlayer({ contentId, render }: { contentId: string; render: RenderRow }) {
  return (
    <video
      controls
      playsInline
      preload="metadata"
      src={`/api/video/${contentId}/renders/${render.id}`}
      aria-label={`Video ${ASPECT_NAME[render.aspect]}`}
      className={`w-full rounded-hm border border-rule bg-ink ${render.aspect === 'WIDE' ? 'max-w-3xl' : render.aspect === 'SQUARE' ? 'max-w-sm' : 'max-w-xs'}`}
    />
  );
}

export function RenderCard({ contentId, aspects, views, make, download, stopped }: {
  contentId: string;
  /** The aspect timelines of the frames, in order; none when the frames cannot be read. */
  aspects: readonly Aspect[];
  views: readonly RenderView[];
  /** "Buat video": a writer of a draft. */
  make: boolean;
  /** "Unduh MP4": a writer of an approved or published post. */
  download: boolean;
  /** "Hentikan pembuatan video" is on. */
  stopped: boolean;
}) {
  const of = (a: Aspect) => views.find((v) => v.aspect === a);
  const stale = aspects.filter((a) => !of(a)?.done?.current);
  const free = stale.filter((a) => !working(of(a)?.latest));
  // A render of an aspect the frames no longer have still holds "Ajukan" until it ends: its status is shown, nothing else.
  const gone = views.filter((v) => !aspects.includes(v.aspect) && working(v.latest));
  // In the server's order: the switch is read before the frames.
  const why = stopped ? RENDER_ERROR.SWITCHED_OFF : aspects.length === 0 ? RENDER_REQUEST_ERROR.RENDER_NO_FRAMES : null;
  const whyId = `buat-video-${contentId}`;
  return (
    <Card title="Video">
      {aspects.length + gone.length === 0 ? null : (
        <ul className="flex flex-col gap-6">
          {aspects.map((a) => {
            const v = of(a);
            // The newest render finished, but its file was purged since: the line tells of the older video played instead, or
            // that none is left.
            const purged = v?.latest.status === 'DONE' && v.done?.id !== v.latest.id;
            const line = purged ? (v.done ? statusLine(v.done) : RENDER_STATUS.PURGED) : statusLine(v?.latest);
            return (
              <li key={a} className="flex flex-col gap-2">
                <p className="type-label text-ink">Video {ASPECT_NAME[a]}</p>
                <p aria-live="polite">{line}</p>
                {v?.done ? (
                  <>
                    {v.done.current ? null : <p className="type-caption text-text-2">Video ini dibuat dari naskah atau klip sebelumnya.</p>}
                    <RenderPlayer contentId={contentId} render={v.done} />
                    {download && v.done.current ? (
                      <a href={`/api/video/${contentId}/renders/${v.done.id}?download=1`} download className="inline-flex min-h-12 w-fit items-center font-semibold underline underline-offset-4">
                        Unduh MP4 {ASPECT_NAME[a]}
                      </a>
                    ) : null}
                  </>
                ) : null}
              </li>
            );
          })}
          {gone.map((v) => (
            <li key={v.aspect} className="flex flex-col gap-2">
              <p className="type-label text-ink">Video {ASPECT_NAME[v.aspect]}</p>
              <p aria-live="polite">{statusLine(v.latest)}</p>
              <p className="type-caption text-text-2">Ukuran ini sudah tidak ada di frame naskah, jadi videonya tidak dipakai. Naskah bisa diajukan setelah pembuatannya berhenti.</p>
            </li>
          ))}
        </ul>
      )}
      {make ? (
        why || free.length === 0 ? (
          <div className="mt-3 flex flex-col gap-2">
            <p id={whyId} className="text-text-2">
              {why ?? (stale.length === 0 ? RENDER_REQUEST_ERROR.RENDER_CURRENT : RENDER_REQUEST_ERROR.RENDER_BUSY)}
            </p>
            {why || stale.length > 0 ? (
              <div>
                <Button isDisabled aria-describedby={whyId}>
                  Buat video
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <Act action={renderAction} hidden={{ id: contentId }}>
            <p className="type-caption text-text-2">Video dibuat dari frame, klip, dan narasi di halaman ini, lalu muncul di sini. Naskah baru bisa diajukan setelah videonya selesai.</p>
            <div>
              <Submit>Buat video</Submit>
            </div>
          </Act>
        )
      ) : null}
      {views.some((v) => working(v.latest)) ? <AutoRefresh seconds={15} /> : null}
    </Card>
  );
}
