import { prisma } from '@/lib/db';
import { readerFromToken } from '@/lib/agents/reader';
import { makeBriefing, noticeCapsReached } from '@/lib/agents/team';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * AI-29: n8n's 07:00 schedule asks for the morning briefing of today (WIB) and for the cap notices.
 * Body `{eventId: "ai-briefing:<day>", day}`; answers counts and ids only. Idempotent per day.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const { eventId, day } = call.body;
  if (typeof day !== 'string' || day !== wibDate(new Date()) || eventId !== `ai-briefing:${day}`) return json(400);
  try {
    const { made } = await makeBriefing(prisma, day, readerFromToken(call.hydromartToken));
    const { reached } = await noticeCapsReached(prisma);
    return json(200, { day, made, capsReached: reached });
  } catch (error) {
    console.error(`ai briefing: ${(error as Error).name}`);
    return json(503);
  }
}
