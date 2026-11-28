import type { Prisma, WaCategory, WaSequence } from '@/generated/prisma/client';
import { monthKey } from '../cap';

/**
 * SA-5: the WhatsApp numbers of the weekly Sales report (AI-26): chats started, calon mitra qualified in the chat,
 * automatic templates sent per sequence, STOPs, and the month's spend against the cap. Counts only, no number, no text.
 * Bookings join when SA-6 exists. `undefined` when number 3 did nothing that week, so the report keeps its old shape.
 */
export type WaWeekly = {
  chats: number;
  qualified: number;
  templates: Partial<Record<WaSequence, number>>;
  stops: number;
  /** Only for the entity that owns number 3; the month the week starts in. */
  spend: { category: WaCategory; used: number; cap: number }[];
};

export async function waWeekly(tx: Prisma.TransactionClient, from: Date, to: Date, ownsNumber3: boolean): Promise<WaWeekly | undefined> {
  const range = { gte: from, lt: to };
  const [chats, qualified, sent, stoppers, counters, caps] = await Promise.all([
    tx.waConversation.count({ where: { openedAt: range, salesState: { isNot: null } } }),
    tx.prospect.count({ where: { source: 'WA_NUMBER_3', createdAt: range } }),
    tx.waMessage.groupBy({ by: ['sequence'], where: { direction: 'OUT', kind: 'TEMPLATE', sequence: { not: null }, status: { in: ['SENT', 'DELIVERED', 'READ'] }, createdAt: range }, _count: { _all: true } }),
    tx.waOptout.groupBy({ by: ['phone'], where: { granted: false, recordedAt: range } }),
    ownsNumber3 ? tx.waCostCounter.findMany({ where: { line: 'SALES', monthKey: monthKey(from) } }) : [],
    ownsNumber3 ? tx.waCap.findMany({ where: { line: 'SALES' } }) : [],
  ]);
  const templates: Partial<Record<WaSequence, number>> = {};
  for (const r of sent) if (r.sequence) templates[r.sequence as WaSequence] = r._count._all;
  const spend = caps.map((c) => ({ category: c.category, used: counters.find((x) => x.category === c.category)?.messages ?? 0, cap: c.monthlyMessages }));
  const total = Object.values(templates).reduce((n, v) => n + (v ?? 0), 0);
  if (chats + qualified + total + stoppers.length === 0 && spend.every((s) => s.used === 0)) return undefined;
  return { chats, qualified, templates, stops: stoppers.length, spend };
}
