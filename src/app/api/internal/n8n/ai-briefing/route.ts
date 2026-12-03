import { composeAndStore } from '@/lib/agents/briefing';
import { prisma } from '@/lib/db';
import { isSwitchedOff } from '@/lib/llm-guard';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * AI-AK9b: n8n's 06.30 WIB call. The Kepala Tim does its own work first (a cap back after a month, a cap or a playbook proposal for
 * the inbox), then composes the morning briefing and stores it for today: the same composition the page made on every open before.
 * Body `{eventId: "ai-briefing:<WIB day>", day}`, the day must be today. Idempotent: a second call composes again and replaces the
 * stored body (what "Muat ulang" on a stale briefing does), and proposals already open are not made twice. Answers counts only.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const { eventId, day } = call.body;
  const now = new Date();
  if (typeof day !== 'string' || day !== wibDate(now) || eventId !== `ai-briefing:${day}`) return json(400);
  try {
    // A stopped Kepala Tim proposes nothing and writes no work log (a manager's "Muat ulang" still composes, through the page).
    if (await isSwitchedOff(prisma, 'agent:kepala-tim')) return json(200, { day, skipped: 'stopped' });
    return json(200, await composeAndStore(prisma, now));
  } catch (error) {
    console.error(`ai briefing: ${(error as Error).name}`);
    return json(503);
  }
}
