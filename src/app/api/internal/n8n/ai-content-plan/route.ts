import { keyReady } from '@/lib/agents/registry';
import { planContent } from '@/lib/content/plan';
import { mondayOf } from '@/lib/crm/queries';
import { prisma } from '@/lib/db';
import { leadFormConfig, leadFormEntityId } from '@/lib/leads/config';
import { isSwitchedOff } from '@/lib/llm-guard';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * AI-30: n8n's Monday schedule asks the Konten agent to fill the next two weeks of the content
 * calendar with drafts. Body `{eventId: "ai-content-plan:<Monday>"}`; answers counts. Idempotent: a
 * day that already has an agent draft is left alone. Switched off (its own switch, or `all`) it plans nothing.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const now = new Date();
  const weekStart = mondayOf(wibDate(now));
  if (call.body.eventId !== `ai-content-plan:${weekStart}`) return json(400);
  try {
    if (await isSwitchedOff(prisma, 'agent:konten')) return json(200, { weekStart, skipped: 'stopped' });
    const form = leadFormConfig();
    // Without a key the plan still runs, on templates; the call to action follows the form, the model does not.
    const llm = (await keyReady('konten')) ? { entityId: leadFormEntityId() } : null;
    return json(200, await planContent(prisma, weekStart, { now, formOpen: form !== null, llm }));
  } catch (error) {
    console.error(`ai content plan: ${(error as Error).name}`);
    return json(503);
  }
}
