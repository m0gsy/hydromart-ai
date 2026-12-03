// AK-9b: an agent's own suggestion (Desain Akrab pages 24 and 25), from the rejections of its own work: the rule it was rejected
// for most, at least MIN_REJECTIONS times in 30 days. Rules only. "Terima" makes the normal playbook draft (it still waits in the
// inbox for approval); "Abaikan" keeps a note. Either way the same suggestion is not shown again for 30 days.
import type { PrismaClient } from '@/generated/prisma/client';
import { revisionNoteOk } from '@/lib/content/rules';

import { type Done, newDraft, type Result } from './control';
import { MIN_REJECTIONS, RULE_FIX, rejectStats, type RejectStats } from './reject-rules';
import { withRule } from './proposals';
import type { TeamAccess } from './rules';
import { logWork } from './spend';
import { breaksHouseRules } from './text';

const DAY_MS = 86_400_000;
const fail = (error: 'DRAFT_WAITING' | 'NOT_ALLOWED' | 'NO_AGENT' | 'NO_DRAFT' | 'ALREADY_DONE' | 'NOTE_REQUIRED' | 'BAD_TEXT'): Result => ({ ok: false, error });
const ok = (done: Done): Result => ({ ok: true, done });

export type Suggestion = RejectStats & { text: string };

/** The suggestion to show for an agent now, or null (too few rejections, or a person decided this rule in the last 30 days). */
export async function selfSuggestion(db: Pick<PrismaClient, 'contentItem' | 'adVariant' | 'agentSuggestionDecision'>, agentId: string, now: Date): Promise<Suggestion | null> {
  const stats = await rejectStats(db, agentId, now);
  if (!stats || stats.n < MIN_REJECTIONS) return null;
  const done = await db.agentSuggestionDecision.findFirst({ where: { agentId, ruleCode: stats.rule, decidedAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } }, select: { id: true } });
  return done ? null : { ...stats, text: RULE_FIX[stats.rule]! };
}

/** Whoever may draft a playbook for the agent: aiTeamManage, or its boss (the same rule as control.ts draftPlaybook). */
async function mayAct(db: PrismaClient, access: TeamAccess, agentId: string) {
  const agent = await db.agent.findUnique({ where: { id: agentId } });
  return agent && (access.manage || access.role === agent.bossRole) ? agent : null;
}

async function decide(db: PrismaClient, who: { sub: string }, access: TeamAccess, agentId: string, rule: string, note: string | null, now: Date): Promise<Result> {
  const accept = note === null;
  const agent = await db.agent.findUnique({ where: { id: agentId } });
  if (!agent) return fail('NO_AGENT');
  if (!(await mayAct(db, access, agentId))) return fail('NOT_ALLOWED');
  if (!accept && (note.length < 1 || note.length > 300)) return fail('NOTE_REQUIRED');
  if (!accept && !revisionNoteOk(note)) return fail('BAD_TEXT');
  if (!Object.hasOwn(RULE_FIX, rule)) return fail('NO_DRAFT');
  const made = await db.$transaction(async (tx) => {
    // The suggestion must still be the one shown: nobody decided it meanwhile, and the rule is still the top one.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`suggest:${agentId}`}))`;
    const current = await selfSuggestion(tx as unknown as PrismaClient, agentId, now);
    if (!current || current.rule !== rule) return 'ALREADY_DONE' as const;
    if (accept) {
      // Never push aside a draft that waits (the Kepala Tim's, or a person's): it is decided first.
      const top = await tx.playbookVersion.findFirst({ where: { agentId }, orderBy: { version: 'desc' }, select: { approvedAt: true } });
      if (top && top.approvedAt === null) return 'DRAFT_WAITING' as const;
      const inForce = await tx.playbookVersion.findFirst({ where: { agentId, approvedAt: { not: null } }, orderBy: { version: 'desc' }, select: { body: true } });
      const body = withRule(inForce?.body ?? null, rule);
      if (body.length > 20_000 || breaksHouseRules(body)) return 'BAD_TEXT' as const;
      await newDraft(tx, agentId, body, who.sub);
    }
    await tx.agentSuggestionDecision.create({ data: { agentId, ruleCode: rule, decision: accept ? 'ACCEPTED' : 'IGNORED', note, decidedBy: who.sub, decidedAt: now } });
    return null;
  });
  if (made) return fail(made);
  await logWork(db, { agentId, kind: accept ? 'SUGGESTION_ACCEPTED' : 'SUGGESTION_IGNORED', summary: `rule=${rule}`, outcome: 'DONE' });
  return ok(accept ? 'SUGGESTION_ACCEPTED' : 'SUGGESTION_IGNORED');
}

export const acceptSuggestion = (db: PrismaClient, who: { sub: string }, access: TeamAccess, agentId: string, rule: string, now: Date = new Date()) => decide(db, who, access, agentId, rule, null, now);
/** "Abaikan": a note of 1 to 300 characters, kept with who and when. */
export const ignoreSuggestion = (db: PrismaClient, who: { sub: string }, access: TeamAccess, agentId: string, rule: string, note: string, now: Date = new Date()) => decide(db, who, access, agentId, rule, note.trim(), now);
