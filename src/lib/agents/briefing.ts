// AK-9b: the morning briefing of the Kepala Tim, stored. n8n asks for it at 06.30 WIB (an internal route); the composition is the
// one the page made on every open before (AK-4d), now written once into `team_briefings` as a body that does not depend on who reads
// it: the decisions are listed whole (the page keeps the kinds the reader may decide), and the CRM figures are kept per legal
// entity (the page adds up the reader's own). Sentences about agents are written here, from counted numbers (no LLM).
import type { PrismaClient } from '@/generated/prisma/client';
import { gbpConfig } from '@/lib/gbp/config';
import { openItems } from '@/lib/approvals/inbox';
import { KINDS, type ApprovalKind } from '@/lib/approvals/rules';
import { readOnTime, readSources, type OnTime } from '@/lib/crm/board';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { hasPersonalData } from '@/lib/ringkasan/notes';
import { reportEntities } from '@/lib/crm/weekly';
import { addDays, dayMonth, rupiah, waktuPendek, wibClock, wibDate } from '@/lib/read/format';
import { roleName } from '@/lib/role-name';

import { windowText } from './angka-text';
import { kepalaTimWork, KEPALA } from './proposals';
import { rejectionOf } from './reject-rules';
import { logWork } from './spend';
import { scoredLeads, teamCostYesterday, type DayCost } from './tim-day';
import { capDate, capPercent } from './tim';
import { loadTim, type Tim } from './tim-load';

/** A briefing older than this is "basi". */
export const STALE_AFTER_MS = 24 * 3_600_000;

export type BriefingDecision = { kind: ApprovalKind; id: string; title: string; createdAt: string; dueAt: string; entityId?: string };
export type BriefingAlert = { id: string; name: string; title: string; body: string; source: string };
export type BriefingOff = { id: string; name: string; text: string };
export type BriefingCrm = {
  scored: { n: number; lastWeek: number } | null;
  onTime: { onTime: number; of: number; complete: boolean; lastWeek: { onTime: number; of: number } } | null;
  /** "Biaya per lead" per source group (src/lib/crm/cost.ts, as the Sumber page says it); null when it could not be read. */
  perLead: { group: string; count: number; perLead: string }[] | null;
  /** The same lines for the month before ("Okt rata-rata Rp142.000"). Absent in a row composed before AK-9b's second round. */
  perLeadPrev?: { month: string; perLead: { group: string; count: number; perLead: string }[] } | null;
  /** Proposals (not quotes) sent yesterday, how many were withdrawn that day, and the same weekday a week before. */
  proposals?: { sent: number; withdrawn: number; lastWeekSent: number } | null;
};
/** Posts and ads of the agents that a person decided yesterday: approved, of all decided, asked to revise; and the weekday before. */
export type BriefingContent = { approved: number; of: number; revisi: number; lastWeek: { approved: number; of: number } };
export type BriefingBody = {
  v: 1;
  /** The WIB day the briefing is for (the day it was composed), and the instant it was. */
  day: string;
  composedAt: string;
  /** Everything waiting in the approval inbox; null when it could not be read. */
  decide: BriefingDecision[] | null;
  /** The agents that need a check, with their sentences; null when the team could not be read. */
  agents: BriefingAlert[] | null;
  off: BriefingOff[];
  /** The team's cost yesterday and the month's daily average; null when it could not be read. */
  cost: DayCost | null;
  /** Network-wide, like the cost; null when it could not be read. Absent in an older row. */
  content?: BriefingContent | null;
  /** Per legal entity id. */
  crm: Record<string, BriefingCrm>;
  /** AK-9b: whether Google Business Profile was on when this was composed (the reviews block stays a placeholder while it is off). */
  gbp?: boolean;
};

const attempt = <T>(work: Promise<T>): Promise<T | null> => work.catch(() => null);

/** The sentences of one agent that needs a check: by its cost, its last work, and how often its results are rejected. */
async function alertOf(db: PrismaClient, r: Tim['rows'][number], now: Date): Promise<BriefingAlert> {
  const stamp = `Data per ${wibClock(now)}`;
  const today = wibDate(now);
  const cost = r.reasons.some((x) => x.kind === 'cost');
  const failed = r.reasons.some((x) => x.kind === 'failed');
  const often = r.reasons.some((x) => x.kind === 'approval');
  const date = cost ? capDate(r.spentIdr, r.capIdr, r.weekSpentIdr, now) : null;
  const costBody = `${rupiah(r.spentIdr)} dari ${rupiah(r.capIdr as number)} per ${dayMonth(today)}.${date ? ` Dengan laju 7 hari terakhir, plafon terlewati sekitar ${dayMonth(date)} dan agen berhenti otomatis.` : ''}`;
  const failText = `Kerja terakhir agen ${r.name} gagal, ${r.lastWork ? `${waktuPendek(r.lastWork.at)}` : 'waktunya tidak tercatat'}.`;
  const rej = often ? await rejectionOf(db, r, now) : undefined;
  const rejTitle = rej ? `Agen ${r.name}: ${rej.n} dari ${rej.of} hasil ditolak dalam 30 hari` : `Hasil agen ${r.name} sering ditolak dalam 30 hari`;
  const rejBody = rej?.reason ? `Alasan terbanyak: ${rej.reason}.` : 'Buka halaman agen untuk melihat hasil yang ditolak.';
  const parts = [cost ? costBody : '', failed ? failText : '', often ? (cost || failed ? `${rejTitle}.` : rejBody) : ''].filter(Boolean);
  return {
    id: r.id,
    name: r.name,
    title: cost ? `Agen ${r.name} di ${capPercent(r.spentIdr, r.capIdr)}% plafon bulan ini` : failed ? failText : rejTitle,
    body: cost ? parts.join(' ') : failed ? (often ? `${rejTitle}.` : 'Buka halaman agen untuk melihat log kerjanya.') : rejBody,
    source: [cost ? `Sumber: log biaya platform agen. ${stamp}` : '', failed ? `Sumber: log kerja platform agen. ${stamp}` : '', often ? `Sumber: inbox persetujuan. ${windowText(now)}. ${stamp}` : ''].filter(Boolean).join(' ') + '.',
  };
}

const wibStart = (day: string) => new Date(`${day}T00:00:00+07:00`);

/** What the agents' posts and ads got on one WIB day: decided, approved and asked to revise (author is an agent). */
async function contentOn(db: PrismaClient, day: string) {
  const at = { gte: wibStart(day), lt: wibStart(addDays(day, 1)) };
  const where = { author: { not: 'PERSON' as const }, status: { in: ['APPROVED' as const, 'TAYANG' as const, 'REJECTED' as const, 'REVISI' as const] }, decidedAt: at };
  const posts = await db.contentItem.findMany({ where: { ...where, decidedBy: { not: null } }, select: { status: true } }); // approved by the checks: nobody's decision
  const ads = await db.adVariant.findMany({ where: { ...where, status: { in: ['APPROVED', 'LIVE', 'ENDED', 'REJECTED', 'REVISI'] } }, select: { status: true } });
  const all = [...posts, ...ads].map((r) => r.status as string);
  return { approved: all.filter((s) => ['APPROVED', 'TAYANG', 'LIVE', 'ENDED'].includes(s)).length, of: all.length, revisi: all.filter((s) => s === 'REVISI').length };
}

async function proposalsOn(db: PrismaClient, id: string, now: Date) {
  const day = addDays(wibDate(now), -1);
  const week = addDays(day, -7);
  return withLegalEntities(db, [id], async (tx) => {
    const sentOn = (d: string) => tx.quote.count({ where: { kind: 'PROPOSAL', sentAt: { gte: wibStart(d), lt: wibStart(addDays(d, 1)) } } });
    const [sent, withdrawn, lastWeekSent] = await Promise.all([sentOn(day), tx.quote.count({ where: { kind: 'PROPOSAL', sentAt: { not: null }, withdrawnAt: { gte: wibStart(day), lt: wibStart(addDays(day, 1)) } } }), sentOn(week)]);
    return { sent, withdrawn, lastWeekSent };
  });
}

/** The composition: everything the briefing says, counted now. A part that cannot be read is null (or missing), never a 0. */
export async function composeBriefing(db: PrismaClient, now: Date): Promise<BriefingBody> {
  const [tim, items, cost, entities, content] = await Promise.all([attempt(loadTim(db, now)), attempt(openItems(db, KINDS)), attempt(teamCostYesterday(db, now)), attempt(reportEntities(db)), attempt(Promise.all([contentOn(db, addDays(wibDate(now), -1)), contentOn(db, addDays(wibDate(now), -8))]))]);
  const prevMonth = `${addDays(`${wibDate(now).slice(0, 7)}-01`, -1).slice(0, 7)}`;
  const gbp = gbpConfig().enabled;
  const crm: Record<string, BriefingCrm> = {};
  for (const id of entities ?? []) {
    const [scored, onTime, sources, before, proposals] = await Promise.all([attempt(scoredLeads(db, [id], now)), attempt(readOnTime(db, [id], now)), attempt(readSources(db, [id], now)), attempt(readSources(db, [id], now, prevMonth)), attempt(proposalsOn(db, id, now))]);
    crm[id] = {
      scored: scored ? { n: scored.n, lastWeek: scored.lastWeek.n } : null,
      onTime: onTime ? { onTime: onTime.onTime, of: onTime.of, complete: onTime.complete, lastWeek: { onTime: onTime.lastWeek.onTime, of: onTime.lastWeek.of } } : null,
      perLead: sources ? sources.groups.map((g) => ({ group: g.group, count: g.count, perLead: g.perLead })) : null,
      perLeadPrev: before ? { month: prevMonth, perLead: before.groups.map((g) => ({ group: g.group, count: g.count, perLead: g.perLead })) } : null,
      proposals,
    };
  }
  return {
    v: 1,
    day: wibDate(now),
    composedAt: now.toISOString(),
    decide: items ? items.filter((i) => !i.google || gbp).slice(0, 100).map((i) => ({ kind: i.kind, id: i.id, title: i.title, createdAt: i.createdAt.toISOString(), dueAt: i.dueAt.toISOString(), ...(i.entityId ? { entityId: i.entityId } : {}) })) : null,
    agents: tim ? await Promise.all(tim.rows.filter((r) => r.needsCheck).map((r) => alertOf(db, r, now))) : null,
    off: tim
      ? await Promise.all(
          tim.rows
            .filter((r) => r.built && (r.chip === 'DIHENTIKAN' || r.chip === 'DIKUNCI_ATASAN'))
            .map(async (r) => {
              const since = r.lockedAt ?? r.offSince;
              // The reason the person gave when they switched it off, unless it names someone: this body is read by the whole team.
              const event = await attempt(db.killSwitchEvent.findFirst({ where: { scope: `agent:${r.id}`, engaged: true }, orderBy: { changedAt: 'desc' }, select: { reason: true } }));
              const note = event?.reason.trim() && !hasPersonalData(event.reason) ? event.reason.trim().replace(/[.]+$/, '').slice(0, 160) : null;
              return { id: r.id, name: r.name, text: `Agen ini dimatikan${r.lock ? ` ${roleName(r.lock.lockedByRole)}` : ''}${since ? ` sejak ${dayMonth(wibDate(since))}` : ''}${note ? `, ${note}` : ''}.` };
            }),
        )
      : [],
    cost,
    content: content ? { ...content[0], lastWeek: { approved: content[1].approved, of: content[1].of } } : null,
    crm,
    gbp,
  };
}

/**
 * The 06.30 job: the Kepala Tim's own work first (so what it proposes is in the inbox the briefing lists), then the composition,
 * stored for today (a second run replaces it: "Muat ulang" composes again). Answers counts only.
 */
export async function composeAndStore(db: PrismaClient, now: Date): Promise<{ day: string; reverted: number; caps: number; playbooks: number }> {
  const work = await kepalaTimWork(db, now);
  const body = await composeBriefing(db, now);
  const data = { body: body as unknown as object, composedAt: now };
  await db.teamBriefing.upsert({ where: { date: body.day }, create: { date: body.day, ...data }, update: data });
  await logWork(db, { agentId: KEPALA, kind: 'BRIEFING', summary: `day=${body.day} caps=${work.caps} playbooks=${work.playbooks}`, outcome: 'DONE' });
  return { day: body.day, ...work };
}

export type StoredBriefing = { state: 'none' } | { state: 'fresh' | 'stale'; body: BriefingBody; composedAt: Date };

const isBody = (x: unknown): x is BriefingBody => typeof x === 'object' && x !== null && (x as { v?: unknown }).v === 1 && typeof (x as { day?: unknown }).day === 'string' && typeof (x as { crm?: unknown }).crm === 'object';

/**
 * Today's stored briefing, or (with no row for today) the latest one, called stale: a row is stale when it is not today's or is older than 24 hours.
 * With nothing stored (or a body this code does not know) the answer is `none`.
 */
export async function readBriefing(db: Pick<PrismaClient, 'teamBriefing'>, now: Date): Promise<StoredBriefing> {
  const today = wibDate(now);
  const row = (await db.teamBriefing.findUnique({ where: { date: today } })) ?? (await db.teamBriefing.findFirst({ orderBy: { date: 'desc' } }));
  if (!row || !isBody(row.body)) return { state: 'none' };
  return { state: row.date === today && now.getTime() - row.composedAt.getTime() <= STALE_AFTER_MS ? 'fresh' : 'stale', body: row.body, composedAt: row.composedAt };
}

// ---------- What one reader sees of the stored body ----------

/** The decisions of the kinds this reader may decide ("Menunggu Anda"); a rekening only inside their legal entities. */
export const decisionsFor = (body: BriefingBody, kinds: readonly ApprovalKind[], entityIds: readonly string[]): BriefingDecision[] | null =>
  body.decide?.filter((i) => kinds.includes(i.kind) && (i.kind !== 'REKENING' || (i.entityId !== undefined && entityIds.includes(i.entityId)))) ?? null;

/** The reader's own legal entities added up; a part that is null for any of them is null (a sum with a hole is not a figure). */
export function crmFor(body: BriefingBody, entityIds: readonly string[]): { scored: { n: number; lastWeek: number } | null; onTime: OnTime | null } {
  const mine = entityIds.map((id) => body.crm[id]);
  const scored = mine.map((c) => c?.scored ?? null);
  const times = mine.map((c) => c?.onTime ?? null);
  const sum = <T>(xs: (T | null)[], f: (x: T) => number) => xs.reduce<number>((n, x) => n + (x ? f(x) : 0), 0);
  return {
    scored: mine.length === 0 || scored.includes(null) ? null : { n: sum(scored, (s) => s.n), lastWeek: sum(scored, (s) => s.lastWeek) },
    onTime:
      mine.length === 0 || times.includes(null)
        ? null
        : {
            day: addDays(body.day, -1),
            onTime: sum(times, (t) => t.onTime),
            of: sum(times, (t) => t.of),
            complete: times.every((t) => t?.complete),
            lastWeek: { day: '', onTime: sum(times, (t) => t.lastWeek.onTime), of: sum(times, (t) => t.lastWeek.of) },
          },
  };
}
