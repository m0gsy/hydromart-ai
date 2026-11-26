import { prisma } from '@/lib/db';
import { scanFinance } from '@/lib/agents/finance/scan';
import { readerFromToken } from '@/lib/agents/reader';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * AI-31: n8n's 06:30 schedule asks the Keuangan agent to scan the closed days. It reads the money
 * metrics with the hydromart token n8n passes along and writes only flags (ids and figures).
 * Body `{eventId: "ai-finance-scan:<day>", day}`; answers counts. 503 when the metrics could not
 * be read at all, so the run fails and the alarm rings; flags are never raised twice.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const { eventId, day } = call.body;
  if (typeof day !== 'string' || day !== wibDate(new Date()) || eventId !== `ai-finance-scan:${day}`) return json(400);
  try {
    return json(200, { day, ...(await scanFinance(prisma, readerFromToken(call.hydromartToken))) });
  } catch (error) {
    console.error(`ai finance scan: ${(error as Error).message}`);
    return json(503);
  }
}
