// AI-AK6b: HYDROMART's waiting items as the decision rows of Ringkasan and the depot page. One item = one row with its
// title, amount, who asked and when, and ONE button that opens it in HYDROMART. A queue that sent no items stays a row of its own.
import type { DataStatus } from '@/components/data-state';
import { count, dayMonth, wibDate } from '@/lib/read/format';
import type { View } from '@/lib/read/status';
import type { PendingApprovals } from '@/lib/read/types';
import { hdItemsOf, itemBody } from '@/lib/ringkasan/hd-items';
import type { HdDecision } from '@/lib/ringkasan/model';

import { QUEUES, webLink } from '../screens';
import type { DecisionRow } from './views';

const SOURCE = 'Sumber: Aplikasi Ops HYDROMART';

export type HdRead = { hd: HdDecision[]; notes: string[]; states: DataStatus[] };

/** The decisions HYDROMART holds for this person, in the order of the queues; a queue that cannot be read is a note, not a gap. */
export function hdDecisions(pending: View<PendingApprovals>, webOrigin: string): HdRead {
  const out: HdRead = { hd: [], notes: [], states: [] };
  // Denied, held or down: that state is shown (with "Minta akses" where it applies), not only a line of text.
  if (!pending.data) {
    out.states.push(pending.status);
    return out;
  }
  for (const q of pending.data.queues) if (q.error || q.count === null) out.notes.push(`Antrean ${QUEUES[q.key] ?? q.key} belum bisa dibaca`);
  const { items, bare } = hdItemsOf(pending.data.queues);
  for (const i of items) {
    const href = webLink(webOrigin, i.href);
    if (href) out.hd.push({ kind: 'hd', key: `${i.queue}:${i.id}`, count: 1, oldestAt: Date.parse(i.createdAt), href, item: i });
  }
  for (const { queue, rest } of bare) {
    const href = webLink(webOrigin, queue.href);
    if (href) out.hd.push({ kind: 'hd', key: queue.key, count: rest, oldestAt: queue.oldestAt ? Date.parse(queue.oldestAt) : null, href });
  }
  return out;
}

export function hdRow(d: HdDecision, data: string): DecisionRow {
  if (d.item) {
    const { amount, meta } = itemBody(d.item);
    return { key: d.key, title: d.item.title, body: amount ?? undefined, meta: `${meta}. ${SOURCE}, data per ${data}.`, action: { label: 'Setujui di HYDROMART', href: d.href } };
  }
  return {
    key: d.key,
    title: `${count(d.count, 'permintaan')} ${QUEUES[d.key] ?? d.key}`,
    body: d.oldestAt ? `Yang paling lama diajukan ${dayMonth(wibDate(d.oldestAt))}.` : undefined,
    meta: `${SOURCE} · data per ${data}`,
    action: { label: 'Setujui di HYDROMART', href: d.href },
  };
}
