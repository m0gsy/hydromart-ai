import { scanFinance } from '@/lib/agents/finance/scan';
import { machineConfigured, machineReader } from '@/lib/agents/machine';
import { noticeCapsReached } from '@/lib/agents/team';
import { prisma } from '@/lib/db';
import { isSwitchedOff } from '@/lib/llm-guard';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * AI-31: n8n's 06:30 schedule asks the Keuangan agent to scan the closed days, and the registry to
 * notice agents whose cap was reached (own database). The scan reads the money metrics as the AI web's
 * own machine account; n8n hands over no credential. With no machine account configured (staging, a
 * release that has not reached production yet) the scan is skipped: 200, no alarm.
 * Body `{eventId: "ai-finance-scan:<day>", day}`; answers counts and ids only. 503 when the metrics
 * could not be read at all, so the run fails and the alarm rings; flags are never raised twice.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const { eventId, day } = call.body;
  if (typeof day !== 'string' || day !== wibDate(new Date()) || eventId !== `ai-finance-scan:${day}`) return json(400);
  try {
    // An agent that is switched off (its own switch, or `all`) does nothing: no read, no flag, no notice.
    if (await isSwitchedOff(prisma, 'agent:keuangan')) return json(200, { day, skipped: 'stopped' });
    const { reached } = await noticeCapsReached(prisma);
    if (!machineConfigured()) return json(200, { day, capsReached: reached, skipped: 'no-read-identity' });
    const reader = await machineReader();
    if (!reader) return json(503);
    return json(200, { day, capsReached: reached, ...(await scanFinance(prisma, reader)) });
  } catch (error) {
    console.error(`ai finance scan: ${(error as Error).message}`);
    return json(503);
  }
}
