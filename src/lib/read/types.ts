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

export type PendingQueue = {
  key: string;
  count: number | null;
  oldestAt: string | null;
  href: string;
  error?: 'unavailable';
};

export type PendingApprovals = { queues: PendingQueue[] };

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
        (q.error === undefined || q.error === 'unavailable'),
    )
  );
}
