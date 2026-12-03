// AK-9b: what one reader sees of the stored briefing (who they are, their legal entities), shared by the briefing page and by the
// action that answers a question for the Kepala Tim (which must read it again: a POST carries no page state).
import type { BriefingBody } from '@/lib/agents/briefing';
import { crmFor, decisionsFor, readBriefing } from '@/lib/agents/briefing';
import type { TeamAccess } from '@/lib/agents/rules';
import { decidable } from '@/lib/approvals/inbox';
import type { ApprovalKind } from '@/lib/approvals/rules';
import type { KtInput } from '@/lib/assist/kepala-tim';
import { prisma } from '@/lib/db';
import type { Run } from '@/lib/read/load';
import { readCrm } from '@/lib/ringkasan/inbox';

/** What one reader sees of the stored briefing: the body, when it was composed, and who they are (the kinds they decide, their legal entities). */
export type Brief = {
  body: BriefingBody | null;
  composedAt: Date | null;
  stale: boolean;
  /** The approval kinds this reader may decide ("Menunggu Anda"). */
  kinds: readonly ApprovalKind[];
  /** Their legal entities with CRM counts; null when they may read none. */
  entities: { id: string; name: string }[] | null;
  /** aiTeamManage: may compose a stale briefing now, and sees the names of what is missing. */
  manage: boolean;
};

/** `unreadable` is true when the stored row could not be read (not the same as "none stored"). */
export async function loadBrief(session: { token: string; role: string }, access: TeamAccess, run: Run): Promise<Brief & { unreadable: boolean }> {
  const [stored, crm, kinds] = await Promise.all([readBriefing(prisma, new Date(run.now)).catch(() => null), readCrm(run, session).catch(() => null), decidable(prisma, access).catch(() => [])]);
  return {
    body: stored && stored.state !== 'none' ? stored.body : null,
    composedAt: stored && stored.state !== 'none' ? stored.composedAt : null,
    stale: stored?.state !== 'fresh',
    kinds,
    entities: crm && (crm.kind === 'full' || crm.kind === 'aggregate') ? crm.legalEntities : null,
    manage: access.manage,
    unreadable: stored === null,
  };
}

/** The numbers of the reader's own briefing, for the Kepala Tim's answers. */
export function ktInput(brief: Brief): KtInput {
  const body = brief.body;
  if (!body) return { decisions: null, check: null, leads: null, costYesterdayIdr: null };
  const ids = brief.entities?.map((e) => e.id) ?? [];
  const decisions = decisionsFor(body, brief.kinds, ids);
  const m = brief.entities ? (crmFor(body, ids).onTime ?? null) : null;
  return { decisions: decisions ? decisions.length : null, check: body.agents ? { n: body.agents.length, names: body.agents.map((a) => a.name) } : null, leads: m ? m.of : null, costYesterdayIdr: body.cost?.yesterdayIdr ?? null };
}
