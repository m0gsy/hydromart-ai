import type { Prisma } from '@/generated/prisma/client';

/**
 * AI-11: the event a hand-over to CS records in hd_events, in the same transaction as the state change, so
 * a crash can never leave a WAITING_CS chat nobody was told about. n8n's `hd-ai-cs-handoff` passes it on to
 * hydromart-digital's ai-cs-notice, which takes this very eventId. Ids only: no number, no text, no name.
 * A chat reopened after it was closed is handed over again, and its eventId then ends in `:<n>`.
 */
const handoffs = (tx: Prisma.TransactionClient, conversationId: string) =>
  tx.hdEvent.count({ where: { event: 'ai.cs_handoff', eventId: { startsWith: `ai-cs:${conversationId}` } } });

/** `:<n>` for the n-th repeat of a hand-over (the first has none). */
export const repeatSuffix = (n: number): string => (n > 0 ? `:${n}` : '');

export async function raiseHandoff(tx: Prisma.TransactionClient, conversationId: string, legalEntityId: string, now: Date): Promise<void> {
  const n = await handoffs(tx, conversationId);
  await tx.hdEvent.createMany({
    data: [
      {
        eventId: `ai-cs:${conversationId}${repeatSuffix(n)}`,
        event: 'ai.cs_handoff',
        deliveryId: crypto.randomUUID(),
        occurredAt: now,
        data: { conversationId, legalEntityId },
        state: 'PENDING',
      },
    ],
    skipDuplicates: true,
  });
}

/** The suffix of the hand-over a chat is in now (the overdue events of that hand-over carry it too). */
export async function currentSuffix(tx: Prisma.TransactionClient, conversationId: string): Promise<string> {
  return repeatSuffix(Math.max((await handoffs(tx, conversationId)) - 1, 0));
}
