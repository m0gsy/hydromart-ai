// AI-29: a notice to the people who answer for an agent. The AI web holds no hydromart credential,
// so it writes an ordinary `hd_events` row (like a "Minta akses") and the forwarder hands it to the
// n8n workflow ai-agent-notice, which asks hydromart-digital to notify. Ids and a kind only.
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@/generated/prisma/client';

export const AGENT_NOTICE_EVENT = 'ai.agent_notice';
export const NOTICE_KINDS = ['FLAG', 'CAP_REACHED', 'STOPPED', 'STOPPED_ALL', 'CONTENT_READY', 'AD_READY'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

const KEY = /^[A-Za-z0-9:._-]{1,80}$/;

/**
 * Queues one notice. `key` makes it once: the same key again is not queued twice (a scan that
 * runs twice in a day, a cap reached once in a month). Without a key every call is new.
 */
export async function queueAgentNotice(
  db: Pick<PrismaClient, 'hdEvent'>,
  n: { kind: NoticeKind; agentId: string; agentName: string; bossRole?: string; key?: string },
  now: Date = new Date(),
): Promise<boolean> {
  const key = n.key ?? randomUUID();
  if (!KEY.test(key)) throw new Error(`not a notice key: ${JSON.stringify(key)}`);
  const { count } = await db.hdEvent.createMany({
    data: [
      {
        eventId: `ai-agent-notice:${key}`,
        event: AGENT_NOTICE_EVENT,
        deliveryId: randomUUID(),
        occurredAt: now,
        data: { agentId: n.agentId, agentName: n.agentName, kind: n.kind, ...(n.bossRole ? { bossRole: n.bossRole } : {}) },
        state: 'PENDING',
      },
    ],
    skipDuplicates: true,
  });
  return count === 1;
}
