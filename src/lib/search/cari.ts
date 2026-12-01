// AK-4e: the pure and database parts of /cari. The query holds names and phone numbers, so nothing in here (or in
// the page) ever logs it or puts it in an error message.
import type { PrismaClient, ProspectStage } from '@/generated/prisma/client';
import { searchWhere } from '@/lib/crm/queries';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import type { Answer } from '@/lib/read/types';

export const MIN = 2;
export const MAX = 80;
export const SHOWN = 10;

/** The query, trimmed; null when it is shorter than 2 or longer than 80 characters. */
export function cleanQuery(raw: string | string[] | undefined): string | null {
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '';
  return q.length >= MIN && q.length <= MAX ? q : null;
}

const has = (text: string | null | undefined, q: string) => (text ?? '').toLowerCase().includes(q.toLowerCase());

export type Found<T> = { rows: T[]; more: number };
const cut = <T,>(all: T[]): Found<T> => ({ rows: all.slice(0, SHOWN), more: Math.max(0, all.length - SHOWN) });

/** The depots of the reader's own scope whose code or label contains `q`. */
export function searchDepots(depots: NonNullable<Answer['depots']>, q: string): Found<{ id: string; code: string | null; label: string | null }> {
  return cut(depots.filter((d) => has(d.code, q) || has(d.label, q)).map((d) => ({ id: d.depotId, code: d.code, label: d.label })));
}

export async function searchAgents(db: PrismaClient, q: string): Promise<Found<{ id: string; name: string; description: string }>> {
  const where = { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { description: { contains: q, mode: 'insensitive' as const } }] };
  const [rows, total] = await Promise.all([
    db.agent.findMany({ where, orderBy: { sortOrder: 'asc' }, take: SHOWN, select: { id: true, name: true, description: true } }),
    db.agent.count({ where }),
  ]);
  return { rows, more: Math.max(0, total - rows.length) };
}

/** Calon mitra through row level security: the same match as the board's search (name, city, last digits of a phone). */
export async function searchProspects(db: PrismaClient, entityIds: readonly string[], q: string, full: boolean) {
  const where = searchWhere(q) ?? {};
  return withLegalEntities(db, entityIds, async (tx) => {
    const total = await tx.prospect.count({ where });
    if (!full) return { total, rows: [] as { id: string; fullName: string; city: string; stage: ProspectStage; phone: string | null }[], more: 0 };
    const rows = await tx.prospect.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: SHOWN,
      select: { id: true, fullName: true, city: true, stage: true, phones: { where: { isPrimary: true }, select: { e164: true }, take: 1 } },
    });
    return { total, rows: rows.map((r) => ({ id: r.id, fullName: r.fullName, city: r.city, stage: r.stage, phone: r.phones[0]?.e164 ?? null })), more: Math.max(0, total - rows.length) };
  });
}
