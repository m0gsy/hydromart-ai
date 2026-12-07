// AI-18d: "Hentikan pembuatan video" for manage users on /video (plan section 1, item 7): the kill switch video:render, with a
// reason both ways, as the assistants' switches at /tim-ai. Stopping cancels the videos that wait; one being made finishes.
import { prisma } from '@/lib/db';
import { RENDER_SWITCH } from '@/lib/video/render';

import { Act, Field, Submit } from '../calon-mitra/ui';
import { renderSwitchAction } from './actions';

/** Awaited in place by the page (as narrationCap is), so the page renders whole. */
export async function renderSwitch(): Promise<React.ReactNode> {
  // Unreadable switches read as stopped, as the queue reads them (isSwitchedOff).
  const engaged = new Set((await prisma.killSwitch.findMany({ where: { scope: { in: ['all', RENDER_SWITCH] }, engaged: true }, select: { scope: true } }).catch(() => null))?.map((k) => k.scope) ?? [RENDER_SWITCH]);
  const own = engaged.has(RENDER_SWITCH);
  return (
    <section aria-labelledby="pembuatan-video" className="mt-6 flex max-w-3xl flex-col gap-3 border-t border-ink pt-4">
      <h2 id="pembuatan-video" className="type-h2">
        Pembuatan video
      </h2>
      <p>
        {own
          ? `Dihentikan. "Buat video" ditolak sampai dinyalakan lagi.${engaged.has('all') ? ' Semua kerja AI juga sedang dihentikan di Tim AI; video baru dibuat lagi setelah keduanya dinyalakan.' : ''}`
          : engaged.has('all')
            ? 'Berhenti karena semua kerja AI sedang dihentikan di Tim AI.'
            : 'Berjalan. Hentikan bila videonya bermasalah; video yang antre ikut dibatalkan, yang sedang dibuat diselesaikan.'}
      </p>
      <Act action={renderSwitchAction} hidden={{ aksi: own ? 'start' : 'stop' }} className="flex flex-wrap items-end gap-3">
        <div className="grow basis-64">
          <Field label="Alasan" name="alasan" required maxLength={500} />
        </div>
        <Submit tone="secondary">{own ? 'Nyalakan pembuatan video' : 'Hentikan pembuatan video'}</Submit>
      </Act>
    </section>
  );
}
