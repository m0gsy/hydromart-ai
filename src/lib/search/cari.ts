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

/** At most SHOWN rows; `more` says there was at least one beyond them (never a count: nothing here is counted unbounded). */
export type Found<T> = { rows: T[]; more: boolean };
const cut = <T,>(read: T[]): Found<T> => ({ rows: read.slice(0, SHOWN), more: read.length > SHOWN });

/** The depots of the reader's own scope whose code or label contains `q`. */
export function searchDepots(depots: NonNullable<Answer['depots']>, q: string): Found<{ id: string; code: string | null; label: string | null }> {
  return cut(depots.filter((d) => has(d.code, q) || has(d.label, q)).slice(0, SHOWN + 1).map((d) => ({ id: d.depotId, code: d.code, label: d.label })));
}

export async function searchAgents(db: PrismaClient, q: string): Promise<Found<{ id: string; name: string; description: string }>> {
  const where = { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { description: { contains: q, mode: 'insensitive' as const } }] };
  return cut(await db.agent.findMany({ where, orderBy: { sortOrder: 'asc' }, take: SHOWN + 1, select: { id: true, name: true, description: true } }));
}

/** Calon mitra for a FULL-access reader only (names, city, last phone digits), through row level security. Aggregate readers get no search at all, as on /calon-mitra. */
export async function searchProspects(db: PrismaClient, entityIds: readonly string[], q: string) {
  const where = searchWhere(q) ?? {};
  return withLegalEntities(db, entityIds, async (tx) => {
    const rows = await tx.prospect.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: SHOWN + 1,
      select: { id: true, fullName: true, city: true, stage: true, phones: { where: { isPrimary: true }, select: { e164: true }, take: 1 } },
    });
    return cut(rows.map((r): { id: string; fullName: string; city: string; stage: ProspectStage; phone: string | null } => ({ id: r.id, fullName: r.fullName, city: r.city, stage: r.stage, phone: r.phones[0]?.e164 ?? null })));
  });
}
