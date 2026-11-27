import { prisma } from '@/lib/db';
import { sweepLeads } from '@/lib/leads/sla';
import { json, readN8nCall } from '@/lib/n8n-route';

export const dynamic = 'force-dynamic';

/**
 * AI-14: n8n's call every 30 minutes. Marks each public-form lead that waited past 2 and 4 working
 * hours (once per level) and raises any lead event a crash left out. Body
 * `{eventId: "ai-lead-sla:<WIB day>T<hour>:<00|30>"}`, only shape-checked: the work is idempotent
 * (primary keys on the marks and on the events), so a repeated call adds nothing. Answers counts.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  if (typeof call.body.eventId !== 'string' || !/^ai-lead-sla:\d{4}-\d{2}-\d{2}T\d{2}:(00|30)$/.test(call.body.eventId)) return json(400);
  try {
    return json(200, await sweepLeads(prisma, new Date()));
  } catch (error) {
    console.error(`ai lead sla: ${(error as Error).name}`);
    return json(503);
  }
}
