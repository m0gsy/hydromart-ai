import { writeWeekly } from '@/lib/ads/agent';
import { adsOn } from '@/lib/ads/rules';
import { keyReady } from '@/lib/agents/registry';
import { mondayOf } from '@/lib/crm/queries';
import { prisma } from '@/lib/db';
import { leadFormEntityId } from '@/lib/leads/config';
import { isSwitchedOff } from '@/lib/llm-guard';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * n8n's Monday schedule asks the Iklan agent to write this week's ad variants and to submit the ones that pass the checks.
 * Body `{eventId: "ai-ads-weekly:<Monday>"}`; answers counts. Idempotent: once per campaign and week. It writes nothing while
 * the ads feature is off or the agent is switched off (its own switch, or `all`). It never approves or publishes.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const now = new Date();
  const weekStart = mondayOf(wibDate(now));
  if (call.body.eventId !== `ai-ads-weekly:${weekStart}`) return json(400);
  if (!adsOn()) return json(200, { weekStart, skipped: 'off' });
  try {
    if (await isSwitchedOff(prisma, 'agent:iklan')) return json(200, { weekStart, skipped: 'stopped' });
    const llm = (await keyReady('iklan')) ? { entityId: leadFormEntityId() } : null;
    return json(200, await writeWeekly(prisma, weekStart, { now, stopped: false, llm }));
  } catch (error) {
    console.error(`ai ads weekly: ${(error as Error).name}`);
    return json(503);
  }
}
