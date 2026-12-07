// AI-18c: the month's narration use and its cap, for manage users on /video (the assistants' caps at /tim-ai are the pattern).
import { prisma } from '@/lib/db';
import { int } from '@/lib/read/format';
import { ttsMonth } from '@/lib/video/tts-cap';

import { Act, Field, Submit } from '../calon-mitra/ui';
import { setTtsCapAction } from './actions';

/** Awaited in place by the page (as waCapsCard is), so the page renders whole. */
export async function narrationCap(): Promise<React.ReactNode> {
  const { used, cap } = await ttsMonth(prisma);
  return (
    <section aria-labelledby="narasi-bulan-ini" className="mt-6 flex max-w-3xl flex-col gap-3 border-t border-ink pt-4">
      <h2 id="narasi-bulan-ini" className="type-h2">
        Narasi suara
      </h2>
      <p>{cap === null ? `${int.format(used)} karakter bulan ini. Plafon belum diatur, jadi narasi tidak dibuat.` : `${int.format(used)} dari ${int.format(cap)} karakter bulan ini`}</p>
      <Act action={setTtsCapAction} className="flex flex-wrap items-end gap-3">
        <div className="grow basis-64">
          <Field label="Plafon karakter per bulan" name="plafon" required maxLength={9} inputMode="numeric" hint="Contoh: 30000 atau 30.000" defaultValue={cap ?? undefined} />
        </div>
        <Submit tone="secondary">Simpan</Submit>
      </Act>
    </section>
  );
}
