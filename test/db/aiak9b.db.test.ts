import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { composeAndStore, readBriefing } from '@/lib/agents/briefing';
import { approvePlaybook, stopAgent } from '@/lib/agents/control';
import { decideCapProposal, kepalaTimWork, proposeActivations, proposeCaps, revertExpiredCaps } from '@/lib/agents/proposals';
import { RULE_FIX } from '@/lib/agents/reject-rules';
import { acceptSuggestion, ignoreSuggestion, selfSuggestion } from '@/lib/agents/suggest';
import { loadInbox } from '@/lib/approvals/inbox';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-AK9b on real Postgres, as the app's role: the stored briefing, the Kepala Tim's cap proposals (one open per agent, approved
// through the cap table with its event row, never touching a boss's lock, put back after the month), the playbook draft that
// switches an agent on (approved with the agent left off when its own boss locked it), and an agent's own suggestion. CI is the proof.
const RP = 1_000_000n; // micro-rupiah per rupiah
const ME = randomUUID();
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const boss = { read: true, manage: false, stop: false, role: 'MARKETING' };
const reader = { read: true, manage: false, stop: false, role: 'HR' };
const who = { sub: ME, role: 'DIREKTUR' };
// Wed 9 Dec 2026, 10.00 WIB: 22 days of the month still to come.
const T0 = new Date('2026-12-09T03:00:00Z');

describeDb('AI-AK9b: the briefing and the Kepala Tim proposals on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['team_briefings', 'cap_proposals', 'agent_suggestion_decisions', 'playbook_versions', 'agent_locks', 'kill_switches', 'kill_switch_events', 'llm_spend', 'agent_work_logs', 'agent_spend_cap_events', 'content_items', 'approval_escalations']) {
        await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      }
    });
    await app.agentSpendCap.updateMany({ data: { monthlyCapMicroIdr: 375_000n * RP } });
    await app.spendCap.update({ where: { scope: 'agent-team' }, data: { monthlyCapMicroIdr: 1_500_000n * RP } });
  });

  /** Konten has spent 300.000 so far this month, 100.000 of it in the last 7 days: at that pace the month ends past its 375.000 cap. */
  const spend = async (agent = 'konten') => {
    for (const [idr, at] of [[200_000n, '2026-12-01T03:00:00Z'], [100_000n, '2026-12-07T03:00:00Z']] as const) {
      await app.llmSpend.create({ data: { scope: 'llm', purpose: `agent:${agent}`, month: '2026-12', reservedMicroIdr: idr * RP, actualMicroIdr: idr * RP, status: 'SETTLED', createdAt: new Date(at), settledAt: new Date(at) } });
    }
  };
  /** Posts of the agent that a person sent back, each naming the rule. */
  const rejected = async (rules: string[]) => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const [i, rejectRule] of rules.entries()) {
        await tx.contentItem.create({ data: { scheduledOn: '2026-12-12', channel: 'INSTAGRAM', topic: 'LAYANAN_DEPOT', body: 'Buka pukul 07.00.', author: 'AGENT_TEMPLATE', decidedBy: ME, decidedAt: new Date('2026-12-01T03:00:00Z'), title: `p${i}`, status: 'REVISI', revisionNote: 'ganti', rejectRule } as never });
      }
    });
  };
  const onlyProposal = async () => (await app.capProposal.findMany())[0]!;

  it('stores one briefing per day, replaced by a second run, and reads it fresh then stale', async () => {
    await spend();
    const first = await composeAndStore(app, T0);
    expect(first).toMatchObject({ day: '2026-12-09', caps: 1 });
    const stored = await readBriefing(app, T0);
    expect(stored.state).toBe('fresh');
    if (stored.state === 'none') throw new Error('no briefing');
    expect(stored.body.decide?.map((d) => d.kind)).toContain('PLAFON_AGEN');
    expect(stored.body.agents).toEqual([]);
    expect(await app.teamBriefing.count()).toBe(1);
    const later = new Date('2026-12-09T05:00:00Z');
    expect(await composeAndStore(app, later)).toMatchObject({ caps: 0 }); // the open proposal is not made twice
    expect(await app.teamBriefing.count()).toBe(1);
    expect((await app.teamBriefing.findUnique({ where: { date: '2026-12-09' } }))?.composedAt).toEqual(later);
    expect((await readBriefing(app, new Date('2026-12-10T03:00:00Z'))).state).toBe('stale');
    expect(await app.agentWorkLog.count({ where: { agentId: 'kepala-tim', kind: 'BRIEFING' } })).toBe(2);
    await expect(app.$executeRawUnsafe(`INSERT INTO team_briefings (date, body) VALUES ('2026-12-1', '{}'::jsonb)`)).rejects.toThrow();
    await expect(app.$executeRawUnsafe(`INSERT INTO team_briefings (date, body) VALUES ('2026-12-10', '[]'::jsonb)`)).rejects.toThrow();
  });

  it('proposes a cap once per agent when the 7-day pace passes it, and holds that in the database', async () => {
    await spend();
    expect(await proposeCaps(app, T0)).toBe(1);
    expect(await proposeCaps(app, T0)).toBe(0);
    const p = await onlyProposal();
    // 300.000 + 100.000 / 7 * 22 = 614.286, up to the next 100.000 step.
    expect([p.agentId, p.month, p.capMicroIdr, p.previousCapMicroIdr, p.proposedBy]).toEqual(['konten', '2026-12', 700_000n * RP, 375_000n * RP, 'kepala-tim']);
    expect([p.spentMicroIdr, p.weekMicroIdr, p.projectedMicroIdr]).toEqual([300_000n * RP, 100_000n * RP, 614_286n * RP]);
    await expect(app.capProposal.create({ data: { agentId: 'konten', month: '2026-12', capMicroIdr: 800_000n * RP, previousCapMicroIdr: 375_000n * RP, spentMicroIdr: 0n, weekMicroIdr: 0n, projectedMicroIdr: 0n, proposedBy: 'kepala-tim' } })).rejects.toThrow(); // one open per agent
    await expect(app.capProposal.update({ where: { id: p.id }, data: { decidedAt: T0, approved: true } })).rejects.toThrow(); // a decision carries who
    await expect(app.capProposal.update({ where: { id: p.id }, data: { capMicroIdr: 300_000n * RP } })).rejects.toThrow(); // a raise, not a cut
    await expect(app.capProposal.update({ where: { id: p.id }, data: { revertedAt: T0 } })).rejects.toThrow(); // only an approved one is put back
    // A proposal that passes the team cap is not made: it could not be approved.
    await db.superuser.$executeRawUnsafe('ALTER TABLE cap_proposals DISABLE TRIGGER cap_proposals_guard');
    await db.superuser.$executeRawUnsafe('DELETE FROM cap_proposals');
    await db.superuser.$executeRawUnsafe('ALTER TABLE cap_proposals ENABLE TRIGGER cap_proposals_guard');
    await app.spendCap.update({ where: { scope: 'agent-team' }, data: { monthlyCapMicroIdr: 650_000n * RP } });
    expect(await proposeCaps(app, T0)).toBe(0);
  });

  it('approves a cap through the cap table with its event row, once, and never lifts a boss\'s lock', async () => {
    await spend();
    expect(await stopAgent(app, who, direksi, 'konten', 'dijeda untuk uji')).toEqual({ ok: true, done: 'STOPPED' });
    await proposeCaps(app, T0);
    const p = await onlyProposal();
    expect(await decideCapProposal(app, who, reader, p.id, true, T0)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await decideCapProposal(app, who, direksi, p.id, true, T0)).toEqual({ ok: true, done: 'PLAFON_APPROVED' });
    expect((await app.agentSpendCap.findUnique({ where: { agentId: 'konten' } }))?.monthlyCapMicroIdr).toBe(700_000n * RP);
    expect((await app.agentSpendCapEvent.findMany({ where: { agentId: 'konten' } })).map((e) => [e.monthlyCapMicroIdr, e.changedBy])).toEqual([[700_000n * RP, ME]]);
    expect(await app.agentLock.count({ where: { agentId: 'konten' } })).toBe(1);
    expect(await app.killSwitch.count({ where: { scope: 'agent:konten', engaged: true } })).toBe(1);
    expect(await decideCapProposal(app, who, direksi, p.id, true, T0)).toEqual({ ok: false, error: 'ALREADY_DONE' });
    expect(await decideCapProposal(app, who, direksi, p.id, false, T0)).toEqual({ ok: false, error: 'ALREADY_DONE' });
    expect(await decideCapProposal(app, who, direksi, randomUUID(), true, T0)).toEqual({ ok: false, error: 'NO_DRAFT' });
  });

  it('rejects a cap proposal and keeps it as history, and a new one may come after', async () => {
    await spend();
    await proposeCaps(app, T0);
    const p = await onlyProposal();
    expect(await decideCapProposal(app, who, direksi, p.id, false, T0)).toEqual({ ok: true, done: 'PLAFON_REJECTED' });
    expect((await app.agentSpendCap.findUnique({ where: { agentId: 'konten' } }))?.monthlyCapMicroIdr).toBe(375_000n * RP);
    expect(await app.agentSpendCapEvent.count()).toBe(0);
    expect(await proposeCaps(app, T0)).toBe(1);
    expect(await app.capProposal.count()).toBe(2);
  });

  it('leaves the proposal open when the team cap changed under it, so a refusal rolls everything back', async () => {
    await spend();
    await proposeCaps(app, T0);
    const p = await onlyProposal();
    await app.spendCap.update({ where: { scope: 'agent-team' }, data: { monthlyCapMicroIdr: 650_000n * RP } });
    expect(await decideCapProposal(app, who, direksi, p.id, true, T0)).toEqual({ ok: false, error: 'CAP_OVER_TEAM' });
    expect((await onlyProposal()).decidedAt).toBeNull();
    expect((await app.agentSpendCap.findUnique({ where: { agentId: 'konten' } }))?.monthlyCapMicroIdr).toBe(375_000n * RP);
  });

  it('puts an approved cap back after the month, unless a person set another since', async () => {
    await spend();
    await proposeCaps(app, T0);
    const p = await onlyProposal();
    await decideCapProposal(app, who, direksi, p.id, true, T0);
    expect(await revertExpiredCaps(app, new Date('2026-12-31T16:00:00Z'))).toBe(0); // 31 Dec 23.00 WIB is still December
    expect(await revertExpiredCaps(app, new Date('2027-01-01T03:00:00Z'))).toBe(1);
    expect((await app.agentSpendCap.findUnique({ where: { agentId: 'konten' } }))?.monthlyCapMicroIdr).toBe(375_000n * RP);
    expect((await app.agentSpendCapEvent.findMany({ orderBy: { changedAt: 'asc' } })).map((e) => e.monthlyCapMicroIdr)).toEqual([700_000n * RP, 375_000n * RP]);
    expect(await revertExpiredCaps(app, new Date('2027-01-02T03:00:00Z'))).toBe(0);
    // A second proposal whose cap a person changed afterwards is marked, not overwritten.
    await proposeCaps(app, T0);
    const q = (await app.capProposal.findMany({ where: { decidedAt: null } }))[0]!;
    await decideCapProposal(app, who, direksi, q.id, true, T0);
    await app.agentSpendCap.update({ where: { agentId: 'konten' }, data: { monthlyCapMicroIdr: 900_000n * RP } });
    expect(await revertExpiredCaps(app, new Date('2027-01-05T03:00:00Z'))).toBe(0);
    expect((await app.agentSpendCap.findUnique({ where: { agentId: 'konten' } }))?.monthlyCapMicroIdr).toBe(900_000n * RP);
    expect((await app.capProposal.findUnique({ where: { id: q.id } }))?.revertedAt).not.toBeNull();
  });

  it('proposes a playbook for a paused agent from the rule it was rejected for most, once, and holds its shape in the database', async () => {
    await stopAgent(app, who, direksi, 'konten', 'dijeda untuk uji');
    await rejected(['wording', 'wording', 'wording', 'numbers']);
    expect(await proposeActivations(app, T0)).toBe(1);
    expect(await proposeActivations(app, T0)).toBe(0); // a draft already waits
    const d = (await app.playbookVersion.findMany({ where: { agentId: 'konten' } }))[0]!;
    expect([d.version, d.body, d.activateOnApproval, d.proposedRule, d.proposedBy, d.approvedAt]).toEqual([1, RULE_FIX.wording, true, 'wording', 'kepala-tim', null]);
    const [open] = (await loadInbox(app, direksi, T0)).filter((i) => i.kind === 'PLAYBOOK');
    expect(open?.title).toBe('Nyalakan lagi agen Konten dengan aturan baru: Kata terlarang?');
    expect(open?.checks.find((c) => c.automatic)).toMatchObject({ result: 'pass' }); // Direksi stopped it, not its boss: the approval switches it on
    await expect(app.$executeRawUnsafe(`UPDATE playbook_versions SET activate_on_approval = false WHERE id = '${d.id}'`)).rejects.toThrow(); // immutable
    await expect(app.$executeRawUnsafe(`INSERT INTO playbook_versions (id, agent_id, version, body, created_by, activate_on_approval) VALUES (gen_random_uuid(), 'iklan', 1, 'x', gen_random_uuid(), true)`)).rejects.toThrow(); // no rule, no proposer
  });

  it('proposes nothing for a running agent, under 3 rejections of one rule, or when the playbook in force already says it', async () => {
    await rejected(['wording', 'wording', 'wording']);
    expect(await proposeActivations(app, T0)).toBe(0); // running
    await stopAgent(app, who, direksi, 'konten', 'dijeda untuk uji');
    await db.superuser.$executeRawUnsafe('DELETE FROM content_items');
    await rejected(['wording', 'wording', 'numbers', 'numbers']);
    expect(await proposeActivations(app, T0)).toBe(0);
    await db.superuser.$executeRawUnsafe('DELETE FROM content_items');
    await rejected(['wording', 'wording', 'wording']);
    await app.playbookVersion.create({ data: { agentId: 'konten', version: 1, body: `Aturan.\n${RULE_FIX.wording}`, createdBy: ME, approvedBy: ME, approvedAt: T0 } });
    expect(await proposeActivations(app, T0)).toBe(0);
  });

  it('approving that playbook switches the agent on and takes the stopper\'s lock with it, or leaves it off with the playbook in force when its boss locked it', async () => {
    // Stopped by Direksi, who is not Konten's boss: every stop by a person leaves a lock, and this one the approver may lift, as with the switch.
    await stopAgent(app, who, direksi, 'konten', 'dijeda untuk uji');
    expect(await app.agentLock.count({ where: { agentId: 'konten' } })).toBe(1);
    await rejected(['wording', 'wording', 'wording']);
    await proposeActivations(app, T0);
    expect(await approvePlaybook(app, who, direksi, 'konten', 1)).toEqual({ ok: true, done: 'PLAYBOOK_APPROVED_ON' });
    expect(await app.killSwitch.count({ where: { scope: 'agent:konten', engaged: true } })).toBe(0);
    expect(await app.agentLock.count({ where: { agentId: 'konten' } })).toBe(0);
    expect(await app.agentWorkLog.count({ where: { agentId: 'konten', kind: 'STARTED' } })).toBe(1);
    // Stopped by its boss (Pemasaran): approved, in force, and the agent stays off with the boss's lock.
    await stopAgent(app, { sub: ME, role: 'MARKETING' }, boss, 'konten', 'dihentikan atasan');
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.$executeRawUnsafe('DELETE FROM playbook_versions');
    });
    await proposeActivations(app, T0);
    const [open] = (await loadInbox(app, direksi, T0)).filter((i) => i.kind === 'PLAYBOOK');
    expect(open?.checks.find((c) => c.automatic)).toMatchObject({ result: 'fail' }); // its boss's lock is on it
    expect(await approvePlaybook(app, who, direksi, 'konten', 1)).toEqual({ ok: true, done: 'PLAYBOOK_APPROVED_OFF' });
    expect((await app.playbookVersion.findFirst({ where: { agentId: 'konten', version: 1 } }))?.approvedAt).not.toBeNull();
    expect(await app.killSwitch.count({ where: { scope: 'agent:konten', engaged: true } })).toBe(1);
    expect(await app.agentLock.findUnique({ where: { agentId: 'konten' } })).toMatchObject({ lockedByRole: 'MARKETING' });
    expect(await app.agentWorkLog.count({ where: { agentId: 'konten', kind: 'STARTED' } })).toBe(1); // no second start
  });

  it('suggests the rule seen most (3 or more), turns "Terima" into a plain playbook draft, and does not suggest it again', async () => {
    await rejected(['numbers', 'numbers', 'numbers', 'wording']);
    expect(await selfSuggestion(app, 'konten', T0)).toMatchObject({ rule: 'numbers', n: 3, of: 4, text: RULE_FIX.numbers });
    expect(await acceptSuggestion(app, who, reader, 'konten', 'numbers', T0)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await acceptSuggestion(app, who, boss, 'konten', 'wording', T0)).toEqual({ ok: false, error: 'ALREADY_DONE' }); // not the one shown
    expect(await acceptSuggestion(app, who, boss, 'konten', 'numbers', T0)).toEqual({ ok: true, done: 'SUGGESTION_ACCEPTED' });
    const d = (await app.playbookVersion.findMany({ where: { agentId: 'konten' } }))[0]!;
    expect([d.version, d.body, d.activateOnApproval, d.approvedAt, d.createdBy]).toEqual([1, RULE_FIX.numbers, false, null, ME]); // an ordinary draft: nothing switches on
    expect(await selfSuggestion(app, 'konten', T0)).toBeNull();
    expect(await acceptSuggestion(app, who, direksi, 'konten', 'numbers', T0)).toEqual({ ok: false, error: 'ALREADY_DONE' });
    expect(await app.playbookVersion.count()).toBe(1);
    expect((await loadInbox(app, direksi, T0)).filter((i) => i.kind === 'PLAYBOOK').map((i) => i.title)).toEqual(['Playbook Konten, versi 1']);
  });

  it('ignores a suggestion only with a note, keeps who and why, and holds that in the database', async () => {
    await rejected(['numbers', 'numbers', 'numbers']);
    expect(await ignoreSuggestion(app, who, direksi, 'konten', 'numbers', '   ', T0)).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await ignoreSuggestion(app, who, direksi, 'konten', 'numbers', 'x'.repeat(301), T0)).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await ignoreSuggestion(app, who, direksi, 'konten', 'numbers', 'hubungi 0812 3456 7890', T0)).toEqual({ ok: false, error: 'BAD_TEXT' });
    expect(await ignoreSuggestion(app, who, direksi, 'konten', 'numbers', 'angkanya sudah diperbaiki di prospektus', T0)).toEqual({ ok: true, done: 'SUGGESTION_IGNORED' });
    const row = (await app.agentSuggestionDecision.findMany())[0]!;
    expect([row.agentId, row.ruleCode, row.decision, row.note, row.decidedBy]).toEqual(['konten', 'numbers', 'IGNORED', 'angkanya sudah diperbaiki di prospektus', ME]);
    expect(await selfSuggestion(app, 'konten', T0)).toBeNull();
    expect(await app.playbookVersion.count()).toBe(0);
    await expect(app.agentSuggestionDecision.create({ data: { agentId: 'konten', ruleCode: 'wording', decision: 'IGNORED', decidedBy: ME } })).rejects.toThrow(); // no note
    await expect(app.agentSuggestionDecision.create({ data: { agentId: 'konten', ruleCode: 'wording', decision: 'MAYBE', note: 'x', decidedBy: ME } })).rejects.toThrow();
  });

  it('escalates an overdue cap proposal like any other item, to Direksi, once', async () => {
    await spend();
    await proposeCaps(app, T0);
    const { escalateOverdue } = await import('@/lib/approvals/inbox');
    expect(await escalateOverdue(app, new Date('2026-12-11T03:00:00Z'))).toEqual({ escalated: 1 });
    expect(await escalateOverdue(app, new Date('2026-12-11T04:00:00Z'))).toEqual({ escalated: 0 });
    expect((await app.approvalEscalation.findMany()).map((e) => [e.kind, e.escalatedTo])).toEqual([['PLAFON_AGEN', 'DIREKTUR']]);
  });

  const approveRaise = async (cap: bigint, previous: bigint, at = T0) => {
    const p = await app.capProposal.create({ data: { agentId: 'konten', month: '2026-12', capMicroIdr: cap, previousCapMicroIdr: previous, spentMicroIdr: 1n, weekMicroIdr: 1n, projectedMicroIdr: 1n, proposedBy: 'kepala-tim', proposedAt: at } });
    expect(await decideCapProposal(app, who, direksi, p.id, true, at)).toEqual({ ok: true, done: 'PLAFON_APPROVED' });
    return p;
  };

  it('allows one raise per agent per month, and a month-end revert of two raises returns the cap to the original', async () => {
    await spend();
    await proposeCaps(app, T0);
    const first = await onlyProposal();
    await decideCapProposal(app, who, direksi, first.id, true, T0);
    expect(await proposeCaps(app, T0)).toBe(0); // approved and not put back yet: no second raise this month
    // Two approvals in one month (the second made by hand, as an older run could have): 375.000 -> 700.000 -> 900.000.
    await approveRaise(900_000n * RP, 700_000n * RP, new Date('2026-12-10T03:00:00Z'));
    expect((await app.agentSpendCap.findUnique({ where: { agentId: 'konten' } }))?.monthlyCapMicroIdr).toBe(900_000n * RP);
    expect(await revertExpiredCaps(app, new Date('2027-01-01T03:00:00Z'))).toBe(1);
    expect((await app.agentSpendCap.findUnique({ where: { agentId: 'konten' } }))?.monthlyCapMicroIdr).toBe(375_000n * RP);
    expect((await app.capProposal.findMany()).every((p) => p.revertedAt !== null)).toBe(true);
    expect(await revertExpiredCaps(app, new Date('2027-01-02T03:00:00Z'))).toBe(0);
    expect(await proposeCaps(app, new Date('2027-01-09T03:00:00Z'))).toBe(0); // nothing spent in January yet
  });

  it('refuses a proposal of a past month, and the Kepala Tim closes it as expired so a new one can come', async () => {
    // Made in November, as a November proposal is: left to the database clock it would sort after December's, made at T0.
    await app.capProposal.create({ data: { agentId: 'konten', month: '2026-11', capMicroIdr: 500_000n * RP, previousCapMicroIdr: 375_000n * RP, spentMicroIdr: 1n, weekMicroIdr: 1n, projectedMicroIdr: 1n, proposedBy: 'kepala-tim', proposedAt: new Date('2026-11-20T03:00:00Z') } });
    const old = await onlyProposal();
    expect(await decideCapProposal(app, who, direksi, old.id, true, T0)).toEqual({ ok: false, error: 'EXPIRED' });
    expect((await app.agentSpendCap.findUnique({ where: { agentId: 'konten' } }))?.monthlyCapMicroIdr).toBe(375_000n * RP);
    await spend();
    expect(await proposeCaps(app, T0)).toBe(0); // the open one of November still blocks, through the one-open index
    expect(await kepalaTimWork(app, T0)).toMatchObject({ caps: 1 });
    const rows = await app.capProposal.findMany({ orderBy: { proposedAt: 'asc' } });
    expect(rows.map((r) => [r.month, r.approved])).toEqual([['2026-11', false], ['2026-12', null]]);
    expect(rows[0]).toMatchObject({ decidedBy: '00000000-0000-4000-8000-000000000032' });
    expect(await app.agentWorkLog.count({ where: { agentId: 'konten', kind: 'CAP_PROPOSAL_EXPIRED' } })).toBe(1);
  });

  it('leaves two concurrent runs with exactly one open proposal and one briefing', async () => {
    await spend();
    await Promise.all([proposeCaps(app, T0), proposeCaps(app, T0)]);
    expect(await app.capProposal.count({ where: { decidedAt: null } })).toBe(1);
    await Promise.all([composeAndStore(app, T0), composeAndStore(app, T0)]);
    expect(await app.capProposal.count({ where: { decidedAt: null } })).toBe(1);
    expect(await app.teamBriefing.count()).toBe(1);
  });

  it('keeps decisions as records: a decided or reverted proposal is not rewritten, nothing is deleted, a suggestion decision is append only', async () => {
    await spend();
    await proposeCaps(app, T0);
    const p = await onlyProposal();
    await expect(app.$executeRawUnsafe(`UPDATE cap_proposals SET proposed_by = 'x' WHERE id = '${p.id}'`)).rejects.toThrow();
    await decideCapProposal(app, who, direksi, p.id, true, T0);
    for (const set of ["approved = false", "decided_by = gen_random_uuid()", "decided_at = now()", "approved = NULL, decided_at = NULL, decided_by = NULL", "cap_micro_idr = cap_micro_idr + 1"]) {
      await expect(app.$executeRawUnsafe(`UPDATE cap_proposals SET ${set} WHERE id = '${p.id}'`), set).rejects.toThrow();
    }
    await expect(app.$executeRawUnsafe(`DELETE FROM cap_proposals WHERE id = '${p.id}'`)).rejects.toThrow();
    await revertExpiredCaps(app, new Date('2027-01-01T03:00:00Z'));
    await expect(app.$executeRawUnsafe(`UPDATE cap_proposals SET reverted_at = NULL WHERE id = '${p.id}'`)).rejects.toThrow();
    await expect(app.$executeRawUnsafe(`UPDATE cap_proposals SET reverted_at = now() WHERE id = '${p.id}'`)).rejects.toThrow();
    await rejected(['numbers', 'numbers', 'numbers']);
    await ignoreSuggestion(app, who, direksi, 'konten', 'numbers', 'sudah diperbaiki', T0);
    await expect(app.$executeRawUnsafe(`UPDATE agent_suggestion_decisions SET note = 'lain'`)).rejects.toThrow();
    await expect(app.$executeRawUnsafe(`DELETE FROM agent_suggestion_decisions`)).rejects.toThrow();
    await expect(app.$executeRawUnsafe(`TRUNCATE agent_suggestion_decisions`)).rejects.toThrow();
  });

  it('refuses to change the switch-on mark of a draft, before or after it is approved', async () => {
    await stopAgent(app, who, direksi, 'konten', 'dijeda untuk uji');
    await rejected(['wording', 'wording', 'wording']);
    await proposeActivations(app, T0);
    const d = (await app.playbookVersion.findMany({ where: { agentId: 'konten' } }))[0]!;
    const bad = (set: string) => expect(app.$executeRawUnsafe(`UPDATE playbook_versions SET ${set} WHERE id = '${d.id}'`), set).rejects.toThrow();
    for (const set of ['activate_on_approval = false', "proposed_rule = 'numbers'", "proposed_by = 'orang'"]) await bad(set);
    await approvePlaybook(app, who, direksi, 'konten', 1);
    for (const set of ['activate_on_approval = false', "proposed_rule = 'numbers'", "proposed_by = 'orang'", 'approved_by = gen_random_uuid()']) await bad(set);
  });

  it('never removes a boss\'s lock when approving: one made at the same moment is kept and the agent stays off', async () => {
    await stopAgent(app, who, direksi, 'konten', 'dijeda untuk uji');
    await rejected(['wording', 'wording', 'wording']);
    await proposeActivations(app, T0);
    // The boss stops it again while the approval runs: whichever lands first, the lock stands and the switch is on.
    await Promise.all([stopAgent(app, { sub: ME, role: 'MARKETING' }, boss, 'konten', 'dihentikan atasan'), approvePlaybook(app, who, direksi, 'konten', 1)]);
    expect(await app.agentLock.findUnique({ where: { agentId: 'konten' } })).toMatchObject({ lockedByRole: 'MARKETING' });
    expect(await app.killSwitch.count({ where: { scope: 'agent:konten', engaged: true } })).toBe(1);
    expect((await app.playbookVersion.findFirst({ where: { agentId: 'konten' } }))?.approvedAt).not.toBeNull();
  });

  it('refuses "Terima" while any playbook draft of the agent waits, and leaves it alone', async () => {
    await stopAgent(app, who, direksi, 'konten', 'dijeda untuk uji');
    await rejected(['wording', 'wording', 'wording']);
    await proposeActivations(app, T0);
    expect(await acceptSuggestion(app, who, direksi, 'konten', 'wording', T0)).toEqual({ ok: false, error: 'DRAFT_WAITING' });
    expect(await app.playbookVersion.count({ where: { agentId: 'konten' } })).toBe(1);
    expect(await app.agentSuggestionDecision.count()).toBe(0);
    await app.agentLock.deleteMany({ where: { agentId: 'konten' } });
    await approvePlaybook(app, who, direksi, 'konten', 1);
    // The draft is decided: the suggestion (the playbook in force already holds its sentence, so its own rule is the next one to count) may be taken.
    await db.superuser.$executeRawUnsafe('DELETE FROM content_items');
    await rejected(['numbers', 'numbers', 'numbers']);
    expect(await acceptSuggestion(app, who, direksi, 'konten', 'numbers', T0)).toEqual({ ok: true, done: 'SUGGESTION_ACCEPTED' });
  });
});
