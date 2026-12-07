import { after } from 'next/server';

import { prisma } from '@/lib/db';
import { json, readN8nCall } from '@/lib/n8n-route';
import { renderEnabled } from '@/lib/video/config';
import { advanceRenders } from '@/lib/video/render';

export const dynamic = 'force-dynamic';

/**
 * AI-18d: n8n's call every 10 minutes (n8n/workflows/ai-video-tick.json). A render starts when "Buat video" is pressed; this
 * call picks up what a restart of the web or a busy worker left waiting and ends a render lost for 15 minutes. Body
 * `{eventId: "ai-video-tick:<WIB day>T<hh>:<m0>"}`, only shape-checked: the queue is safe to work at any time, and twice at
 * once (one render on the box at a time). Answers 202 at once; the queue is worked after the answer, up to 13 minutes a
 * render. While VIDEO_RENDER_ENABLED is blank it answers 200 `{off: true}`: a 404 would ring the failure alarm every 10 minutes.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  if (typeof call.body.eventId !== 'string' || !/^ai-video-tick:\d{4}-\d{2}-\d{2}T\d{2}:[0-5]0$/.test(call.body.eventId)) return json(400);
  if (!renderEnabled()) return json(200, { off: true });
  after(() => advanceRenders(prisma).catch((error: unknown) => console.error(`video tick: ${(error as Error | null)?.name ?? 'error'}`)));
  return json(202, { started: true });
}
