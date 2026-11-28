import type { PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { workingMinutesBetween } from '@/lib/leads/sla';
import type { WaConfigResult } from './config';
import { currentSuffix } from './handoff';

/**
 * AI-11: how long a chat has waited for CS. Working time like the lead SLA (Monday to Saturday, 08:00 to
 * 17:00 WIB): a chat handed over outside it starts counting at the next opening. REMIND (to the people who
 * answer) at 15 working minutes and ESCALATE (to the managers) at 60, each marked once per chat in
 * wa_sla_marks together with its `ai.cs_overdue` event, in one transaction. The `/cs` chips use the same numbers.
 * ponytail: a chat CS holds but never answered (WITH_CS) is not chased; add a third level when CS asks for it.
 */
export const CS_REMIND_MINUTES = 15;
export const CS_ESCALATE_MINUTES = 60;
/** At most this many waiting chats are looked at per call, oldest first. */
const BATCH = 500;

export type CsSweep = { reminded: number; escalated: number };

export async function sweepCs(db: PrismaClient, cfg: WaConfigResult, now: Date): Promise<CsSweep> {
  const out: CsSweep = { reminded: 0, escalated: 0 };
  if (!cfg.ready) return out;
  await withLegalEntities(db, [cfg.legalEntityId], async (tx) => {
    const waiting = await tx.waConversation.findMany({
      where: { state: 'WAITING_CS', handoffAt: { not: null, lte: now } },
      select: { id: true, handoffAt: true, slaMarks: { select: { level: true } } },
      orderBy: { handoffAt: 'asc' },
      take: BATCH,
    });
    for (const chat of waiting) {
      const waited = workingMinutesBetween(chat.handoffAt as Date, now);
      const marked = new Set(chat.slaMarks.map((m) => m.level));
      for (const [level, limit] of [['REMIND', CS_REMIND_MINUTES], ['ESCALATE', CS_ESCALATE_MINUTES]] as const) {
        if (waited < limit || marked.has(level)) continue;
        const { count } = await tx.waSlaMark.createMany({ data: [{ conversationId: chat.id, legalEntityId: cfg.legalEntityId, level }], skipDuplicates: true });
        if (count === 0) continue;
        await tx.hdEvent.createMany({
          data: [
            {
              eventId: `ai-cs-overdue:${chat.id}:${level}${await currentSuffix(tx, chat.id)}`,
              event: 'ai.cs_overdue',
              deliveryId: crypto.randomUUID(),
              occurredAt: now,
              data: { conversationId: chat.id, legalEntityId: cfg.legalEntityId, level },
              state: 'PENDING',
            },
          ],
          skipDuplicates: true,
        });
        if (level === 'REMIND') out.reminded += 1;
        else out.escalated += 1;
      }
    }
  });
  return out;
}
