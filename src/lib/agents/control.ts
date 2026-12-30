// AI-29: the changes a person makes to the agent team. Each takes the access hydromart-digital
// just gave (never the token's older claim), refuses what the rules in rules.ts refuse, and
// answers a code of src/lib/agents/labels.ts. Every flip of an agent goes through setKillSwitch
// (reason required, kept in kill_switch_events). "Hentikan semua agen" engages every agent:<id>
// switch and leaves scope `all` alone, so Tanya AI keeps running.
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { applyKillSwitch, TEAM_SCOPE } from '@/lib/llm-guard';

import { queueAgentNotice } from './notice';
import { bossLocked, canStop, canSwitchOn, mayReplaceLock, parseIdr, toMicro, type TeamAccess } from './rules';
import { forgetPrimary } from '@/lib/llm/keys';
import { KEY_SLOTS, type KeySlot } from '@/lib/llm/vendors';
import { type AssistantId, isAssistantId } from '@/lib/assistants/registry';
import { setAssistantCap } from '@/lib/assistants/spend';
import { logWork, writeAgentCap } from './spend';
import { revisionNoteOk } from '@/lib/content/rules';
import { breaksHouseRules } from './text';

export type Who = { sub: string; role: string };
export type AgentError =
  | 'NO_AGENT'
  | 'NOT_ALLOWED'
  | 'LOCKED'
  | 'REASON_REQUIRED'
  | 'BAD_CAP'
  | 'CAP_OVER_TEAM'
  | 'BAD_TEXT'
  | 'NO_DRAFT'
  | 'ALREADY_DONE'
  | 'BAD_SETTINGS'
  | 'NOTE_REQUIRED'
  | 'DRAFT_WAITING'
  | 'EXPIRED';
export type Done =
  | 'STOPPED'
  | 'STOPPED_ALL'
  | 'STARTED'
  | 'ASSISTANT_STOPPED'
  | 'ASSISTANT_STARTED'
  | 'CAP_SET'
  | 'PLAYBOOK_DRAFTED'
  | 'PLAYBOOK_APPROVED'
  | 'PLAYBOOK_APPROVED_ON'
  | 'PLAYBOOK_APPROVED_OFF'
  | 'PLAFON_APPROVED'
  | 'PLAFON_REJECTED'
  | 'SUGGESTION_ACCEPTED'
  | 'SUGGESTION_IGNORED'
  | 'BRIEFING_COMPOSED'
  | 'TARGET_APPROVED'
  | 'TARGET_REJECTED'
  | 'FLAG_ACKNOWLEDGED'
  | 'FLAG_DISMISSED'
  | 'SETTINGS_SET'
  | 'LLM_PRIMARY_SET';
export type Result = { ok: true; done: Done } | { ok: false; error: AgentError };

const fail = (error: AgentError): Result => ({ ok: false, error });
const ok = (done: Done): Result => ({ ok: true, done });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A reason as a person writes it: 1 to 500 characters (the guard's own limit). */
const reasonOf = (raw: string): string | null => {
  const r = raw.trim();
  return r && r.length <= 500 ? r : null;
};

/**
 * Takes the lock of one agent's lock row for this transaction, whether or not the row exists yet
 * (a row lock cannot lock a row that is not there): the read of the lock and its write then see the
 * same row, so a boss lock written in between is never overwritten. Always taken in agent id order.
 */
const holdLock = (tx: Prisma.TransactionClient, agentId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`agent-lock:${agentId}`}))`;

export async function stopAgent(db: PrismaClient, who: Who, access: TeamAccess, agentId: string, reasonRaw: string): Promise<Result> {
  const agent = await db.agent.findUnique({ where: { id: agentId } });
  if (!agent) return fail('NO_AGENT');
  if (!canStop(access, agent)) return fail('NOT_ALLOWED');
  const reason = reasonOf(reasonRaw);
  if (!reason) return fail('REASON_REQUIRED');
  // The switch and the lock together: one without the other would leave an agent stopped by no one or locked while running.
  await db.$transaction(async (tx) => {
    await holdLock(tx, agent.id);
    await applyKillSwitch(tx, { scope: `agent:${agent.id}`, engaged: true, reason, changedBy: who.sub });
    const lock = await tx.agentLock.findUnique({ where: { agentId: agent.id } });
    // A second stop by the same role keeps the first lock (who and when), as does a stop that may not replace it.
    if (mayReplaceLock(lock, agent, access.role) && lock?.lockedByRole !== access.role) {
      await tx.agentLock.upsert({
        where: { agentId: agent.id },
        create: { agentId: agent.id, lockedByRole: access.role, lockedBy: who.sub },
        update: { lockedByRole: access.role, lockedBy: who.sub, lockedAt: new Date() },
      });
    }
  });
  await logWork(db, { agentId: agent.id, kind: 'STOPPED', summary: `by=${access.role}`, outcome: 'DONE' });
  await queueAgentNotice(db, { kind: 'STOPPED', agentId: agent.id, agentName: agent.name, bossRole: agent.bossRole });
  return ok('STOPPED');
}

/**
 * AI-21: the kill switch of one role assistant (purpose `assistant:<id>`), through the same
 * applyKillSwitch and reason as an agent's. Whoever may stop agents may stop and resume an assistant:
 * an assistant has no boss and no lock.
 */
export async function setAssistantSwitch(db: PrismaClient, who: Who, access: TeamAccess, id: string, engaged: boolean, reasonRaw: string): Promise<Result> {
  if (!(access.manage || access.stop)) return fail('NOT_ALLOWED');
  if (!isAssistantId(id)) return fail('NO_AGENT');
  const reason = reasonOf(reasonRaw);
  if (!reason) return fail('REASON_REQUIRED');
  await db.$transaction((tx) => applyKillSwitch(tx, { scope: `assistant:${id}`, engaged, reason, changedBy: who.sub }));
  await logWork(db, { agentId: `assistant:${id}`, kind: engaged ? 'STOPPED' : 'STARTED', summary: `by=${access.role}`, outcome: 'DONE' });
  return ok(engaged ? 'ASSISTANT_STOPPED' : 'ASSISTANT_STARTED');
}

/** AI-21: an assistant's own monthly cap; every change leaves a work-log line (ids and amounts only). */
export async function setAssistantCapChecked(db: PrismaClient, who: Who, access: TeamAccess, id: string, rawIdr: string): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  if (!isAssistantId(id)) return fail('NO_AGENT');
  const idr = parseIdr(rawIdr);
  if (idr === null) return fail('BAD_CAP');
  await setAssistantCap(db, id as AssistantId, idr, who.sub);
  await logWork(db, { agentId: `assistant:${id}`, kind: 'CAP_SET', summary: `idr=${idr}`, outcome: 'DONE' });
  return ok('CAP_SET');
}

export async function startAgent(db: PrismaClient, who: Who, access: TeamAccess, agentId: string, reasonRaw: string): Promise<Result> {
  const agent = await db.agent.findUnique({ where: { id: agentId } });
  if (!agent) return fail('NO_AGENT');
  const reason = reasonOf(reasonRaw);
  // The kill_switch row lock (applyKillSwitch) is taken first, then the lock is read: a boss stop that commits
  // before this point is seen, one that comes after waits on the same row. A refusal rolls everything back.
  const refusal = (error: AgentError) => Object.assign(new Error(error), { refusal: error });
  const refused = await db
    .$transaction(async (tx): Promise<null> => {
      await holdLock(tx, agent.id);
      await applyKillSwitch(tx, { scope: `agent:${agent.id}`, engaged: false, reason: reason ?? 'x', changedBy: who.sub }); // 'x' never lands: a missing reason rolls back below
      const lock = await tx.agentLock.findUnique({ where: { agentId: agent.id } });
      if (!canSwitchOn(access, agent, lock)) throw refusal(lock ? 'LOCKED' : 'NOT_ALLOWED');
      if (!reason) throw refusal('REASON_REQUIRED');
      await tx.agentLock.deleteMany({ where: { agentId: agent.id } });
      return null;
    })
    .catch((e: unknown) => {
      if (e instanceof Error && 'refusal' in e) return (e as Error & { refusal: AgentError }).refusal;
      throw e;
    });
  if (refused) return fail(refused);
  await logWork(db, { agentId: agent.id, kind: 'STARTED', summary: `by=${access.role}`, outcome: 'DONE' });
  return ok('STARTED');
}

/**
 * Every agent's own switch, not scope `all`, in one transaction. A lock an agent's boss put on it is
 * kept. Work that was running is saved as a draft: an agent keeps no unsaved work between calls (it
 * writes drafts and logs as it goes), so the log says so.
 */
export async function stopAll(db: PrismaClient, who: Who, access: TeamAccess, reasonRaw: string): Promise<Result> {
  if (!access.manage && !access.stop) return fail('NOT_ALLOWED');
  const reason = reasonOf(reasonRaw);
  if (!reason) return fail('REASON_REQUIRED');
  const agents = await db.$transaction(
    async (tx) => {
    const agents = (await tx.agent.findMany()).sort((x, y) => x.id.localeCompare(y.id));
    for (const a of agents) {
      await holdLock(tx, a.id);
      await applyKillSwitch(tx, { scope: `agent:${a.id}`, engaged: true, reason, changedBy: who.sub });
      const lock = await tx.agentLock.findUnique({ where: { agentId: a.id } });
      if (mayReplaceLock(lock, a, access.role) && lock?.lockedByRole !== access.role) {
        await tx.agentLock.upsert({
          where: { agentId: a.id },
          create: { agentId: a.id, lockedByRole: access.role, lockedBy: who.sub },
          update: { lockedByRole: access.role, lockedBy: who.sub, lockedAt: new Date() },
        });
      }
    }
    return agents;
    },
    // Twelve agents, three writes each: more than Prisma's 5 s default on a slow day.
    { timeout: 15_000 },
  );
  for (const a of agents) {
    if (a.build === 'BUILT') await logWork(db, { agentId: a.id, kind: 'STOPPED', summary: `all by=${access.role} draft saved`, outcome: 'DONE' });
  }
  await queueAgentNotice(db, { kind: 'STOPPED_ALL', agentId: 'semua-agen', agentName: 'Semua agen' });
  return ok('STOPPED_ALL');
}

export async function setAgentCap(db: PrismaClient, who: Who, access: TeamAccess, agentId: string, rawIdr: string): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  const agent = await db.agent.findUnique({ where: { id: agentId } });
  if (!agent) return fail('NO_AGENT');
  const idr = parseIdr(rawIdr);
  if (idr === null) return fail('BAD_CAP');
  const team = await db.spendCap.findUnique({ where: { scope: TEAM_SCOPE } });
  if (team && toMicro(idr) > team.monthlyCapMicroIdr) return fail('CAP_OVER_TEAM');
  await db.$transaction((tx) => writeAgentCap(tx, agent.id, toMicro(idr), who.sub));
  await logWork(db, { agentId: agent.id, kind: 'CAP_SET', summary: `idr=${idr}`, outcome: 'DONE' });
  return ok('CAP_SET');
}

/** The next playbook version as a draft, under the agent's playbook lock (two writers at once get two versions, never one twice). */
export async function newDraft(tx: Prisma.TransactionClient, agentId: string, body: string, createdBy: string, extra: { activateOnApproval: true; proposedRule: string; proposedBy: string } | null = null): Promise<number> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`playbook:${agentId}`}))`;
  const last = await tx.playbookVersion.aggregate({ where: { agentId }, _max: { version: true } });
  const version = (last._max.version ?? 0) + 1;
  await tx.playbookVersion.create({ data: { agentId, version, body, createdBy, ...(extra ?? {}) } });
  return version;
}

/** A new playbook version, a draft until approved; the version in force stays in force. */
export async function draftPlaybook(db: PrismaClient, who: Who, access: TeamAccess, agentId: string, body: string): Promise<Result> {
  const agent = await db.agent.findUnique({ where: { id: agentId } });
  if (!agent) return fail('NO_AGENT');
  if (!access.manage && access.role !== agent.bossRole) return fail('NOT_ALLOWED');
  const text = body.trim();
  if (!text || text.length > 20_000 || breaksHouseRules(text)) return fail('BAD_TEXT');
  await db.$transaction((tx) => newDraft(tx, agent.id, text, who.sub));
  await logWork(db, { agentId: agent.id, kind: 'PLAYBOOK_DRAFT', summary: `by=${access.role}`, outcome: 'DONE' });
  return ok('PLAYBOOK_DRAFTED');
}

export async function approvePlaybook(db: PrismaClient, who: Who, access: TeamAccess, agentId: string, version: number): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  if (!Number.isInteger(version) || version < 1) return fail('NO_DRAFT');
  const row = await db.playbookVersion.findUnique({ where: { agentId_version: { agentId, version } } });
  if (!row) return fail('NO_DRAFT');
  // The first approval only: two people clicking at once approve it once.
  const { count } = await db.playbookVersion.updateMany({ where: { id: row.id, approvedAt: null }, data: { approvedBy: who.sub, approvedAt: new Date() } });
  if (count !== 1) return fail('ALREADY_DONE');
  await logWork(db, { agentId, kind: 'PLAYBOOK_APPROVED', summary: `version=${version}`, outcome: 'DONE' });
  if (!row.activateOnApproval) return ok('PLAYBOOK_APPROVED');
  // AK-9b: the Kepala Tim's draft for a paused agent also switches it on, unless its own boss locked it: approval never lifts that lock.
  // Any other lock is the stopper's own (every stop by a person leaves one) and goes with the switch, as in startAgent: whoever approves
  // holds aiTeamManage. The lock is read and the switch turned on under the agent's own lock (the one stopAgent takes), so a boss's
  // lock made meanwhile is seen.
  const on = await db.$transaction(async (tx) => {
    await holdLock(tx, agentId);
    const [agent, lock] = await Promise.all([tx.agent.findUnique({ where: { id: agentId } }), tx.agentLock.findUnique({ where: { agentId } })]);
    if (!agent || bossLocked(lock, agent)) return false;
    await applyKillSwitch(tx, { scope: `agent:${agentId}`, engaged: false, reason: 'Playbook baru disetujui', changedBy: who.sub });
    await tx.agentLock.deleteMany({ where: { agentId } });
    return true;
  });
  if (on) await logWork(db, { agentId, kind: 'STARTED', summary: `by=${access.role}`, outcome: 'DONE' });
  return ok(on ? 'PLAYBOOK_APPROVED_ON' : 'PLAYBOOK_APPROVED_OFF');
}

export async function approveTarget(db: PrismaClient, who: Who, access: TeamAccess, id: string): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_DRAFT');
  // The first decision only, approve or reject: a rejected proposal is not approved afterwards.
  const { count } = await db.weeklyTarget.updateMany({ where: { id, approvedAt: null, rejectedAt: null }, data: { approvedBy: who.sub, approvedAt: new Date() } });
  return count === 1 ? ok('TARGET_APPROVED') : fail('ALREADY_DONE');
}

/** AK-9a: "Tolak" a proposed target, with a note (1 to 300 characters, no banned words, no link, e-mail or phone number). The row stays as history. A target in force automatically can be rejected too; one a person approved is final. */
export async function rejectTarget(db: PrismaClient, who: Who, access: TeamAccess, id: string, noteRaw: string, now: Date = new Date()): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_DRAFT');
  const note = noteRaw.trim();
  if (note.length < 1 || note.length > 300) return fail('NOTE_REQUIRED');
  if (!revisionNoteOk(note)) return fail('BAD_TEXT');
  const { count } = await db.weeklyTarget.updateMany({ where: { id, rejectedAt: null, OR: [{ approvedAt: null }, { approvedBy: null }] }, data: { approvedAt: null, rejectedBy: who.sub, rejectedAt: now, rejectedNote: note } });
  return count === 1 ? ok('TARGET_REJECTED') : fail('ALREADY_DONE');
}

/** Acknowledge or dismiss a flag: the one write to a finance flag. The Keuangan boss may, as well as a manager. */
export async function actOnFlag(db: PrismaClient, who: Who, access: TeamAccess, id: string, to: 'ACKNOWLEDGED' | 'DISMISSED'): Promise<Result> {
  const agent = await db.agent.findUnique({ where: { id: 'keuangan' } });
  if (!agent || (!access.manage && access.role !== agent.bossRole)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_DRAFT');
  const { count } = await db.financeFlag.updateMany({ where: { id, status: 'OPEN' }, data: { status: to, actedBy: who.sub, actedAt: new Date() } });
  return count === 1 ? ok(to === 'ACKNOWLEDGED' ? 'FLAG_ACKNOWLEDGED' : 'FLAG_DISMISSED') : fail('ALREADY_DONE');
}

/** The same for a flag of the agents that check the depots: that agent's boss, or a manager. */
export async function actOnOpsFlag(db: PrismaClient, who: Who, access: TeamAccess, id: string, to: 'ACKNOWLEDGED' | 'DISMISSED'): Promise<Result> {
  const flag = UUID.test(id) ? await db.opsFlag.findUnique({ where: { id } }) : null;
  const agent = flag ? await db.agent.findUnique({ where: { id: flag.agentId } }) : null;
  if (!agent) return fail('NO_DRAFT');
  if (!access.manage && access.role !== agent.bossRole) return fail('NOT_ALLOWED');
  const { count } = await db.opsFlag.updateMany({ where: { id, status: 'OPEN' }, data: { status: to, actedBy: who.sub, actedAt: new Date() } });
  return count === 1 ? ok(to === 'ACKNOWLEDGED' ? 'FLAG_ACKNOWLEDGED' : 'FLAG_DISMISSED') : fail('ALREADY_DONE');
}

export type SettingsInput = { windowDays: number; repeatDays: number; singleShortfallIdr: number; bucket8LimitIdr: number; paceFactorPercent: number };

export async function setFinanceSettings(db: PrismaClient, who: Who, access: TeamAccess, s: SettingsInput): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
  if (
    !whole(s.windowDays, 1, 31) ||
    !whole(s.repeatDays, 1, s.windowDays) ||
    !whole(s.singleShortfallIdr, 0, 100_000_000) ||
    !whole(s.bucket8LimitIdr, 0, 10_000_000_000) ||
    !whole(s.paceFactorPercent, 100, 1000)
  ) {
    return fail('BAD_SETTINGS');
  }
  await db.financeSettings.update({ where: { id: 1 }, data: { ...s, changedBy: who.sub, changedAt: new Date() } });
  await logWork(db, { agentId: 'keuangan', kind: 'SETTINGS_SET', summary: `by=${access.role}`, outcome: 'DONE' });
  return ok('SETTINGS_SET');
}

/** AI-LLM2: which Anthropic key serves first. SUPER_ADMIN only (by the role asked of Ops just now, not the token's). */
export async function setLlmPrimary(db: PrismaClient, who: Who, access: TeamAccess, slot: string): Promise<Result> {
  if (access.role !== 'SUPER_ADMIN') return fail('NOT_ALLOWED');
  if (!(KEY_SLOTS as readonly string[]).includes(slot)) return fail('BAD_SETTINGS');
  await db.llmKeySettings.upsert({
    where: { id: 1 },
    create: { id: 1, primary: slot as KeySlot, updatedBy: who.sub },
    update: { primary: slot as KeySlot, updatedBy: who.sub, updatedAt: new Date() },
  });
  forgetPrimary();
  await logWork(db, { agentId: 'llm', kind: 'LLM_PRIMARY_SET', summary: `by=${access.role} primary=${slot}`, outcome: 'DONE' });
  return ok('LLM_PRIMARY_SET');
}
