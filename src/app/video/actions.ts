'use server';

// AI-18b: putting a depot clip on a frame of a video post, or taking it off, and cancelling one's own unfinished upload. The
// decisions are src/lib/video/clips.ts attachClip and cancelClip.
import { prisma } from '@/lib/db';
import { attachClip, cancelClip } from '@/lib/video/clips';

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
