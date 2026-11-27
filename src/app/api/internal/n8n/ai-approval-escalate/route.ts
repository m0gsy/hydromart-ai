import { escalateOverdue } from '@/lib/approvals/inbox';
import { prisma } from '@/lib/db';
import { json, readN8nCall } from '@/lib/n8n-route';

export const dynamic = 'force-dynamic';

/**
 * AI-12b: n8n's call every 30 minutes. Marks each overdue approval (playbook, weekly target, finance flag) as
 * escalated to its next approver, once. Body `{eventId: "ai-approval-escalate:<WIB day>T<hour>"}`;
 * answers a count. Idempotent: an item already marked is left alone.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  if (typeof call.body.eventId !== 'string' || !/^ai-approval-escalate:\d{4}-\d{2}-\d{2}T\d{2}$/.test(call.body.eventId)) return json(400);
  try {
    return json(200, await escalateOverdue(prisma, new Date()));
  } catch (error) {
    console.error(`ai approval escalate: ${(error as Error).name}`);
    return json(503);
  }
}
