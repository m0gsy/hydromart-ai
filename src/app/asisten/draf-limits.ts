// AI-19b: the draft limits. Every ATTEMPT is a row (ids, kind, time, outcome code; no text), failed ones too, and the count and the new row
// are one step under a per-person advisory lock, so two requests at once cannot both take the last slot.
import type { PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import { LIMIT_CHAT_SECONDS, LIMIT_PER_PERSON_HOUR } from './draf-rules';

export async function takeSlot(db: PrismaClient, p: { entityId: string; personId: string; conversationId: string; kind: string; now?: number }): Promise<{ attemptId: string } | { limit: 'LIMIT_PERSON' | 'LIMIT_CHAT' }> {
  const now = p.now ?? Date.now();
  return withLegalEntities(db, [p.entityId], async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${p.personId}))`;
    const [byPerson, byChat] = await Promise.all([
      tx.assistAttempt.count({ where: { requestedBy: p.personId, createdAt: { gte: new Date(now - 3_600_000) } } }),
      tx.assistAttempt.count({ where: { conversationId: p.conversationId, createdAt: { gte: new Date(now - LIMIT_CHAT_SECONDS * 1000) } } }),
    ]);
    if (byPerson >= LIMIT_PER_PERSON_HOUR) return { limit: 'LIMIT_PERSON' as const };
    if (byChat >= 1) return { limit: 'LIMIT_CHAT' as const };
    const row = await tx.assistAttempt.create({ data: { legalEntityId: p.entityId, conversationId: p.conversationId, requestedBy: p.personId, kind: p.kind }, select: { id: true } });
    return { attemptId: row.id };
  });
}
