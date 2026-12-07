'use server';

// AI-18b: putting a depot clip on a frame of a video post, or taking it off, and cancelling one's own unfinished upload. The
// decisions are src/lib/video/clips.ts attachClip and cancelClip.
// AI-18c: "Dengar narasi" (src/lib/video/narration.ts listen) and the monthly narration cap (src/lib/video/tts-cap.ts setTtsCap).
// AI-18d: "Buat video" and the switch "Hentikan pembuatan video" (src/lib/video/render.ts); the queue is worked after the answer.
import { after } from 'next/server';

import { prisma } from '@/lib/db';
import { attachClip, cancelClip } from '@/lib/video/clips';
import { listen } from '@/lib/video/narration';
import { advanceRenders, requestRender, setRenderSwitch } from '@/lib/video/render';
import { setTtsCap } from '@/lib/video/tts-cap';

import { act, ID, text } from '../klaim/act';

export async function attachClipAction(form: FormData) {
  const id = text(form, 'id');
  const clip = text(form, 'klip');
  await act(ID.test(id) ? `/video/${id}` : '/video', '/video', false, (who, a) => attachClip(prisma, who, a, id, Number(text(form, 'frame')), clip || null));
}

export async function cancelUploadAction(form: FormData) {
  const id = text(form, 'id');
  await act(ID.test(id) ? `/video/${id}` : '/video', '/video', false, (who, a) => cancelClip(prisma, who, a, id, text(form, 'klip')));
}

export async function listenAction(form: FormData) {
  const id = text(form, 'id');
  await act(ID.test(id) ? `/video/${id}` : '/video', '/video', false, (_who, a) => listen(prisma, a, id));
}

export async function setTtsCapAction(form: FormData) {
  await act('/video', '/video', false, (who, a) => setTtsCap(prisma, who, a, text(form, 'plafon')));
}

/** Runs the render queue after the answer; a failure is logged (the next press or the 10-minute tick tries again). */
const workQueue = () => after(() => advanceRenders(prisma).catch((error: unknown) => console.error(`video render: ${(error as Error | null)?.name ?? 'error'}`)));

export async function renderAction(form: FormData) {
  const id = text(form, 'id');
  await act(ID.test(id) ? `/video/${id}` : '/video', '/video', false, async (who, a) => {
    const r = await requestRender(prisma, who, a, id);
    if (r.ok) workQueue();
    return r;
  });
}

export async function renderSwitchAction(form: FormData) {
  await act('/video', '/video', false, (who, a) => setRenderSwitch(prisma, who, a, text(form, 'aksi') === 'stop', text(form, 'alasan')));
}
