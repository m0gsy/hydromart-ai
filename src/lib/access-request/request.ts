import type { PrismaClient } from '@/generated/prisma/client';
import type { Target } from './target';

/**
 * AI-7d: records a "Minta akses" and raises its event, in one transaction. The event is the
 * ordinary `hd_events` row the forwarder (src/lib/events/forward.ts) hands to n8n, so a request
 * can never exist without its event, nor an event without its request. It carries ids only:
 * the reason a person typed stays in `access_requests` and goes nowhere else.
 */
export const ACCESS_EVENT = 'ai.access_requested';
export const MAX_REASON = 300;
const PER_HOUR = 3;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Outcome = { status: 'sent'; eventId: string } | { status: 'again' } | { status: 'limit' } | { status: 'refused' };

/** Text as a person typed it, for storing: control characters out, trimmed; null when nothing is left. */
export function cleanReason(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw
    .replace(/\p{Cf}+/gu, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/[^\P{Cc}\n]/gu, '')
    .trim();
  return text ? Array.from(text).slice(0, MAX_REASON).join('') : null;
}

/**
 * `again`: the same person asked for the same thing in the last 24 hours. `limit`: three requests
 * in the last hour already. `refused`: the signed-in account is not a hydromart-digital account id.
 * One person's requests are counted under a lock, so two taps cannot both pass the limit.
 */
export async function recordAccessRequest(
  db: Pick<PrismaClient, '$transaction'>,
  who: { sub: string; role: string },
  target: Target,
  reason: string | null,
  now: Date = new Date(),
): Promise<Outcome> {
  if (!UUID.test(who.sub)) return { status: 'refused' };
  const requesterId = who.sub.toLowerCase();
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`access-request:${requesterId}`}, 0))`;
    const same = await tx.accessRequest.count({
      where: {
        requesterId,
        createdAt: { gt: new Date(now.getTime() - DAY_MS) },
        dataGroup: target.group,
        legalEntityIds: { equals: target.legalEntityIds },
      },
    });
    if (same > 0) return { status: 'again' } as const;
    const lastHour = await tx.accessRequest.count({
      where: { requesterId, createdAt: { gt: new Date(now.getTime() - HOUR_MS) } },
    });
    if (lastHour >= PER_HOUR) return { status: 'limit' } as const;

    const id = crypto.randomUUID();
    const eventId = `ai-access-request:${id}`;
    await tx.accessRequest.create({
      data: {
        id,
        requesterId,
        requesterRole: who.role.slice(0, 100),
        dataGroup: target.group,
        legalEntityIds: target.legalEntityIds,
        reason,
        createdAt: now,
        eventId,
      },
    });
    await tx.hdEvent.create({
      data: {
        eventId,
        event: ACCESS_EVENT,
        deliveryId: id,
        occurredAt: now,
        // ids only; the same shape contract.ts reads
        data: {
          requesterAccountId: requesterId,
          ...(target.group ? { group: target.group } : { legalEntityIds: target.legalEntityIds }),
        },
        state: 'PENDING',
      },
    });
    return { status: 'sent', eventId } as const;
  });
}
