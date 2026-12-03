// The read API's envelope (hydromart-digital contracts/ai-v1/read.openapi.json) and the
// pending-approvals answer (approvals.openapi.json), as far as the pages read them.
export type Period = { unit: string; from: string; to: string };

export type Answer = {
  metricId: string;
  period: Period;
  scope: { depotIds: string[]; legalEntityIds: string[] };
  value: unknown;
  status: 'ok' | 'belum_ada' | 'ditahan';
  unit: string;
  /** UTC, when the answer was read. */
  asOf: string;
  reason?: string;
  label?: string;
  /** Only on the scope answer. */
  depots?: { depotId: string; code: string | null; label: string | null; ownershipType?: string | null; lat?: number | null; lng?: number | null; headName?: string | null }[];
};

/** HD-AK3a: one waiting item (pending-approvals?items=N). `title` is built from structured fields only. */
export type PendingItem = {
  id: string;
  title: string;
  amountRp: number | null;
  requesterRole: string | null;
  createdAt: string;
  depotId: string | null;
  href: string;
};

export type PendingQueue = {
  key: string;
  count: number | null;
  oldestAt: string | null;
  href: string;
  error?: 'unavailable';
  /** Only when asked and readable; absent from a holder that predates HD-AK3a. */
  items?: PendingItem[];
};

export type PendingApprovals = { queues: PendingQueue[] };

function isItem(i: unknown): i is PendingItem {
  const o = i as Record<string, unknown> | null;
  return (
    typeof o === 'object' &&
    o !== null &&
    typeof o.id === 'string' &&
    typeof o.title === 'string' &&
    typeof o.href === 'string' &&
    typeof o.createdAt === 'string' &&
    !Number.isNaN(Date.parse(o.createdAt)) &&
    (o.amountRp === null || Number.isInteger(o.amountRp)) &&
    (o.requesterRole === null || typeof o.requesterRole === 'string') &&
    (o.depotId === null || typeof o.depotId === 'string')
  );
}

export function isPending(body: unknown): body is PendingApprovals {
  const queues = (body as { queues?: unknown } | null)?.queues;
  return (
    Array.isArray(queues) &&
    queues.every(
      (q) =>
        typeof q === 'object' &&
        q !== null &&
        typeof q.key === 'string' &&
        typeof q.href === 'string' &&
        (q.count === null || Number.isInteger(q.count)) &&
        (q.oldestAt === null || (typeof q.oldestAt === 'string' && !Number.isNaN(Date.parse(q.oldestAt)))) &&
        (q.error === undefined || q.error === 'unavailable') &&
        (q.items === undefined || (Array.isArray(q.items) && q.items.every(isItem))),
    )
  );
}
