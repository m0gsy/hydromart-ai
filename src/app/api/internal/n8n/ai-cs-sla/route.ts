import { prisma } from '@/lib/db';
import { json, readN8nCall } from '@/lib/n8n-route';
import { waConfig } from '@/lib/wa/config';
import { sweepCs } from '@/lib/wa/sla';

export const dynamic = 'force-dynamic';

/**
 * AI-11: n8n's call every 10 minutes. Marks each chat that waited for CS past 15 and 60 working minutes (once
 * per level) and records its `ai.cs_overdue` event. Body `{eventId: "ai-cs-sla:<WIB day>T<hh>:<m0>"}`, only
 * shape-checked: the work is idempotent (primary keys on the marks and the events). Behind the shared n8n token
 * like every internal route; while WA2_ENABLED is blank or the key set is incomplete it reads nothing and
 * answers 200 `{}`: a schedule that failed every 10 minutes until the owner switches number 2 on would only
 * raise the failure alarm for nothing (a deliberate deviation from "404 while off", which holds for every public path).
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  if (typeof call.body.eventId !== 'string' || !/^ai-cs-sla:\d{4}-\d{2}-\d{2}T\d{2}:[0-5]0$/.test(call.body.eventId)) return json(400);
  const cfg = waConfig();
  if (!cfg.ready) return json(200, {});
  try {
    return json(200, await sweepCs(prisma, cfg, new Date()));
  } catch (error) {
    console.error(`ai cs sla: ${(error as Error).name}`);
    return json(503);
  }
}
