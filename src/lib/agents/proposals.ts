// AK-9b: what the Kepala Tim proposes into the approval inbox, with rules and no LLM. Two kinds: PLAFON_AGEN (raise one agent's
// cap to the end of the month, when its 7-day pace would pass it) and a PLAYBOOK draft for a paused agent that switches the
// agent on when approved (control.ts approvePlaybook), with a rule taken from the reject rule it hit most (RULE_FIX).
// A proposal is a suggestion, never a decision: a person with aiTeamManage approves or rejects it, and a boss's lock on an agent
// is never lifted by either.
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { wibDate } from '@/lib/read/format';

import { type Done, newDraft, type Result } from './control';
import { MIN_REJECTIONS, RULE_FIX, rejectStats } from './reject-rules';
import { loadTeam } from './registry';
import { fromMicro, type TeamAccess, toMicro } from './rules';
import { logWork, weekSpendByAgent, writeAgentCap } from './spend';

export const KEPALA = 'kepala-tim';
/** The account that stands for the Kepala Tim in columns that hold a person (created_by, changed_by). */
export const SYSTEM_ACTOR = '00000000-0000-4000-8000-000000000032';
/** New caps are proposed in steps of this many rupiah. */
const STEP_IDR = 100_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: 'NOT_ALLOWED' | 'NO_DRAFT' | 'ALREADY_DONE' | 'CAP_OVER_TEAM' | 'EXPIRED'): Result => ({ ok: false, error });
const ok = (done: Done): Result => ({ ok: true, done });

const daysInMonth = (day: string): number => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();

export type CapPace = { projectedIdr: number; newCapIdr: number };

/**
 * Where the month ends at the pace of the last 7 days (spent so far + week / 7 for each day still to come), and the cap that would
 * cover it, rounded up to a step. Null when the pace stays under the cap, when nothing was spent this week, or when the new cap
 * would pass the team's cap (it could not be approved).
 */
export function capPace(x: { capIdr: number | null; spentIdr: number; weekIdr: number; teamCapIdr: number | null }, now: Date | number): CapPace | null {
  if (!x.capIdr || x.capIdr <= 0 || x.weekIdr <= 0) return null;
  const today = wibDate(now);
  const left = daysInMonth(today) - Number(today.slice(8, 10));
  if (left <= 0) return null;
  const projectedIdr = Math.round(x.spentIdr + (x.weekIdr / 7) * left);
  if (projectedIdr <= x.capIdr) return null;
  const newCapIdr = Math.max(Math.ceil(projectedIdr / STEP_IDR) * STEP_IDR, x.capIdr + STEP_IDR);
  if (x.teamCapIdr !== null && newCapIdr > x.teamCapIdr) return null;
  return { projectedIdr, newCapIdr };
}

/** One open PLAFON_AGEN per agent (a partial unique index). Returns how many were made. */
export async function proposeCaps(db: PrismaClient, now: Date): Promise<number> {
  const [team, week] = await Promise.all([loadTeam(db, now), weekSpendByAgent(db, now)]);
  const month = wibDate(now).slice(0, 7);
  let made = 0;
  for (const r of team.rows) {
    if (!r.built || r.capIdr === null) continue;
    // One raise per agent per month: a second one would be put back to the first one's cap, not the original.
    if ((await db.capProposal.count({ where: { agentId: r.id, month, approved: true, revertedAt: null } })) > 0) continue;
    const weekIdr = fromMicro(week.get(r.id) ?? 0n);
    const pace = capPace({ capIdr: r.capIdr, spentIdr: r.spentIdr, weekIdr, teamCapIdr: team.teamCapIdr }, now);
    if (!pace) continue;
    const { count } = await db.capProposal.createMany({
      data: [{ agentId: r.id, month, capMicroIdr: toMicro(pace.newCapIdr), previousCapMicroIdr: toMicro(r.capIdr), spentMicroIdr: toMicro(r.spentIdr), weekMicroIdr: toMicro(weekIdr), projectedMicroIdr: toMicro(pace.projectedIdr), proposedBy: KEPALA, proposedAt: now }],
      skipDuplicates: true,
    });
    if (count === 1) {
      made += 1;
      await logWork(db, { agentId: KEPALA, kind: 'CAP_PROPOSED', summary: `agent=${r.id} idr=${pace.newCapIdr}`, outcome: 'DONE' });
    }
  }
  return made;
}

/** The sentence a proposal appends to the playbook in force (its whole body is the draft). */
export const withRule = (inForce: string | null, rule: string): string => `${inForce ? `${inForce.trimEnd()}\n` : ''}${RULE_FIX[rule]}`;

/**
 * For each paused built agent whose rejected work names one rule at least MIN_REJECTIONS times in 30 days: a PLAYBOOK draft that adds
 * that rule and switches the agent on when approved. Not made while any draft of that agent waits (a person's draft is never
 * pushed aside), nor when the playbook in force already says it. Returns how many were made.
 */
export async function proposeActivations(db: PrismaClient, now: Date): Promise<number> {
  const team = await loadTeam(db, now);
  let made = 0;
  for (const r of team.rows) {
    if (!r.built || (r.chip !== 'DIHENTIKAN' && r.chip !== 'DIKUNCI_ATASAN')) continue;
    const stats = await rejectStats(db, r.id, now);
    if (!stats || stats.n < MIN_REJECTIONS) continue;
    const version = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`playbook:${r.id}`}))`;
      const [top, inForce] = await Promise.all([
        tx.playbookVersion.findFirst({ where: { agentId: r.id }, orderBy: { version: 'desc' }, select: { approvedAt: true } }),
        tx.playbookVersion.findFirst({ where: { agentId: r.id, approvedAt: { not: null } }, orderBy: { version: 'desc' }, select: { body: true } }),
      ]);
      if (top && top.approvedAt === null) return null;
      if (inForce?.body.includes(RULE_FIX[stats.rule]!)) return null;
      return newDraft(tx, r.id, withRule(inForce?.body ?? null, stats.rule), SYSTEM_ACTOR, { activateOnApproval: true, proposedRule: stats.rule, proposedBy: KEPALA });
    });
    if (version !== null) {
      made += 1;
      await logWork(db, { agentId: KEPALA, kind: 'PLAYBOOK_PROPOSED', summary: `agent=${r.id} version=${version} rule=${stats.rule}`, outcome: 'DONE' });
    }
  }
  return made;
}

/**
 * The first run after a month ends: a cap raised "until the end of the month" goes back to what it was, unless a person has set
 * another since (then it is left, and only marked). The event row is kept either way a cap changes.
 */
export async function revertExpiredCaps(db: PrismaClient, now: Date): Promise<number> {
  const month = wibDate(now).slice(0, 7);
  const rows = await db.capProposal.findMany({ where: { approved: true, revertedAt: null, month: { lt: month } }, orderBy: { proposedAt: 'asc' } });
  // Per agent and month: the OLDEST proposal holds the cap as it was before any raise; the newest holds the one in force now.
  const groups = new Map<string, typeof rows>();
  for (const p of rows) groups.set(`${p.agentId}:${p.month}`, [...(groups.get(`${p.agentId}:${p.month}`) ?? []), p]);
  let back = 0;
  for (const list of groups.values()) {
    const first = list[0]!;
    const last = list[list.length - 1]!;
    await db.$transaction(async (tx) => {
      const cap = await tx.agentSpendCap.findUnique({ where: { agentId: first.agentId } });
      const { count } = await tx.capProposal.updateMany({ where: { id: { in: list.map((p) => p.id) }, revertedAt: null }, data: { revertedAt: now } });
      if (count > 0 && cap && cap.monthlyCapMicroIdr === last.capMicroIdr) {
        await writeAgentCap(tx, first.agentId, first.previousCapMicroIdr, SYSTEM_ACTOR, now);
        back += 1;
      }
    });
  }
  return back;
}

/** A proposal still open after its month is closed as expired (an open one would block the next through the one-open index). */
export async function expireOldProposals(db: PrismaClient, now: Date): Promise<number> {
  const month = wibDate(now).slice(0, 7);
  const old = await db.capProposal.findMany({ where: { decidedAt: null, month: { lt: month } } });
  let n = 0;
  for (const p of old) {
    const { count } = await db.capProposal.updateMany({ where: { id: p.id, decidedAt: null }, data: { decidedBy: SYSTEM_ACTOR, decidedAt: now, approved: false } });
    if (count === 1) {
      n += 1;
      await logWork(db, { agentId: p.agentId, kind: 'CAP_PROPOSAL_EXPIRED', summary: `idr=${fromMicro(p.capMicroIdr)} proposal=${p.id}`, outcome: 'DONE' });
    }
  }
  return n;
}

/** The nightly work of the Kepala Tim before the briefing is composed. */
export async function kepalaTimWork(db: PrismaClient, now: Date): Promise<{ reverted: number; caps: number; playbooks: number }> {
  await expireOldProposals(db, now);
  const reverted = await revertExpiredCaps(db, now);
  return { reverted, caps: await proposeCaps(db, now), playbooks: await proposeActivations(db, now) };
}

/**
 * "Setujui" or "Tolak" on a PLAFON_AGEN. Needs aiTeamManage. The first decision only; approving writes the cap through spend.ts in the
 * same transaction (so a refusal leaves the proposal open) and refuses a cap above the team's. It never touches the agent's switch or lock.
 */
export async function decideCapProposal(db: PrismaClient, who: { sub: string }, access: TeamAccess, id: string, approve: boolean, now: Date = new Date()): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_DRAFT');
  const refusal = (e: 'ALREADY_DONE' | 'CAP_OVER_TEAM' | 'NO_DRAFT' | 'EXPIRED') => Object.assign(new Error(e), { refusal: e });
  const refused = await db
    .$transaction(async (tx: Prisma.TransactionClient): Promise<null> => {
      const p = await tx.capProposal.findUnique({ where: { id } });
      if (!p) throw refusal('NO_DRAFT');
      if (p.month < wibDate(now).slice(0, 7)) throw refusal('EXPIRED'); // its month is over: it expires, it is not decided
      const { count } = await tx.capProposal.updateMany({ where: { id, decidedAt: null }, data: { decidedBy: who.sub, decidedAt: now, approved: approve } });
      if (count !== 1) throw refusal('ALREADY_DONE');
      if (approve) {
        const team = await tx.spendCap.findUnique({ where: { scope: 'agent-team' } });
        if (team && p.capMicroIdr > team.monthlyCapMicroIdr) throw refusal('CAP_OVER_TEAM');
        await writeAgentCap(tx, p.agentId, p.capMicroIdr, who.sub, now);
      }
      return null;
    })
    .catch((e: unknown) => {
      if (e instanceof Error && 'refusal' in e) return (e as Error & { refusal: 'ALREADY_DONE' | 'CAP_OVER_TEAM' | 'NO_DRAFT' | 'EXPIRED' }).refusal;
      throw e;
    });
  if (refused) return fail(refused);
  const p = await db.capProposal.findUniqueOrThrow({ where: { id } });
  await logWork(db, { agentId: p.agentId, kind: approve ? 'CAP_SET' : 'CAP_PROPOSAL_REJECTED', summary: `idr=${fromMicro(p.capMicroIdr)} proposal=${id}`, outcome: 'DONE' });
  return ok(approve ? 'PLAFON_APPROVED' : 'PLAFON_REJECTED');
}
