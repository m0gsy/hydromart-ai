// AI-18b: the "Klip" row under a frame of the storyboard: the clip on the frame (or the kit design), and for a writer of a
// draft the choice among this post's finished clips, "Tanpa klip", and the uploader. Server component; the player and the
// uploader run in the browser (clip-client.tsx).
import type { Frame } from '@/lib/video/frames';

import { Act, Submit } from '../../calon-mitra/ui';
import { attachClipAction } from '../actions';
import { ClipPlayer, ClipUploader } from './clip-client';

/** A clip of the post as the page shows it; `mine` = the person viewing started it (only they can resume an unfinished one). */
export type PostClip = { id: string; name: string; status: 'UPLOADING' | 'READY'; bytes: number; declared: number; mine: boolean; modified: number | null };

const mb = (n: number) => (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',');

export function FrameClip({ contentId, frame, clips, editable }: { contentId: string; frame: Frame; clips: readonly PostClip[]; editable: boolean }) {
  const ready = clips.filter((c) => c.status === 'READY');
  const on = frame.clipId ? ready.find((c) => c.id === frame.clipId) : undefined;
  return (
    <div className="flex flex-col gap-2 border-t border-rule pt-3">
      <p className="type-kicker text-text-2">Klip</p>
      {on ? (
        <ClipPlayer src={`/api/video/${contentId}/clips/${on.id}`} name={on.name} />
      ) : frame.clipId ? (
        <p className="type-caption text-attention-text">Klip frame ini sudah tidak ada. Pasang klip lain, atau biarkan desain kit mengisi frame.</p>
      ) : (
        <p className="type-caption text-text-2">Tanpa klip: desain kit mengisi frame.</p>
      )}
      {editable ? (
        <details className="rounded-hm border border-rule p-3">
          <summary className="min-h-12 cursor-pointer content-center font-semibold text-ink">{on ? 'Ganti klip' : 'Pasang klip'}</summary>
          <div className="mt-3 flex flex-col gap-4">
            {ready.length > 0 ? (
              <Act action={attachClipAction} hidden={{ id: contentId, frame: String(frame.n) }} className="flex flex-col gap-2">
                <label className="flex flex-col gap-1">
                  <span className="type-label text-ink">Klip yang sudah diunggah ke naskah ini</span>
                  <select name="klip" defaultValue={on?.id ?? ''} className="min-h-12 w-full rounded-hm border border-ink bg-surface px-3 text-ink">
                    <option value="">Tanpa klip (desain kit)</option>
                    {ready.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({mb(c.bytes)} MB)
                      </option>
                    ))}
                  </select>
                </label>
                <div>
                  <Submit tone="secondary">Simpan pilihan</Submit>
                </div>
              </Act>
            ) : (
              <p className="type-caption text-text-2">Belum ada klip yang selesai diunggah ke naskah ini.</p>
            )}
            <ClipUploader contentId={contentId} n={frame.n} unfinished={clips.filter((c) => c.status === 'UPLOADING' && c.mine).map((c) => ({ id: c.id, name: c.name, declared: c.declared, modified: c.modified }))} attach={attachClipAction} />
          </div>
        </details>
      ) : null}
    </div>
  );
}
