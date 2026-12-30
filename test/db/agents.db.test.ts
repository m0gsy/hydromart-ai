import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { actOnFlag, actOnOpsFlag, approvePlaybook, approveTarget, draftPlaybook, rejectTarget, setAgentCap, startAgent, stopAgent, stopAll } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { loadTeam } from '@/lib/agents/registry';
import { scanFinance } from '@/lib/agents/finance/scan';
import { noticeCapsReached, proposeWeeklyTargets } from '@/lib/agents/team';
import { isSwitchedOff, reserveLlmSpend } from '@/lib/llm-guard';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-29 / AI-31 on real Postgres, as the app's role: the seed, the per-agent and team caps in the
// guard, the switches and locks, immutable playbooks, the append-only log, the notices and the scan.
const RP = 1_000_000n;
const ME = randomUUID();
const who = { sub: ME, role: 'DIREKTUR' };
const acc = (role: string, over: Partial<TeamAccess> = {}): TeamAccess => ({ read: true, manage: false, stop: false, role, ...over });
const DIREKSI = acc('DIREKTUR', { manage: true, stop: true });
const SUPER = acc('SUPER_ADMIN', { manage: true, stop: true });
const HQ = acc('HEAD_OFFICE', { stop: true });
const FINANCE = acc('FINANCE');
const NOW = new Date('2026-11-27T01:00:00Z');

describeDb('AI-29 and AI-31: the agent team on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The app's role may not delete from the append-only tables (hd_events, the logs, the playbook
    // versions) and their triggers refuse every role, so a test starts clean through the superuser
    // with triggers off for this transaction only. The grants and triggers themselves are untouched:
    // the tests below that prove them run as the app and owner roles.
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['llm_spend', 'kill_switches', 'kill_switch_events', 'agent_locks', 'hd_events', 'finance_flags', 'ops_flags', 'weekly_targets', 'playbook_versions', 'agent_work_logs', 'agent_spend_cap_events']) {
        await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      }
    });
    await app.spendCap.deleteMany({ where: { scope: 'llm' } });
    await app.spendCap.create({ data: { scope: 'llm', monthlyCapMicroIdr: 1_000_000n * RP, changedBy: ME } });
    await app.agentSpendCap.updateMany({ data: { monthlyCapMicroIdr: 375_000n * RP } });
    await app.spendCap.update({ where: { scope: 'agent-team' }, data: { monthlyCapMicroIdr: 1_500_000n * RP } });
  });

  it('seeds the fifteen agents (the twelve of the Plan, Reputasi and the two assist agents of AI-19/27), all built, and a cap for each that calls a model', async () => {
    const agents = await app.agent.findMany({ orderBy: { sortOrder: 'asc' } });
    expect(agents).toHaveLength(15);
    expect(agents.filter((a) => a.build !== 'BUILT')).toEqual([]);
    expect((await app.agentSpendCap.findMany()).map((c) => c.monthlyCapMicroIdr)).toEqual(Array(7).fill(375_000n * RP)); // the beforeEach resets every cap (Iklan's seed is held in ai30c-ads.db.test.ts, the two assist agents' Rp300.000 in ai19b-assist.db.test.ts)
    expect((await app.spendCap.findUnique({ where: { scope: 'agent-team' } }))?.monthlyCapMicroIdr).toBe(1_500_000n * RP);
  });

  it('gives every agent a boss role that holds aiTeamRead at hydromart-digital', async () => {
    const roles = new Set((await app.agent.findMany()).map((a) => a.bossRole));
    for (const role of roles) expect(['DIREKTUR', 'HEAD_OFFICE', 'FINANCE', 'MARKETING'], role).toContain(role);
  });

  describe('the guard', () => {
    const reserve = (purpose: string, idr: bigint) => reserveLlmSpend(app, { purpose, estimateMicroIdr: idr * RP, now: NOW });

    it('refuses a call past the agent cap, exactly at the line, and lets another agent through', async () => {
      expect(await reserve('agent:keuangan', 375_000n)).toMatchObject({ ok: true });
      expect(await reserve('agent:keuangan', 1n)).toEqual({ ok: false, refusal: 'CAPPED_AGENT' });
      expect(await reserve('agent:kepala-tim', 1n)).toMatchObject({ ok: true });
    });

    it('refuses a call past the team cap although the agent is inside its own', async () => {
      await app.spendCap.update({ where: { scope: 'agent-team' }, data: { monthlyCapMicroIdr: 400_000n * RP } });
      expect(await reserve('agent:keuangan', 300_000n)).toMatchObject({ ok: true });
      expect(await reserve('agent:kepala-tim', 100_001n)).toEqual({ ok: false, refusal: 'CAPPED_AGENT' });
    });

    it('does not count Tanya AI against the team, and an agent with no cap of its own is held by the global cap only', async () => {
      expect(await reserve('ask', 1_000_000n)).toMatchObject({ ok: true });
      await app.llmSpend.deleteMany();
      expect(await reserve('agent:sales-weekly', 500_000n)).toMatchObject({ ok: true });
      expect(await reserve('agent:sales-weekly', 500_001n)).toEqual({ ok: false, refusal: 'CAPPED' });
    });
  });

  describe('the switches', () => {
    it('stops one agent through its own switch, with a lock, a log line and a notice, and starts it again', async () => {
      expect(await stopAgent(app, who, DIREKSI, 'keuangan', 'periksa dulu')).toEqual({ ok: true, done: 'STOPPED' });
      expect(await isSwitchedOff(app, 'agent:keuangan')).toBe(true);
      expect(await isSwitchedOff(app, 'agent:kepala-tim')).toBe(false);
      expect(await app.agentLock.findUnique({ where: { agentId: 'keuangan' } })).toMatchObject({ lockedByRole: 'DIREKTUR', lockedBy: ME });
      expect(await app.killSwitchEvent.count({ where: { scope: 'agent:keuangan' } })).toBe(1);
      expect(await app.hdEvent.findMany()).toMatchObject([{ event: 'ai.agent_notice', data: { kind: 'STOPPED', agentId: 'keuangan' } }]);
      expect(await startAgent(app, who, DIREKSI, 'keuangan', 'sudah dicek')).toEqual({ ok: true, done: 'STARTED' });
      expect(await isSwitchedOff(app, 'agent:keuangan')).toBe(false);
      expect(await app.agentLock.count()).toBe(0);
    });

    it('needs a reason, and refuses a role that may not stop', async () => {
      expect(await stopAgent(app, who, DIREKSI, 'keuangan', '  ')).toEqual({ ok: false, error: 'REASON_REQUIRED' });
      expect(await stopAgent(app, who, acc('MARKETING'), 'keuangan', 'x')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
      expect(await stopAgent(app, who, DIREKSI, 'tidak-ada', 'x')).toEqual({ ok: false, error: 'NO_AGENT' });
    });

    it('lets HQ stop but not start, and a boss lock be undone only by the boss or Direksi', async () => {
      expect(await stopAgent(app, who, HQ, 'keuangan', 'darurat')).toMatchObject({ ok: true });
      expect(await startAgent(app, who, HQ, 'keuangan', 'x')).toMatchObject({ ok: false });
      expect(await startAgent(app, who, SUPER, 'keuangan', 'aman')).toMatchObject({ ok: true });
      expect(await stopAgent(app, who, FINANCE, 'keuangan', 'ada selisih')).toMatchObject({ ok: true });
      expect(await startAgent(app, who, SUPER, 'keuangan', 'x')).toEqual({ ok: false, error: 'LOCKED' });
      expect(await startAgent(app, who, DIREKSI, 'keuangan', 'sudah beres')).toMatchObject({ ok: true });
    });

    it('stops every agent on its own switch and leaves scope all, so Tanya AI keeps running', async () => {
      expect(await stopAll(app, who, DIREKSI, 'darurat')).toEqual({ ok: true, done: 'STOPPED_ALL' });
      expect(await app.killSwitch.count({ where: { scope: 'all' } })).toBe(0);
      expect(await app.killSwitch.count({ where: { engaged: true, scope: { startsWith: 'agent:' } } })).toBe(15);
      expect(await isSwitchedOff(app, 'ask')).toBe(false);
      expect(await isSwitchedOff(app, 'agent:keuangan')).toBe(true);
      expect(await app.hdEvent.findMany()).toMatchObject([{ data: { kind: 'STOPPED_ALL' } }]);
      // Direksi is Kepala Tim's boss, so the stop there is a boss lock; Keuangan's boss is FINANCE.
      // Built but switched off by their feature switch (Iklan, the two assist agents) show DIBANGUN_MATI, not the stop.
      const built = (await loadTeam(app, NOW, {})).rows.filter((r) => r.chip !== 'BELUM_DIBANGUN' && r.chip !== 'DIBANGUN_MATI');
      expect(Object.fromEntries(built.map((r) => [r.id, r.chip]))).toEqual({ 'kepala-tim': 'DIKUNCI_ATASAN', keuangan: 'DIHENTIKAN', 'riset-pasar': 'DIHENTIKAN', konten: 'DIHENTIKAN' });
    });
  });

  describe('caps, playbooks, targets and the log', () => {
    it('changes a cap only for a manager, keeps the change, and keeps an agent under the team cap', async () => {
      expect(await setAgentCap(app, who, HQ, 'keuangan', '100000')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
      expect(await setAgentCap(app, who, DIREKSI, 'keuangan', '2000000')).toEqual({ ok: false, error: 'CAP_OVER_TEAM' });
      expect(await setAgentCap(app, who, DIREKSI, 'keuangan', '100000')).toEqual({ ok: true, done: 'CAP_SET' });
      expect((await app.agentSpendCap.findUnique({ where: { agentId: 'keuangan' } }))?.monthlyCapMicroIdr).toBe(100_000n * RP);
      expect(await app.agentSpendCapEvent.count({ where: { agentId: 'keuangan' } })).toBe(1);
    });

    it('keeps the approved playbook in force while a draft waits, and never rewrites a version', async () => {
      expect(await draftPlaybook(app, who, DIREKSI, 'keuangan', 'Versi satu.')).toMatchObject({ ok: true });
      expect(await approvePlaybook(app, who, DIREKSI, 'keuangan', 1)).toMatchObject({ ok: true });
      expect(await draftPlaybook(app, who, DIREKSI, 'keuangan', 'Versi dua.')).toMatchObject({ ok: true });
      const versions = await app.playbookVersion.findMany({ where: { agentId: 'keuangan' }, orderBy: { version: 'asc' } });
      expect(versions.map((v) => [v.version, v.approvedAt !== null])).toEqual([[1, true], [2, false]]);
      expect(await approvePlaybook(app, who, DIREKSI, 'keuangan', 1)).toEqual({ ok: false, error: 'ALREADY_DONE' });
      expect(await approvePlaybook(app, who, FINANCE, 'keuangan', 2)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
      await expect(app.playbookVersion.update({ where: { id: versions[0]!.id }, data: { body: 'diubah' } })).rejects.toThrow();
      await expect(app.playbookVersion.update({ where: { id: versions[1]!.id }, data: { body: 'diubah' } })).rejects.toThrow();
      await expect(app.playbookVersion.delete({ where: { id: versions[1]!.id } })).rejects.toThrow();
      expect(await draftPlaybook(app, who, DIREKSI, 'keuangan', `calon ${'inves' + 'tor'}`)).toEqual({ ok: false, error: 'BAD_TEXT' });
    });

    it('keeps the work log append only', async () => {
      await stopAgent(app, who, DIREKSI, 'keuangan', 'x');
      const line = (await app.agentWorkLog.findMany())[0]!;
      await expect(app.agentWorkLog.update({ where: { id: line.id }, data: { summary: 'diubah' } })).rejects.toThrow();
      await expect(app.agentWorkLog.delete({ where: { id: line.id } })).rejects.toThrow();
    });

    it('sets the targets of a Monday once, in force by themselves, and only a manager may reject one', async () => {
      // Iklan (ADS_ENABLED) and the two assist agents (ASSIST_ENABLED + ASSIST_NOTICE_OK) are built but off while their switch is blank: no target for them; with the switch on each gets one.
      expect(await proposeWeeklyTargets(app, '2026-11-23')).toEqual({ proposed: 4 });
      process.env.ADS_ENABLED = 'true';
      process.env.ASSIST_ENABLED = 'true';
      process.env.ASSIST_NOTICE_OK = 'true';
      try {
        expect(await proposeWeeklyTargets(app, '2026-11-30')).toEqual({ proposed: 7 });
      } finally {
        delete process.env.ADS_ENABLED;
        delete process.env.ASSIST_ENABLED;
        delete process.env.ASSIST_NOTICE_OK;
      }
      expect(await proposeWeeklyTargets(app, '2026-11-23')).toEqual({ proposed: 0 });
      const t = (await app.weeklyTarget.findMany())[0]!;
      expect([t.approvedAt instanceof Date, t.approvedBy]).toEqual([true, null]);
      expect(await approveTarget(app, who, DIREKSI, t.id)).toEqual({ ok: false, error: 'ALREADY_DONE' });
      expect(await rejectTarget(app, who, HQ, t.id, 'terlalu tinggi')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
      expect(await rejectTarget(app, who, DIREKSI, t.id, 'terlalu tinggi')).toEqual({ ok: true, done: 'TARGET_REJECTED' });
    });
  });

  describe('the flags of the agents that check the depots', () => {
    const flag = { agentId: 'stok-depot', rule: 'STOCK_OUT', depotId: ME, period: '2026-12-28', severity: 'HIGH' };

    it('raises a flag once per rule, depot and period, a missing depot counting as one', async () => {
      const none = { ...flag, agentId: 'kepatuhan', rule: 'PERMITS_MISSING', depotId: null, depots: 23, period: '2026-12' };
      expect(await app.opsFlag.createMany({ data: [flag, none], skipDuplicates: true })).toEqual({ count: 2 });
      expect(await app.opsFlag.createMany({ data: [flag, none, { ...flag, period: '2027-01-04' }], skipDuplicates: true })).toEqual({ count: 1 });
    });

    it.each([
      ['an agent that has no such flags', { agentId: 'keuangan' }],
      ['a rule with a sentence in it', { rule: 'stok galon habis' }],
      ['a period that is not a day or a month', { period: 'minggu ini' }],
      ['a severity of its own', { severity: 'LOW' }],
    ])('refuses %s', async (_n, over) => {
      await expect(app.opsFlag.create({ data: { ...flag, ...over } })).rejects.toThrow();
    });

    it("is closed by the agent's boss or a manager, once", async () => {
      const { id } = await app.opsFlag.create({ data: flag });
      expect(await actOnOpsFlag(app, who, HQ, id, 'ACKNOWLEDGED')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
      expect(await actOnOpsFlag(app, who, FINANCE, id, 'ACKNOWLEDGED')).toEqual({ ok: true, done: 'FLAG_ACKNOWLEDGED' });
      expect(await actOnOpsFlag(app, who, DIREKSI, id, 'DISMISSED')).toEqual({ ok: false, error: 'ALREADY_DONE' });
      expect(await actOnOpsFlag(app, who, DIREKSI, 'bukan-id', 'DISMISSED')).toEqual({ ok: false, error: 'NO_DRAFT' });
      expect(await app.opsFlag.findUnique({ where: { id } })).toMatchObject({ status: 'ACKNOWLEDGED', actedBy: ME });
    });
  });

  describe('cap notices and the Keuangan scan', () => {
    it('tells once a month that an agent reached its cap', async () => {
      await app.llmSpend.create({ data: { scope: 'llm', purpose: 'agent:keuangan', month: '2026-11', reservedMicroIdr: 375_000n * RP, status: 'SETTLED', actualMicroIdr: 375_000n * RP } });
      expect(await noticeCapsReached(app, NOW)).toEqual({ reached: ['keuangan'] });
      expect(await noticeCapsReached(app, NOW)).toEqual({ reached: [] });
      expect(await app.hdEvent.count({ where: { eventId: 'ai-agent-notice:cap:keuangan:2026-11' } })).toBe(1);
    });

    it('scans with a fake read API, raises a flag once, and lets a person close it', async () => {
      const short = new Set(['2026-11-20', '2026-11-22', '2026-11-25']);
      const D1 = '00000000-0000-4000-8000-0000000000d1';
      const D2 = '00000000-0000-4000-8000-0000000000d2';
      const answer = (rows: { depotId: string; value: unknown }[]) => ({
        kind: 'ok' as const,
        data: { metricId: 'M', period: { unit: 'day', from: 'a', to: 'a' }, scope: { depotIds: [D1, D2], legalEntityIds: [] }, value: { total: 0, byDepot: rows }, status: 'ok' as const, unit: 'Rp', asOf: NOW.toISOString() },
      });
      const reader = {
        answer: async (_p: string, p: Record<string, string>) =>
          p.metric === 'U-04'
            ? answer([{ depotId: D1, value: { shortfallIdr: short.has(p.date!) ? 10_000 : 0 } }, { depotId: D2, value: { shortfallIdr: 0 } }])
            : p.metric === 'U-05'
              ? answer([{ depotId: D1, value: { shiftVariance: { shifts: 0, shortfallIdr: 0, surplusIdr: 0 } } }])
              : answer([{ depotId: D1, value: { byAge: {} } }]),
      };
      expect(await scanFinance(app, reader as never, NOW)).toMatchObject({ created: 1 });
      expect(await scanFinance(app, reader as never, NOW)).toMatchObject({ created: 0 });
      expect(await app.hdEvent.count({ where: { eventId: 'ai-agent-notice:flag:keuangan:2026-11-27' } })).toBe(1);
      const flag = (await app.financeFlag.findMany())[0]!;
      expect(flag).toMatchObject({ rule: 'REPEATED_SHORTFALL', status: 'OPEN', depotId: D1, detail: {} });
      expect(await actOnFlag(app, who, acc('MARKETING'), flag.id, 'DISMISSED')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
      expect(await actOnFlag(app, who, FINANCE, flag.id, 'ACKNOWLEDGED')).toEqual({ ok: true, done: 'FLAG_ACKNOWLEDGED' });
      expect(await actOnFlag(app, who, DIREKSI, flag.id, 'DISMISSED')).toEqual({ ok: false, error: 'ALREADY_DONE' });
      expect((await app.financeFlag.findUnique({ where: { id: flag.id } }))?.actedBy).toBe(ME);
    });
  });

  describe('review fixes', () => {
    const D1 = '00000000-0000-4000-8000-0000000000d1';
    const split = (rows: { depotId: string; value: unknown }[]) => ({
      kind: 'ok' as const,
      data: { metricId: 'M', period: { unit: 'day', from: 'a', to: 'a' }, scope: { depotIds: [D1], legalEntityIds: [] }, value: { total: 0, byDepot: rows }, status: 'ok' as const, unit: 'Rp', asOf: NOW.toISOString() },
    });
    const short = new Set(['2026-11-20', '2026-11-22', '2026-11-25']);
    const reader = {
      answer: async (_p: string, p: Record<string, string>) =>
        p.metric === 'U-04'
          ? split([{ depotId: D1, value: { shortfallIdr: short.has(p.date!) ? 10_000 : 0 } }])
          : p.metric === 'U-05'
            ? split([{ depotId: D1, value: { shiftVariance: { shortfallIdr: 0 } } }])
            : split([{ depotId: D1, value: { byAge: {} } }]),
    };

    it('keeps a lock the boss put on: SUPER_ADMIN stopping again does not take it, and cannot start the agent', async () => {
      expect(await stopAgent(app, who, FINANCE, 'keuangan', 'ada selisih')).toMatchObject({ ok: true });
      expect(await stopAgent(app, who, SUPER, 'keuangan', 'ikut menghentikan')).toMatchObject({ ok: true });
      expect((await app.agentLock.findUnique({ where: { agentId: 'keuangan' } }))?.lockedByRole).toBe('FINANCE');
      expect(await startAgent(app, who, SUPER, 'keuangan', 'nyalakan')).toEqual({ ok: false, error: 'LOCKED' });
      expect(await isSwitchedOff(app, 'agent:keuangan')).toBe(true);
      expect(await startAgent(app, who, FINANCE, 'keuangan', 'sudah dicek')).toMatchObject({ ok: true });
    });

    it('keeps the boss lock when the boss and SUPER_ADMIN stop the agent at the same moment', async () => {
      for (let i = 0; i < 5; i++) {
        await app.agentLock.deleteMany();
        await Promise.all([stopAgent(app, who, SUPER, 'keuangan', 'bersamaan'), stopAgent(app, who, FINANCE, 'keuangan', 'bersamaan')]);
        expect((await app.agentLock.findUnique({ where: { agentId: 'keuangan' } }))?.lockedByRole, `round ${i}`).toBe('FINANCE');
        await startAgent(app, who, DIREKSI, 'keuangan', 'ulang');
      }
    });

    it('keeps the boss lock when Direksi starts the agent while the boss stops it', async () => {
      for (let i = 0; i < 5; i++) {
        await app.agentLock.deleteMany();
        await stopAgent(app, who, DIREKSI, 'keuangan', 'dulu');
        await Promise.all([startAgent(app, who, DIREKSI, 'keuangan', 'nyalakan'), stopAgent(app, who, FINANCE, 'keuangan', 'ada selisih')]);
        const lock = await app.agentLock.findUnique({ where: { agentId: 'keuangan' } });
        // Either order is fine, but a stopped agent always has a lock and a running one none.
        expect(Boolean(lock), `round ${i}`).toBe(await isSwitchedOff(app, 'agent:keuangan'));
        if (lock) expect(lock.lockedByRole, `round ${i}`).toBe('FINANCE');
        await startAgent(app, who, DIREKSI, 'keuangan', 'ulang');
      }
    });

    it('keeps the first lock when the same role stops the agent twice', async () => {
      await stopAgent(app, who, SUPER, 'keuangan', 'satu');
      const first = await app.agentLock.findUnique({ where: { agentId: 'keuangan' } });
      await stopAgent(app, who, SUPER, 'keuangan', 'dua');
      expect(await app.agentLock.findUnique({ where: { agentId: 'keuangan' } })).toEqual(first);
    });

    it('keeps boss locks through "Hentikan semua agen" and takes the others', async () => {
      await stopAgent(app, who, FINANCE, 'keuangan', 'ada selisih');
      expect(await stopAll(app, who, SUPER, 'darurat')).toMatchObject({ ok: true });
      expect((await app.agentLock.findUnique({ where: { agentId: 'keuangan' } }))?.lockedByRole).toBe('FINANCE');
      expect((await app.agentLock.findUnique({ where: { agentId: 'kepala-tim' } }))?.lockedByRole).toBe('SUPER_ADMIN');
      expect(await startAgent(app, who, SUPER, 'keuangan', 'x')).toEqual({ ok: false, error: 'LOCKED' });
      expect(await startAgent(app, who, DIREKSI, 'keuangan', 'sudah beres')).toMatchObject({ ok: true });
    });

    it('raises one flag when two scans run at once', async () => {
      const both = await Promise.all([scanFinance(app, reader as never, NOW), scanFinance(app, reader as never, NOW)]);
      expect(both.reduce((n, r) => n + r.created, 0)).toBe(1);
      expect(await app.financeFlag.count()).toBe(1);
    });

    it('does not raise the flag of a dismissed streak again the next day', async () => {
      await scanFinance(app, reader as never, NOW);
      const flag = (await app.financeFlag.findMany())[0]!;
      expect(await actOnFlag(app, who, DIREKSI, flag.id, 'DISMISSED')).toMatchObject({ ok: true });
      expect(await scanFinance(app, reader as never, new Date(NOW.getTime() + 86_400_000))).toMatchObject({ created: 0 });
      expect(await app.financeFlag.count()).toBe(1);
    });

    it('lets nobody rewrite or delete the work log or the cap changes, the owner role included', async () => {
      await setAgentCap(app, who, DIREKSI, 'keuangan', '100000');
      await stopAgent(app, who, DIREKSI, 'keuangan', 'x');
      const log = (await db.owner.agentWorkLog.findMany())[0]!;
      const event = (await db.owner.agentSpendCapEvent.findMany())[0]!;
      await expect(db.owner.agentWorkLog.update({ where: { id: log.id }, data: { summary: 'diubah' } })).rejects.toThrow();
      await expect(db.owner.agentWorkLog.delete({ where: { id: log.id } })).rejects.toThrow();
      await expect(db.owner.agentSpendCapEvent.update({ where: { id: event.id }, data: { changedBy: ME } })).rejects.toThrow();
      await expect(db.owner.agentSpendCapEvent.delete({ where: { id: event.id } })).rejects.toThrow();
      await expect(db.owner.$executeRawUnsafe('TRUNCATE agent_work_logs')).rejects.toThrow();
    });

    it('approves a playbook version once, and refuses a version that is not a whole number', async () => {
      await draftPlaybook(app, who, DIREKSI, 'keuangan', 'Versi satu.');
      expect(await approvePlaybook(app, who, DIREKSI, 'keuangan', Number.NaN)).toEqual({ ok: false, error: 'NO_DRAFT' });
      expect(await approvePlaybook(app, who, DIREKSI, 'keuangan', 1.5)).toEqual({ ok: false, error: 'NO_DRAFT' });
      const both = await Promise.all([approvePlaybook(app, who, DIREKSI, 'keuangan', 1), approvePlaybook(app, who, SUPER, 'keuangan', 1)]);
      expect(both.filter((r) => r.ok)).toHaveLength(1);
      expect(both.find((r) => !r.ok)).toEqual({ ok: false, error: 'ALREADY_DONE' });
    });
  });
});
