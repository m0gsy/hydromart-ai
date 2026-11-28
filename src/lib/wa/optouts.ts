import type { Purpose } from './keywords';

export type LedgerRow = { seq: number; purpose: Purpose; granted: boolean };

/** The newest row per purpose wins; a purpose with no row was never asked. */
export function newestByPurpose(rows: readonly LedgerRow[]): Partial<Record<Purpose, boolean>> {
  const newest: Partial<Record<Purpose, LedgerRow>> = {};
  for (const row of rows) {
    const seen = newest[row.purpose];
    if (!seen || row.seq > seen.seq) newest[row.purpose] = row;
  }
  return { UTILITY: newest.UTILITY?.granted, MARKETING: newest.MARKETING?.granted };
}

/**
 * HD's `seq` is a bigserial, not commit-ordered: a lower seq can commit after a higher one was
 * already read. So every pull starts this many values behind the cursor and relies on the item
 * id to skip what it has seen.
 */
export const PULL_OVERLAP = 1000;
export const pullAfter = (cursor: number): number => Math.max(0, cursor - PULL_OVERLAP);

export type PullItem = { id: string; seq: number; phone: string; purpose: Purpose; granted: boolean; source: string; recordedAt: string };

/**
 * One pulled page: the items to write (not yet seen by id, not our own rows echoed back, once
 * each) and where the cursor moves (never backwards, past every seq seen, ignored items too).
 */
export function mergePull(items: readonly PullItem[], seenIds: ReadonlySet<string>, cursor: number): { fresh: PullItem[]; cursor: number } {
  const taken = new Set(seenIds);
  const fresh: PullItem[] = [];
  let next = cursor;
  for (const item of items) {
    next = Math.max(next, item.seq);
    if (item.source === 'AIWEB' || taken.has(item.id)) continue;
    taken.add(item.id);
    fresh.push(item);
  }
  return { fresh, cursor: next };
}

/** A peer list read within `maxAgeSeconds` is fresh; never read is not. */
export const peerFresh = (lastOkAt: Date | null, now: Date, maxAgeSeconds: number): boolean =>
  lastOkAt !== null && now.getTime() - lastOkAt.getTime() <= maxAgeSeconds * 1000;

/**
 * Why a template to this phone must not leave, or null. A revoke of any purpose, here or pulled
 * from HD, blocks it; a stale or unread peer list blocks it too (fail closed). Free text inside
 * the window is not subject to this: the customer just wrote to us.
 */
export function templateRefusal(input: {
  newest: Partial<Record<Purpose, boolean>>;
  lastOkAt: Date | null;
  now: Date;
  maxAgeSeconds: number;
}): 'STOPPED' | 'PEER_STOP_UNKNOWN' | null {
  if (input.newest.UTILITY === false || input.newest.MARKETING === false) return 'STOPPED';
  return peerFresh(input.lastOkAt, input.now, input.maxAgeSeconds) ? null : 'PEER_STOP_UNKNOWN';
}
