// AI-AK6b: the HYDROMART items that wait for a decision (pending-approvals?items=N), as rows for Ringkasan, the depot
// page and the Inbox. HYDROMART decides: the only action is a link that opens the item there (owner decision 2).
import { dayMonth, rupiah, waktuPendek, wibClock, wibDate } from '@/lib/read/format';
import type { PendingItem, PendingQueue } from '@/lib/read/types';

const ROLES: Record<string, string> = {
  KURIR: 'Kurir',
  KEPALA_DEPOT: 'Kepala depot',
  KASIR: 'Kasir',
  FINANCE: 'Finance',
  PURCHASING: 'Purchasing',
  MARKETING: 'Pemasaran',
  HEAD_OFFICE: 'HQ Operasional',
  FRANCHISE_OWNER: 'Pemilik waralaba',
};

/** "Kepala depot" for KEPALA_DEPOT; an unknown key is made readable, never shown raw. */
export function roleLabel(key: string): string {
  if (ROLES[key]) return ROLES[key] as string;
  const words = key.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type HdItem = PendingItem & { queue: string };

/**
 * The items of every queue that sent them, and the queues that waited without sending any (a holder that predates
 * HD-AK3a, or a queue that holds more than it listed): those stay a queue row, as before.
 */
export function hdItemsOf(queues: readonly PendingQueue[]): { items: HdItem[]; bare: { queue: PendingQueue; rest: number }[] } {
  const items: HdItem[] = [];
  const bare: { queue: PendingQueue; rest: number }[] = [];
  for (const q of queues) {
    if (q.error || q.count === null || q.count <= 0) continue;
    const listed = q.items ?? [];
    for (const i of listed) items.push({ ...i, queue: q.key });
    if (q.count > listed.length) bare.push({ queue: q, rest: q.count - listed.length });
  }
  return { items, bare };
}

/** "17 Nov 16.40": the item's own time, without the zone. */
export const itemTime = (iso: string): string => `${dayMonth(wibDate(Date.parse(iso)))} ${wibClock(Date.parse(iso)).replace(' WIB', '')}`;

/** What stands under an item's title: the amount, who raised it and when. */
export function itemBody(i: Pick<PendingItem, 'amountRp' | 'requesterRole' | 'createdAt'>): { amount: string | null; meta: string } {
  return {
    amount: i.amountRp === null ? null : `Biaya ${rupiah(i.amountRp)}.`,
    meta: `Diajukan ${i.requesterRole ? `${roleLabel(i.requesterRole)}, ` : ''}${waktuPendek(Date.parse(i.createdAt))}`,
  };
}
