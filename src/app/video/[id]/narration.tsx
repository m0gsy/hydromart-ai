// AI-18c: the "Narasi" card of a storyboard: the kept voice-over of the script as its frames say it now (a warning when it
// runs longer than the video allows), and for a writer of a draft "Dengar narasi" while there is none yet.
import { RENDER_ERROR } from '@/lib/video/render-copy';

import { Act, Submit } from '../../calon-mitra/ui';
import { Card } from '../../ringkasan/views';
import { listenAction } from '../actions';

export function NarrationCard({ contentId, audioId, tooLong, editable }: { contentId: string; audioId: string | null; tooLong: boolean; editable: boolean }) {
  return (
    <Card title="Narasi">
      {audioId ? (
        <audio controls preload="none" src={`/api/video/${contentId}/audio/${audioId}`} aria-label="Narasi naskah ini" className="w-full" />
      ) : (
        <p className="text-text-2">Belum ada suara untuk naskah ini.</p>
      )}
      {tooLong ? <p className="mt-2 text-attention-text">{RENDER_ERROR.NARRATION_TOO_LONG}</p> : null}
      {editable && !audioId ? (
        <Act action={listenAction} hidden={{ id: contentId }}>
          <p className="type-caption text-text-2">Suara dibuat dari subtitle frame di bawah dan memakai kuota karakter narasi bulan ini. Naskah yang sama diputar ulang tanpa biaya.</p>
          <div>
            <Submit tone="secondary">Dengar narasi</Submit>
          </div>
        </Act>
      ) : null}
    </Card>
  );
}
