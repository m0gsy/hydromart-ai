// On its own, away from llm-guard.ts: src/lib/leads and src/lib/crm may import nothing of the model layer (isolation.test.ts).
import type { PrismaClient } from '@/generated/prisma/client';

/**
 * Whether an agent that calls no model (WhatsApp answers, leads, bookings) was stopped by its own switch. The scope `all` is
 * about model calls and does not stop it. Unreadable switches throw: the job is tried again, nothing is guessed.
 */
export const isAgentStopped = async (db: Pick<PrismaClient, 'killSwitch'>, agentId: string): Promise<boolean> =>
  (await db.killSwitch.count({ where: { scope: `agent:${agentId}`, engaged: true } })) > 0;
