// AI-26: the numbers of the weekly Sales report, per legal entity, for the week that just ended
// (Monday to Sunday, WIB). Counts only: no name, no phone number, nothing from a calon mitra's
// free text. Reuses summary() (stage, PIC, cost per lead, quality) and adds what only a week has:
// stage moves, follow-ups, labels. A read that fails throws, so a report is never "0 calon mitra".
import type { PrismaClient, ProspectSource, ProspectStage, ScoreLabel } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';

import { FORM_QUEUE_ACCOUNT } from '@/lib/leads/queue';
import { waWeekly, type WaWeekly } from '@/lib/wa/sales/report';

import { mondayOf, summary, type Summary } from './queries';

export type WeeklyNumbers = {
  weekStart: string;
  weekEnd: string;
  newLeads: number;
  newBySource: Partial<Record<ProspectSource, number>>;
  /** Moves into a stage during the week (history rows, so a move back and forth counts twice). */
  moves: { consultation: number; presentation: number; won: number; lost: number };
  /** The pipeline when the report was made. */
  open: Partial<Record<ProspectStage, number>>;
  followUps: { overdue: number; openWithout: number };
  /** Label shown (the manual one first) of the calon mitra still open. */
  labels: Partial<Record<ScoreLabel, number>>;
  /** As /calon-mitra/ringkasan shows them: every PIC with the calon mitra in charge, account ids only. */
  byPic: { pic: string; count: number }[];
  /** Null: no cost entered for the week (never 0). */
  cost: { totalIdr: number | null; perLeadIdr: number | null };
  /** The four weeks ending with this one, oldest first. */
  trend: { weekStart: string; leads: number; costIdr: number | null }[];
  quality: Summary['quality'];
  /** SA-5: number 3's counts; absent when it did nothing that week (and for every report made before it existed). */
  wa?: WaWeekly;
};

/** The Monday just ended, as seen from `now`: the only week a run may be made for. */
export const lastWeekStart = (now: Date): string => addDays(mondayOf(wibDate(now)), -7);

const CLOSED: ProspectStage[] = ['WON', 'LOST', 'ONBOARDING'];

/** The legal entities that have calon mitra (the owner-run registry, read through one function). */
export async function reportEntities(db: PrismaClient): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`SELECT crm_report_entities()::text AS id`;
  return rows.map((r) => r.id);
}

const sum = (xs: (number | null)[]): number | null => (xs.every((x) => x === null) ? null : xs.reduce<number>((n, x) => n + (x ?? 0), 0));

export async function weeklyNumbers(db: PrismaClient, legalEntityId: string, weekStart: string, now: Date): Promise<WeeklyNumbers> {
  const s = await summary(db, [legalEntityId], now);
  const from = new Date(`${weekStart}T00:00:00+07:00`);
  const to = new Date(`${addDays(weekStart, 7)}T00:00:00+07:00`);
  const stages: ProspectStage[] = ['CONSULTATION', 'PRESENTATION', 'WON', 'LOST'];
  const extra = await withLegalEntities(db, [legalEntityId], async (tx) => {
    const open = { stage: { notIn: CLOSED } };
    const [moved, overdue, without, labelRows, wa] = await Promise.all([
      tx.prospectHistory.groupBy({ by: ['toValue'], where: { kind: 'STAGE', at: { gte: from, lt: to }, toValue: { in: stages } }, _count: { _all: true } }),
      tx.prospectFollowUp.count({ where: { doneAt: null, dueAt: { lt: now }, prospect: open } }),
      tx.prospect.count({ where: { ...open, nextFollowUpAt: null } }),
      tx.prospect.groupBy({ by: ['scoreLabelOverride', 'scoreLabel'], where: open, _count: { _all: true } }),
      waWeekly(tx, from, to, process.env.WA3_LEGAL_ENTITY_ID?.trim().toLowerCase() === legalEntityId.toLowerCase()),
    ]);
    return { moved, overdue, without, labelRows, wa };
  });
  const movedTo = (stage: ProspectStage) => extra.moved.find((m) => m.toValue === stage)?._count._all ?? 0;
  const labels: Partial<Record<ScoreLabel, number>> = {};
  for (const r of extra.labelRows) {
    const label = r.scoreLabelOverride ?? r.scoreLabel;
    if (label) labels[label] = (labels[label] ?? 0) + r._count._all;
  }
  const week = s.weeks.filter((w) => w.weekStart === weekStart);
  const newLeads = week.reduce((n, w) => n + w.leads, 0);
  const totalIdr = sum(week.map((w) => w.costIdr));
  return {
    weekStart,
    weekEnd: addDays(weekStart, 6),
    newLeads,
    newBySource: Object.fromEntries(week.filter((w) => w.leads > 0).map((w) => [w.source, w.leads])),
    moves: { consultation: movedTo('CONSULTATION'), presentation: movedTo('PRESENTATION'), won: movedTo('WON'), lost: movedTo('LOST') },
    open: Object.fromEntries(Object.entries(s.byStage).filter(([stage]) => !CLOSED.includes(stage as ProspectStage))),
    followUps: { overdue: extra.overdue, openWithout: extra.without },
    labels,
    // The form queue is not a Sales person (AI-14): the report counts only people in charge.
    byPic: s.byPic.filter((p) => p.pic !== FORM_QUEUE_ACCOUNT),
    cost: { totalIdr, perLeadIdr: totalIdr !== null && newLeads > 0 ? Math.round(totalIdr / newLeads) : null },
    trend: [3, 2, 1, 0].map((back) => {
      const start = addDays(weekStart, -7 * back);
      const rows = s.weeks.filter((w) => w.weekStart === start);
      return { weekStart: start, leads: rows.reduce((n, w) => n + w.leads, 0), costIdr: sum(rows.map((w) => w.costIdr)) };
    }),
    quality: s.quality,
    ...(extra.wa ? { wa: extra.wa } : {}),
  };
}
