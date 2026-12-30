// AI-30c D2: the Iklan agent drafts ad variants of one campaign, when a person asks ("Buat variasi") and by itself every Monday
// (writeWeekly). Every variant is born a DRAFT with no person author (created_by NULL). What a person asked for is submitted by
// a person ("Ajukan"); the weekly writer submits its own that pass the automatic checks. Approving, placing in Meta and paying
// stay with a person. A template variant needs no key; with a key the model words it and any slip falls back to the template.
import type { PrismaClient } from '@/generated/prisma/client';
import type { TeamAccess } from '@/lib/agents/rules';
import { queueAgentNotice } from '@/lib/agents/notice';
import { logWork } from '@/lib/agents/spend';
import { newRefCode } from '@/lib/attribution/rules';
import { mayWriteClaim } from '@/lib/claims/rules';
import { validOn } from '@/lib/content/rules';
import { wibDate } from '@/lib/read/format';

import { AD_BRIEF, llmWords, storable, templateWords, type AdWords } from './draft';
import type { AdDone, AdError } from './labels';
import { LIMITS, withBriefRule } from './rules';
import { duplicate, inputProblem, submitByAgent, type AdInput } from './service';

const AGENT = 'iklan';
export const MAX_AT_ONCE = 5;
/** What the weekly writer asks for per running campaign. */
export const WEEKLY_VARIANTS = 3;
const CAP_TRIGGER = /at most 20 variants/i;

export type GenerateInput = { campaignId: string; claimIds: string[]; destination: string; cta: string; metaFormId: string; planStart: string; planEnd: string; count: number };
export type GenerateDeps = {
  now: Date;
  /** The `agent:iklan` switch (or `all`) is engaged: nothing is drafted, not even a template. */
  stopped: boolean;
  /** Set when a key is ready. Its `entityId` is the legal entity the answer trail is filed under; with none the agent runs on templates and says so. */
  llm: { entityId: string | null } | null;
};
export type GenerateResult = { ok: true; done: AdDone; id: string; made: number; llm: number; skipped: number } | { ok: false; error: AdError };
const fail = (error: AdError): GenerateResult => ({ ok: false, error });

export async function generateVariants(db: PrismaClient, access: TeamAccess, input: GenerateInput, deps: GenerateDeps): Promise<GenerateResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  return draftVariants(db, input, deps);
}

/** What the weekly writer collects. With it the core files no AD_DRAFT total: the writer's AD_WEEKLY line carries the cost. */
type Tally = { ids: string[]; costMicroIdr: bigint };

/** The drafting itself, with no person behind it: whoever calls has decided that it may run. */
async function draftVariants(db: PrismaClient, input: GenerateInput, deps: GenerateDeps, tally?: Tally): Promise<GenerateResult> {
  if (deps.stopped) return fail('AGENT_STOPPED');
  if (!Number.isInteger(input.count) || input.count < 1 || input.count > MAX_AT_ONCE) return fail('BAD_FIELDS');
  const claimIds = [...new Set(input.claimIds)];
  if (claimIds.length === 0) return fail('NO_CLAIM');
  const problem = inputProblem({ ...input, claimIds, format: 'GAMBAR', headline: 'x', primaryText: 'x', description: '', visualBrief: AD_BRIEF });
  if (problem) return fail(problem);
  const campaign = await db.adCampaign.findUnique({ where: { id: input.campaignId } });
  if (!campaign) return fail('NO_CAMPAIGN');
  const rows = await db.claim.findMany({ where: { id: { in: claimIds } } });
  if (rows.length !== claimIds.length) return fail('CLAIM_NOT_VALID');
  // In the order the person picked them; each approved and valid from the first to the last planned day.
  const cited = claimIds.map((id) => rows.find((c) => c.id === id)!).map((c) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo }));
  if (!cited.every((c) => validOn(c, input.planStart) && validOn(c, input.planEnd))) return fail('CLAIM_NOT_VALID');
  const existing = await db.adVariant.count({ where: { campaignId: campaign.id } });
  if (existing >= LIMITS.perCampaign) return fail('TOO_MANY');
  const n = Math.min(input.count, LIMITS.perCampaign - existing);
  const playbook = deps.llm?.entityId ? await db.playbookVersion.findFirst({ where: { agentId: AGENT, approvedAt: { not: null } }, orderBy: { version: 'desc' } }) : null;

  const out = { made: 0, llm: 0, skipped: 0 };
  let full = false; // the database's 20-per-campaign trigger said no (another run got there first)
  let cost = 0n;
  if (deps.llm && !deps.llm.entityId) await logWork(db, { agentId: AGENT, kind: 'AD_DRAFT', summary: `campaign=${campaign.id} why=NO_ENTITY`, outcome: 'FALLBACK_TEMPLATE', at: deps.now });
  for (let i = 0; i < n; i++) {
    const idx = existing + i; // a rerun starts at a new hook and headline
    const base = templateWords(campaign.objective, input.cta, idx, cited);
    if (!base || !storable(base, cited.slice(0, base.used), input.planStart, input.planEnd)) {
      out.skipped += 1;
      continue;
    }
    let words: AdWords = base;
    let used = base.used;
    let model: string | null = null;
    if (deps.llm?.entityId) {
      const tried = await llmWords(db, { objective: campaign.objective, destination: input.destination, cta: input.cta, claims: cited, playbook: playbook?.body ?? null, entityId: deps.llm.entityId });
      cost += tried.costMicroIdr;
      // The same checks the approver sees, run again on what is about to be stored.
      if (tried.ok && storable(tried.words, cited, input.planStart, input.planEnd)) {
        words = tried.words;
        used = cited.length;
        model = tried.model;
      } else {
        await logWork(db, { agentId: AGENT, kind: 'AD_DRAFT', summary: `campaign=${campaign.id} n=${i + 1} why=${tried.ok ? 'CHECKS' : tried.reason}`, outcome: 'FALLBACK_TEMPLATE', at: deps.now });
      }
    }
    const data = {
      campaignId: campaign.id,
      format: 'GAMBAR' as const,
      headline: words.headline,
      primaryText: words.primaryText,
      description: words.description,
      cta: input.cta as never,
      destination: input.destination as never,
      metaFormId: input.destination === 'FORMULIR_META' ? input.metaFormId : null,
      visualBrief: withBriefRule(AD_BRIEF),
      planStart: input.planStart,
      planEnd: input.planEnd,
      author: model ? ('AGENT_LLM' as const) : ('AGENT_TEMPLATE' as const),
      model,
      createdBy: null,
      claims: { create: cited.slice(0, used).map((c) => ({ claimId: c.id })) },
    };
    const same = { campaignId: campaign.id, headline: words.headline, primaryText: words.primaryText } as AdInput;
    let made = false;
    for (let attempt = 0; attempt < 5 && !made && !full; attempt++) {
      if (await duplicate(db, same)) break;
      try {
        const row = await db.adVariant.create({ data: { ...data, code: `a-${newRefCode()}` } });
        tally?.ids.push(row.id);
        made = true;
      } catch (e) {
        // A clash on the code (31^6 codes) tries a new one; a clash on the words is the duplicate rule.
        if (CAP_TRIGGER.test(String((e as Error).message))) full = true;
        else if ((e as { code?: string }).code !== 'P2002') throw e;
      }
    }
    if (full) break;
    if (!made) out.skipped += 1;
    else {
      out.made += 1;
      if (model) out.llm += 1;
    }
  }
  if (tally) tally.costMicroIdr = cost;
  else await logWork(db, { agentId: AGENT, kind: 'AD_DRAFT', summary: `campaign=${campaign.id} asked=${n} made=${out.made} llm=${out.llm} skipped=${out.skipped}${full ? ' capped=1' : ''}`, outcome: 'DONE', costMicroIdr: cost, at: deps.now });
  if (full) return fail('TOO_MANY'); // what was made so far stays, and the work log says how many
  if (out.made === 0) return fail('DUPLICATE');
  return { ok: true, done: 'GENERATED', id: campaign.id, ...out };
}

export type WeeklyResult = { weekStart: string; campaigns: number; made: number; submitted: number };

let writing: Promise<WeeklyResult> | null = null;

/**
 * The Monday run: for every planned or running campaign that has a variant, up to WEEKLY_VARIANTS new ones modelled on the newest
 * (same destination, call to action, claims and end day), each submitted when it passes the checks. Once per campaign and week.
 */
export function writeWeekly(db: PrismaClient, weekStart: string, deps: GenerateDeps): Promise<WeeklyResult> {
  // ponytail: one web container, so an in-process guard: n8n's retry of a slow run joins it instead of writing the week twice.
  writing ??= runWeekly(db, weekStart, deps).finally(() => {
    writing = null;
  });
  return writing;
}

async function runWeekly(db: PrismaClient, weekStart: string, deps: GenerateDeps): Promise<WeeklyResult> {
  const result: WeeklyResult = { weekStart, campaigns: 0, made: 0, submitted: 0 };
  if (deps.stopped) return result;
  const today = wibDate(deps.now);
  const campaigns = await db.adCampaign.findMany({ where: { status: { in: ['PLANNED', 'LIVE'] } }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  for (const { id } of campaigns) {
    if ((await db.agentWorkLog.count({ where: { agentId: AGENT, kind: 'AD_WEEKLY', summary: { startsWith: `week=${weekStart} campaign=${id} ` } } })) > 0) continue;
    const pattern = await db.adVariant.findFirst({ where: { campaignId: id }, orderBy: { createdAt: 'desc' }, include: { claims: { select: { claimId: true } } } });
    if (!pattern || pattern.planEnd < today) continue;
    const tally: Tally = { ids: [], costMicroIdr: 0n };
    // A refusal (claims no longer valid, the campaign full, every text a repeat) makes nothing and skips the campaign.
    await draftVariants(
      db,
      {
        campaignId: id,
        claimIds: pattern.claims.map((c) => c.claimId),
        destination: pattern.destination,
        cta: pattern.cta,
        metaFormId: pattern.metaFormId ?? '',
        planStart: pattern.planStart > today ? pattern.planStart : today,
        planEnd: pattern.planEnd,
        count: WEEKLY_VARIANTS,
      },
      deps,
      tally,
    );
    if (tally.ids.length === 0 && tally.costMicroIdr === 0n) continue;
    let submitted = 0;
    for (const variantId of tally.ids) if (await submitByAgent(db, variantId, deps.now)) submitted += 1;
    await logWork(db, { agentId: AGENT, kind: 'AD_WEEKLY', summary: `week=${weekStart} campaign=${id} made=${tally.ids.length} submitted=${submitted}`, outcome: 'DONE', costMicroIdr: tally.costMicroIdr, at: deps.now });
    result.campaigns += 1;
    result.made += tally.ids.length;
    result.submitted += submitted;
  }
  if (result.submitted > 0) {
    const agent = await db.agent.findUnique({ where: { id: AGENT } });
    if (agent) await queueAgentNotice(db, { kind: 'AD_READY', agentId: agent.id, agentName: agent.name, bossRole: agent.bossRole, key: `ad-ready:${today}` }, deps.now);
  }
  return result;
}
