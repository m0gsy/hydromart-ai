import { morningRound } from '@/lib/agents/ops/scan';
import { prisma } from '@/lib/db';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * n8n's 06:40 schedule asks the agents that work by rules to do their morning round (src/lib/agents/ops/scan.ts). HD is read
 * as the AI web's own machine account; n8n hands over no credential. Body `{eventId: "ai-agent-scan:<day>", day}`; answers
 * agent ids only. 503 when an agent failed, after the others ran, so the alarm rings; a rerun does only what is not done yet.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const { eventId, day } = call.body;
  if (typeof day !== 'string' || day !== wibDate(new Date()) || eventId !== `ai-agent-scan:${day}`) return json(400);
  try {
    const result = await morningRound(prisma);
    return json(result.failed.length > 0 ? 503 : 200, { day, ...result });
  } catch (error) {
    console.error(`ai agent scan: ${(error as Error).message}`);
    return json(503);
  }
}
