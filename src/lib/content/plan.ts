// AI-30: the Konten agent's Monday plan. For the next 14 days it fills the free slots of the calendar
// with DRAFTS, then approves the agent drafts that pass every automatic check (approveByChecks); one that
// fails waits for a person, and posting stays a person's act. A slot whose topic has no approved claim is
// skipped and counted, never filled with an invented fact. A rerun changes nothing: a day that already
// has an agent draft is left alone.
import type { PrismaClient } from '@/generated/prisma/client';
import { queueAgentNotice } from '@/lib/agents/notice';
import { logWork } from '@/lib/agents/spend';
import { addDays, wibDate } from '@/lib/read/format';

import { llmDraft, templateDraft, type DraftClaim, type Drafted } from './draft';
import { approveByChecks, TOPICS } from './service';
import { TOPIC_CATEGORIES, validOn } from './rules';

const AGENT = 'konten';
/** The weekdays of a week's posts, in the order they are used: Monday, Wednesday, Friday, then the rest. */
const SLOT_OFFSETS = [0, 2, 4, 1, 3, 5, 6];
const CHANNELS = ['INSTAGRAM', 'FACEBOOK', 'WHATSAPP_STATUS'] as const;
// ponytail: a fixed 3 posts a week; a dedicated weekly-posts setting later. The weekly target's `runs` is a count of
// work-log lines (a busyness figure), never a number of posts.
export const POSTS_PER_WEEK = 3;
const CLAIMS_PER_POST = 2;

export type PlanDeps = {
  now: Date;
  /** The lead form is open (AI-14): the call to action names its page. */
  formOpen: boolean;
  /** Set when a key is ready. Its `entityId` is the legal entity the answer trail is filed under; with none the plan runs on templates and says so. */
  llm: { entityId: string | null } | null;
};
export type PlanResult = { weekStart: string; slots: number; drafts: number; llm: number; skippedNoClaim: number };

export async function planContent(db: PrismaClient, weekStart: string, deps: PlanDeps): Promise<PlanResult> {
  const n = POSTS_PER_WEEK;
  const today = wibDate(deps.now);
  const days = [0, 7]
    .flatMap((w) =>
      SLOT_OFFSETS.slice(0, n)
        .map((o) => addDays(weekStart, w + o))
        .sort(),
    )
    .map((day, index) => ({ day, index }));
  const result: PlanResult = { weekStart, slots: days.length, drafts: 0, llm: 0, skippedNoClaim: 0 };
  const [existing, lastByTopic, approved, used, playbook] = await Promise.all([
    db.contentItem.findMany({ where: { scheduledOn: { in: days.map((d) => d.day) }, author: { in: ['AGENT_TEMPLATE', 'AGENT_LLM'] } }, select: { scheduledOn: true } }),
    db.contentItem.groupBy({ by: ['topic'], _max: { scheduledOn: true } }),
    db.claim.findMany({ where: { status: 'APPROVED' }, orderBy: { createdAt: 'asc' } }),
    db.contentClaim.groupBy({ by: ['claimId'], _count: { claimId: true } }),
    db.playbookVersion.findFirst({ where: { agentId: AGENT, approvedAt: { not: null } }, orderBy: { version: 'desc' } }),
  ]);
  const taken = new Set(existing.map((e) => e.scheduledOn));
  const last = new Map<string, string>(lastByTopic.map((t) => [t.topic, t._max.scheduledOn ?? '']));
  const times = new Map(used.map((u) => [u.claimId, u._count.claimId]));
  let cost = 0n;
  let noEntityLogged = false;
  for (const { day, index } of days) {
    if (day < today || taken.has(day)) continue;
    // Least recently used topic first (never used = first), in the enum's order on a tie.
    const topic = [...TOPICS].sort((a, b) => (last.get(a) ?? '').localeCompare(last.get(b) ?? ''))[0]!;
    last.set(topic, day); // a skipped topic also counts as used, or the rotation would stall on it
    const categories = TOPIC_CATEGORIES[topic] ?? [];
    const claims = approved
      .filter((c) => categories.includes(c.category) && validOn(c, day))
      .sort((a, b) => (times.get(a.id) ?? 0) - (times.get(b.id) ?? 0))
      .slice(0, CLAIMS_PER_POST);
    if (claims.length === 0) {
      result.skippedNoClaim += 1;
      continue;
    }
    const channel = CHANNELS[index % CHANNELS.length]!;
    const cited: DraftClaim[] = claims.map((c) => ({ id: c.id, text: c.text }));
    let draft: Drafted = templateDraft(topic, cited, deps.formOpen);
    if (deps.llm && !deps.llm.entityId) {
      // A key is ready but no legal entity to file the answer trail under: templates, said once per run.
      if (!noEntityLogged) await logWork(db, { agentId: AGENT, kind: 'CONTENT_DRAFT', summary: 'why=NO_ENTITY', outcome: 'FALLBACK_TEMPLATE', at: deps.now });
      noEntityLogged = true;
    } else if (deps.llm?.entityId) {
      const tried = await llmDraft(db, { topic, channel, claims: cited, playbook: playbook?.body ?? null, formOpen: deps.formOpen, entityId: deps.llm.entityId });
      cost += tried.costMicroIdr;
      if (tried.ok) draft = tried.draft;
      else await logWork(db, { agentId: AGENT, kind: 'CONTENT_DRAFT', summary: `day=${day} why=${tried.reason}`, outcome: 'FALLBACK_TEMPLATE', at: deps.now });
    }
    // A transaction-level advisory lock around each slot: two overlapping runs (a retry, a manual run) take
    // turns here, and the later one sees the day already drafted, so a day is never drafted twice.
    const made = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai-content-plan'))`;
      if ((await tx.contentItem.count({ where: { scheduledOn: day, author: { in: ['AGENT_TEMPLATE', 'AGENT_LLM'] } } })) > 0) return false;
      await tx.contentItem.create({
        data: {
          scheduledOn: day,
          channel,
          topic: topic as never,
          title: draft.title,
          body: draft.body,
          visualBrief: draft.visualBrief,
          author: draft.author,
          model: draft.model,
          claims: { create: claims.map((c) => ({ claimId: c.id })) },
        },
      });
      return true;
    });
    if (!made) continue;
    for (const c of claims) times.set(c.id, (times.get(c.id) ?? 0) + 1);
    result.drafts += 1;
    if (draft.author === 'AGENT_LLM') result.llm += 1;
  }
  const logged = await db.agentWorkLog.count({ where: { agentId: AGENT, kind: 'CONTENT_PLAN', summary: { startsWith: `week=${weekStart} ` } } });
  if (logged === 0) {
    await logWork(db, {
      agentId: AGENT,
      kind: 'CONTENT_PLAN',
      summary: `week=${weekStart} slots=${result.slots} drafts=${result.drafts} llm=${result.llm} skipped_no_claim=${result.skippedNoClaim}`,
      outcome: 'DONE',
      costMicroIdr: cost,
      at: deps.now,
    });
  }
  // One notice a day at most: the team learns there is text ready to post by hand.
  if ((await approveByChecks(db, deps.now)) > 0) {
    const agent = await db.agent.findUnique({ where: { id: AGENT } });
    if (agent) await queueAgentNotice(db, { kind: 'CONTENT_READY', agentId: agent.id, agentName: agent.name, bossRole: agent.bossRole, key: `content-ready:${today}` }, deps.now);
  }
  return result;
}
