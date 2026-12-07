'use server';

// AI-18b: putting a depot clip on a frame of a video post, or taking it off. The decision is src/lib/video/clips.ts attachClip.
import { prisma } from '@/lib/db';
import { attachClip } from '@/lib/video/clips';

import { act, ID, text } from '../klaim/act';

export async function attachClipAction(form: FormData) {
  const id = text(form, 'id');
  const clip = text(form, 'klip');
  await act(ID.test(id) ? `/video/${id}` : '/video', '/video', false, (who, a) => attachClip(prisma, who, a, id, Number(text(form, 'frame')), clip || null));
}
