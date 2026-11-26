import { prisma } from '@/lib/db';
import { isSwitchedOff } from '@/lib/llm-guard';
import { proposeWeeklyTargets } from '@/lib/agents/team';
import { mondayOf } from '@/lib/crm/queries';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * AI-29: n8n's Monday schedule asks Kepala Tim to propose each agent's target for the week that
 * begins today (WIB). Body `{eventId: "ai-weekly-targets:<Monday>", weekStart}`; answers a count.
 * Idempotent: a week with proposals is left alone. A person approves each with one click.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const { eventId, weekStart } = call.body;
  if (typeof weekStart !== 'string' || weekStart !== mondayOf(wibDate(new Date())) || eventId !== `ai-weekly-targets:${weekStart}`) return json(400);
  try {
    // Kepala Tim switched off (its own switch, or `all`) proposes nothing.
    if (await isSwitchedOff(prisma, 'agent:kepala-tim')) return json(200, { weekStart, skipped: 'stopped' });
    return json(200, { weekStart, ...(await proposeWeeklyTargets(prisma, weekStart)) });
  } catch (error) {
    console.error(`ai weekly targets: ${(error as Error).name}`);
    return json(503);
  }
}
