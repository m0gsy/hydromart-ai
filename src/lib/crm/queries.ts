// AI-13b: reads for the screens. All of them run through withLegalEntities, so row level
// security decides what is seen; `ids` are the caller's legal entities. `summary` returns counts
// only (no name, no phone), which is all an aggregate-only person may be given.
import type { Prisma, PrismaClient, ProspectSource, ProspectStage, ScoreLabel } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';

import { FORM_QUEUE_ACCOUNT } from '@/lib/leads/queue';

import { toE164 } from './phone';

export type ListFilter = { stage?: ProspectStage; pic?: string; source?: ProspectSource; label?: ScoreLabel; q?: string; /** The shared queue: still NEW, not yet taken (AI-14). */ antrean?: boolean };

/** The calon mitra that nobody has taken yet, whichever door they came in through (form, Lead Ads, number 3). */
export const QUEUE_WHERE: Prisma.ProspectWhereInput = { picAccountId: FORM_QUEUE_ACCOUNT, stage: 'NEW' };

/** The Monday (WIB calendar day) of the week a WIB day falls in. */
export function mondayOf(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

/** A name, city or phone fragment to a where clause. A phone is normalised with toE164 when it is whole. */
export function searchWhere(q: string | undefined): Prisma.ProspectWhereInput | null {
  const text = (q ?? '').trim().slice(0, 80);
  if (!text) return null;
  const or: Prisma.ProspectWhereInput[] = [
    { fullName: { contains: text, mode: 'insensitive' } },
    { city: { contains: text, mode: 'insensitive' } },
  ];
  if (/^[0-9+ .-]{4,}$/.test(text)) {
    const whole = toE164(text);
    if (whole) or.push({ phones: { some: { e164: whole } } });
    else {
      const digits = text.replace(/[^0-9]/g, '').replace(/^(62|0)/, '');
      if (digits.length >= 4) or.push({ phones: { some: { e164: { contains: digits } } } });
    }
  }
  return { OR: or };
}

export function filterWhere(f: ListFilter): Prisma.ProspectWhereInput {
  const and: Prisma.ProspectWhereInput[] = [];
  if (f.stage) and.push({ stage: f.stage });
  if (f.pic) and.push({ picAccountId: f.pic });
  if (f.source) and.push({ source: f.source });
  // The label shown is the manual one when there is one.
  if (f.label) and.push({ OR: [{ scoreLabelOverride: f.label }, { scoreLabelOverride: null, scoreLabel: f.label }] });
  if (f.antrean) and.push(QUEUE_WHERE);
  const search = searchWhere(f.q);
  if (search) and.push(search);
  return and.length ? { AND: and } : {};
}

export const PAGE_SIZE = 50;

/** A page number from a query string: a whole number from 1, else 1. */
export const pageOf = (raw: string | undefined): number => (raw !== undefined && /^[0-9]{1,5}$/.test(raw) && Number(raw) >= 1 ? Number(raw) : 1);

/** One page (PAGE_SIZE) of the filtered list, the page clamped to the last one that exists. */
export async function listProspects(db: PrismaClient, ids: readonly string[], f: ListFilter, page = 1) {
  return withLegalEntities(db, ids, async (tx) => {
    const where = filterWhere(f);
    const total = await tx.prospect.count({ where });
    const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const shown = Math.min(Math.max(1, Math.trunc(page)), pageCount);
    const [rows, stages, pics, queueCount] = await Promise.all([
      tx.prospect.findMany({
        where,
        orderBy: [{ nextFollowUpAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: (shown - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          fullName: true,
          city: true,
          stage: true,
          source: true,
          picAccountId: true,
          scoreValue: true,
          scoreLabel: true,
          scoreLabelOverride: true,
          nextFollowUpAt: true,
          createdAt: true,
          phones: { where: { isPrimary: true }, select: { e164: true }, take: 1 },
          followUps: { where: { doneAt: null }, select: { dueAt: true } },
          handovers: { where: { status: 'ACTIVE' }, select: { handedOn: true }, take: 1 },
          _count: { select: { followUps: true } },
        },
      }),
      tx.prospect.groupBy({ by: ['stage'], _count: { _all: true } }),
      tx.prospect.groupBy({ by: ['picAccountId'], _count: { _all: true } }),
      tx.prospect.count({ where: QUEUE_WHERE }),
    ]);
    return {
      rows,
      queueCount,
      total,
      page: shown,
      pageCount,
      from: total === 0 ? 0 : (shown - 1) * PAGE_SIZE + 1,
      to: (shown - 1) * PAGE_SIZE + rows.length,
      stageCounts: Object.fromEntries(stages.map((s) => [s.stage, s._count._all])) as Partial<Record<ProspectStage, number>>,
      pics: pics.map((p) => p.picAccountId).sort(),
    };
  });
}

export async function getProspect(db: PrismaClient, ids: readonly string[], id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return withLegalEntities(db, ids, (tx) =>
    tx.prospect.findUnique({
      where: { id },
      include: {
        phones: { orderBy: [{ isPrimary: 'desc' }, { e164: 'asc' }] },
        history: { orderBy: { at: 'desc' }, take: 200 },
        handovers: { orderBy: { recordedAt: 'asc' } },
        followUps: { orderBy: { dueAt: 'asc' } },
        notes: { orderBy: { at: 'desc' } },
        checklist: true,
      },
    }),
  );
}

export type Summary = {
  total: number;
  byStage: Partial<Record<ProspectStage, number>>;
  byPic: { pic: string; count: number }[];
  bySource: Partial<Record<ProspectSource, number>>;
  /** Per week (Monday, newest first) and source: new leads, cost, cost per lead (null with no lead or no cost). */
  weeks: { weekStart: string; source: ProspectSource; leads: number; costIdr: number | null; perLeadIdr: number | null }[];
  /** Tahap 4 quality: percent of all calon mitra, 0..100, null with none. */
  quality: { withSource: number | null; withPic: number | null; withFollowUp: number | null; complete: number | null };
};

const WEEKS = 8;
const pct = (part: number, whole: number) => (whole === 0 ? null : Math.round((part / whole) * 100));

/** Counts only: no name and no phone number leaves this function. */
export async function summary(db: PrismaClient, ids: readonly string[], now: Date): Promise<Summary> {
  const thisMonday = mondayOf(wibDate(now));
  const firstWeek = addDays(thisMonday, -7 * (WEEKS - 1));
  // WIB midnight of the first week, as an instant.
  const since = new Date(`${firstWeek}T00:00:00+07:00`);
  return withLegalEntities(db, ids, async (tx) => {
    const open = { stage: { notIn: ['WON', 'LOST', 'ONBOARDING'] as ProspectStage[] } };
    const [total, stages, pics, sources, recent, costs, withSource, openCount, withFollowUp, complete] = await Promise.all([
      tx.prospect.count(),
      tx.prospect.groupBy({ by: ['stage'], _count: { _all: true } }),
      tx.prospect.groupBy({ by: ['picAccountId'], _count: { _all: true } }),
      tx.prospect.groupBy({ by: ['source'], _count: { _all: true } }),
      tx.prospect.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true, source: true }, take: 20_000 }),
      tx.leadSourceCost.findMany({ where: { weekStart: { gte: firstWeek } } }),
      tx.prospect.count({ where: { source: { not: 'OTHER' } } }),
      tx.prospect.count({ where: open }),
      tx.prospect.count({ where: { ...open, nextFollowUpAt: { not: null } } }),
      tx.prospect.count({
        where: {
          province: { not: null },
          occupation: { not: null },
          packageInterest: { not: null },
          capitalRange: { not: 'UNKNOWN' },
          locationOwnership: { not: 'UNKNOWN' },
          startPlan: { not: 'UNDECIDED' },
        },
      }),
    ]);
    const leads = new Map<string, number>();
    for (const r of recent) {
      const key = `${mondayOf(wibDate(r.createdAt))}|${r.source}`;
      leads.set(key, (leads.get(key) ?? 0) + 1);
    }
    const cost = new Map<string, number>();
    for (const c of costs) cost.set(`${c.weekStart}|${c.source}`, (cost.get(`${c.weekStart}|${c.source}`) ?? 0) + c.amountIdr);
    const weeks = [...new Set([...leads.keys(), ...cost.keys()])]
      .map((key) => {
        const [weekStart, source] = key.split('|') as [string, ProspectSource];
        const n = leads.get(key) ?? 0;
        const costIdr = cost.get(key) ?? null;
        return { weekStart, source, leads: n, costIdr, perLeadIdr: costIdr !== null && n > 0 ? Math.round(costIdr / n) : null };
      })
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || a.source.localeCompare(b.source));
    return {
      total,
      byStage: Object.fromEntries(stages.map((s) => [s.stage, s._count._all])),
      byPic: pics.map((p) => ({ pic: p.picAccountId, count: p._count._all })).sort((a, b) => b.count - a.count),
      bySource: Object.fromEntries(sources.map((s) => [s.source, s._count._all])),
      weeks,
      quality: {
        // "Has a source" means one that says where it came from: OTHER does not count.
        withSource: pct(withSource, total),
        // Counted from the PIC groups, not assumed.
        // The form queue is not a person in charge (AI-14).
        withPic: pct(pics.filter((g) => g.picAccountId !== FORM_QUEUE_ACCOUNT).reduce((n, g) => n + g._count._all, 0), total),
        // A follow-up is asked of calon mitra still open.
        withFollowUp: pct(withFollowUp, openCount),
        complete: pct(complete, total),
      },
    };
  });
}
