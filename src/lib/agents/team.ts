// AI-29: the work of the Kepala Tim agent, without an LLM: the weekly target proposals, the cap
// notices and the morning briefing. Numbers are counted here in code; every sentence is a template
// (an LLM only ever rewrites such a sentence, and never writes a number: decision 8).
import type { PrismaClient } from '@/generated/prisma/client';
import { formatNumber } from '@/lib/llm/numbers';
import type { Reader } from '@/lib/read/client';
import { addDays, wibDate } from '@/lib/read/format';

import { MONEY_PATH } from './finance/scan';
import { featureOff, RULE_AGENTS } from './feature';
import { queueAgentNotice } from './notice';
import { fromMicro, NOT_A_DECISION } from './rules';
import { logWork, monthSpendByAgent } from './spend';

const KEPALA = 'kepala-tim';

/** Last week's runs (work log lines) of an agent, from the Monday before `weekStart`. */
async function runsBefore(db: PrismaClient, agentId: string, weekStart: string): Promise<number> {
  return db.agentWorkLog.count({
    where: { agentId, at: { gte: new Date(`${addDays(weekStart, -7)}T00:00:00+07:00`), lt: new Date(`${weekStart}T00:00:00+07:00`) }, kind: { notIn: ['STOPPED', 'STARTED', 'CAP_SET', 'SETTINGS_SET'] } },
  });
}

/**
 * Monday: a target for every built agent (at least 5 runs, last week's plus a tenth), in force at once:
 * `approvedAt` set with `approvedBy` null means "in force automatically", and aiTeamManage may still reject it.
 * A week with proposals already is left alone, so a rerun changes nothing.
 */
export async function proposeWeeklyTargets(db: PrismaClient, weekStart: string, now: Date = new Date()): Promise<{ proposed: number }> {
  // Iklan (ADS_ENABLED) and the two assist agents (ASSIST_ENABLED + ASSIST_NOTICE_OK) are built but off until their switch is set: no target is proposed for an agent that cannot run,
  // nor for one that works by a schedule and rules: how often it runs is not a choice of a person.
  const agents = (await db.agent.findMany({ where: { build: 'BUILT' } })).filter((a) => !featureOff(a.id) && !RULE_AGENTS.has(a.id));
  let proposed = 0;
  for (const a of agents) {
    const last = await runsBefore(db, a.id, weekStart);
    const { count } = await db.weeklyTarget.createMany({
      data: [{ agentId: a.id, weekStart, proposal: { runs: Math.max(5, Math.ceil(last * 1.1)), lastWeekRuns: last, label: NOT_A_DECISION }, approvedAt: now }],
      skipDuplicates: true,
    });
    proposed += count;
  }
  if (proposed > 0) await logWork(db, { agentId: KEPALA, kind: 'WEEKLY_TARGETS', summary: `week=${weekStart} proposals=${proposed}`, outcome: 'DONE' });
  return { proposed };
}

/** One notice per agent per month when its spend reached its own cap. */
export async function noticeCapsReached(db: PrismaClient, now: Date = new Date()): Promise<{ reached: string[] }> {
  const [spend, caps, agents] = await Promise.all([monthSpendByAgent(db, now), db.agentSpendCap.findMany(), db.agent.findMany()]);
  const month = wibDate(now).slice(0, 7);
  const reached: string[] = [];
  for (const cap of caps) {
    const agent = agents.find((a) => a.id === cap.agentId);
    if (!agent || (spend.get(cap.agentId) ?? 0n) < cap.monthlyCapMicroIdr) continue;
    if (await queueAgentNotice(db, { kind: 'CAP_REACHED', agentId: agent.id, agentName: agent.name, bossRole: agent.bossRole, key: `cap:${agent.id}:${month}` }, now)) reached.push(agent.id);
  }
  return { reached };
}

export type BriefingNumbers = {
  day: string;
  openFlags: number;
  playbookDrafts: number;
  targetsWaiting: number;
  teamSpentIdr: number;
  teamCapIdr: number | null;
  /** Yesterday's omzet (P-01), read with the viewer's own token; null when it could not be read, never 0. */
  omzetYesterdayIdr: number | null;
};

const jumlah = (n: number) => formatNumber({ value: n, kind: 'jumlah', label: 'x' });
const rp = (n: number) => formatNumber({ value: n, kind: 'rupiah', label: 'x' });

/** The briefing sentence from its numbers: a template, the same for the same numbers. */
export function briefingText(n: BriefingNumbers, showFlags: boolean): string {
  const parts = [
    n.omzetYesterdayIdr === null ? 'Omzet kemarin belum bisa dibaca.' : `Omzet kemarin ${rp(n.omzetYesterdayIdr)}.`,
    ...(showFlags ? [`${jumlah(n.openFlags)} tanda dari agen Keuangan menunggu ditinjau.`] : []),
    `${jumlah(n.playbookDrafts)} draf playbook dan ${jumlah(n.targetsWaiting)} usulan target menunggu persetujuan.`,
    n.teamCapIdr === null ? `Biaya agen bulan ini ${rp(n.teamSpentIdr)}.` : `Biaya agen bulan ini ${rp(n.teamSpentIdr)} dari plafon ${rp(n.teamCapIdr)}.`,
    `Semua saran agen ${NOT_A_DECISION}.`,
  ];
  return parts.join(' ');
}

/**
 * The briefing of `day`, made when someone opens it, from the viewer's own token and the AI web's own
 * counts. Nothing is stored, so no figure outlives the person it was read for.
 */
export async function briefingFor(db: PrismaClient, day: string, reader: Pick<Reader, 'answer'> | null, now: Date = new Date()): Promise<BriefingNumbers> {
  const [openFlags, drafts, targets, spend, team] = await Promise.all([
    db.financeFlag.count({ where: { status: 'OPEN' } }),
    db.playbookVersion.count({ where: { approvedAt: null } }),
    db.weeklyTarget.count({ where: { approvedAt: null, rejectedAt: null } }),
    monthSpendByAgent(db, now),
    db.spendCap.findUnique({ where: { scope: 'agent-team' } }),
  ]);
  let omzet: number | null = null;
  if (reader) {
    const a = await reader.answer(MONEY_PATH, { metric: 'P-01', period: 'day', date: addDays(day, -1) });
    const v = a.kind === 'ok' || a.kind === 'cached' ? a.data : null;
    omzet = v && v.status === 'ok' && typeof v.value === 'number' ? v.value : null;
  }
  return {
    day,
    openFlags,
    playbookDrafts: drafts,
    targetsWaiting: targets,
    teamSpentIdr: fromMicro([...spend.values()].reduce((x, y) => x + y, 0n)),
    teamCapIdr: team ? fromMicro(team.monthlyCapMicroIdr) : null,
    omzetYesterdayIdr: omzet,
  };
}
