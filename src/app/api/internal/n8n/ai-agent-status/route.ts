import { snapshotDay } from '@/lib/agents/angka';
import { writeDailyStatus } from '@/lib/agents/status-daily';
import { prisma } from '@/lib/db';
import { json, readN8nCall } from '@/lib/n8n-route';

export const dynamic = 'force-dynamic';

/**
 * AI-AK9a: n8n's 00.05 WIB schedule asks for the status snapshot of the day that just ended (yesterday, WIB), the one behind
 * "Kemarin 8 dari 11". Body `{eventId: "ai-agent-status:<day>", day}`; answers a count. Idempotent: a day that has its rows is
 * left as it is (the first write wins). The tables are the team's, network-wide: no legal entity is involved.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const { eventId, day } = call.body;
  if (typeof day !== 'string' || day !== snapshotDay(new Date()) || eventId !== `ai-agent-status:${day}`) return json(400);
  try {
    return json(200, await writeDailyStatus(prisma, day));
  } catch (error) {
    console.error(`ai agent status: ${(error as Error).name}`);
    return json(503);
  }
}
