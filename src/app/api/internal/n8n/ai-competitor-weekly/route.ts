import { keyReady } from '@/lib/agents/registry';
import { runWeekly } from '@/lib/competitors/summary';
import { mondayOf } from '@/lib/crm/queries';
import { prisma } from '@/lib/db';
import { leadFormConfig } from '@/lib/leads/config';
import { isSwitchedOff } from '@/lib/llm-guard';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * AI-30: n8n's Monday schedule asks the Riset Pasar agent for the week's competitor summary. Body
 * `{eventId: "ai-competitor-weekly:<Monday>"}`; answers counts. Idempotent: one summary per Monday.
 * Switched off (its own switch, or `all`) it does nothing, retention included.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const now = new Date();
  const weekStart = mondayOf(wibDate(now));
  if (call.body.eventId !== `ai-competitor-weekly:${weekStart}`) return json(400);
  try {
    if (await isSwitchedOff(prisma, 'agent:riset-pasar')) return json(200, { weekStart, skipped: 'stopped' });
    const form = leadFormConfig();
    // Without a key (or a legal entity for the answer trail) the summary still runs, on templates.
    const llm = form && (await keyReady('riset-pasar')) ? { entityId: form.legalEntityId } : null;
    return json(200, await runWeekly(prisma, weekStart, { now, llm }));
  } catch (error) {
    console.error(`ai competitor weekly: ${(error as Error).name}`);
    return json(503);
  }
}
