import { prisma } from '@/lib/db';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';
import { purgeVideo, type PurgeCounts } from '@/lib/video/purge';

export const dynamic = 'force-dynamic';

// ponytail: one purge per process (one web instance). n8n gives up on a call after 30 s and retries; a retry that comes
// while the first run still works waits for that run instead of starting a second one beside it.
let running: Promise<PurgeCounts> | null = null;

/**
 * AI-18f: n8n's 02:30 WIB call (n8n/workflows/ai-video-purge.json): the retention rules of the video files, the sweep of
 * what no row explains, and the quota alarm (src/lib/video/purge.ts). Body `{eventId: "ai-video-purge:<day>", day}` with
 * today's WIB day. It runs whatever the video switches say: a promise to delete a file holds while the feature is off, and
 * with nothing on the volume it does nothing. Answers the counts; 503 when the database failed or a file could not be
 * removed, so n8n retries (every step is safe twice) and then alarms.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const { eventId, day } = call.body;
  if (typeof day !== 'string' || day !== wibDate(new Date()) || eventId !== `ai-video-purge:${day}`) return json(400);
  try {
    running ??= purgeVideo(prisma).finally(() => {
      running = null;
    });
    return json(200, { day, ...(await running) });
  } catch (error) {
    console.error(`video purge: ${(error as Error | null)?.message ?? 'error'}`);
    return json(503);
  }
}
