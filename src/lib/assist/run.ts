// AI-19/27: THE one door. Every assist call to an LLM goes through runAssist, which goes through
// askLlm (AI-8: route, personal-data allowlist, kill switches, caps, answer trail). Only this file
// may import src/lib/llm, and only askLlm and its types (isolation.test.ts). It reads no database
// table: the caller hands it the thread, the claims and the names.
import type { PrismaClient } from '@/generated/prisma/client';
import { askLlm, type LlmFailure, type LlmRequest, type LlmResult, type TrailContext } from '@/lib/llm/call';

import { type Audience, type CheckFailure, type ClaimFact, checkSummary, claimsFor, MAX_THREAD, postCheck, REPLY_SYSTEM, retrieve, SUMMARY_SYSTEM, summaryPrompt, SYSTEM, userPrompt } from './grounding';
import { maskNames } from './mask';
import { type AssistEnv, assistReady } from './switches';

/** The exact LLM_ROUTES names (README "LLM (AI-8)"): the `*` fallback is not honoured for them. */
export const ASSIST_PURPOSE: Record<Audience, 'agent:cs-faq' | 'agent:sales-asisten'> = { CS: 'agent:cs-faq', SALES: 'agent:sales-asisten' };

/** FAQ: a grounded suggestion (CS and Sales). REPLY: the same, carrying the conversation on (Sales). SUMMARY: no claims. */
export type AssistKind = 'FAQ' | 'REPLY' | 'SUMMARY';

export type AssistRequest = {
  audience: Audience;
  /** Default FAQ. */
  kind?: AssistKind;
  /** The conversation as the source read it; the last MAX_THREAD are used. A null text (body purged) refuses. */
  thread: readonly { from: 'CUSTOMER' | 'STAFF'; text: string | null }[];
  /** Every claim the caller may offer; claimsFor narrows it by audience, status and validity. */
  claims: readonly ClaimFact[];
  /** Names the app knows: profile name, prospect name, the signed-in person. */
  names: readonly (string | null | undefined)[];
  /** WIB day, YYYY-MM-DD. */
  today: string;
  entityId: string;
  actor: { id: string; role: string };
  /** Hosts (from SITE_URL) a draft may link to. */
  siteHosts?: readonly string[];
};

export type AssistFailure = 'DISABLED' | 'NO_TEXT' | 'NO_MATCH' | LlmFailure | CheckFailure;
export type AssistResult =
  | { ok: true; text: string; citedClaimIds: string[]; model: string; costMicroIdr: bigint }
  | { ok: false; reason: AssistFailure; costMicroIdr?: bigint };

export type Ask = (request: LlmRequest & { trail: TrailContext }) => Promise<LlmResult>;

export async function runAssist(db: PrismaClient, request: AssistRequest, deps: { env?: AssistEnv; ask?: Ask } = {}): Promise<AssistResult> {
  if (!assistReady(deps.env ?? process.env)) return { ok: false, reason: 'DISABLED' };
  const cut = request.thread.slice(-MAX_THREAD);
  const last = [...cut].reverse().find((m) => m.from === 'CUSTOMER');
  if (!last || cut.some((m) => m.text === null || m.text.trim() === '')) return { ok: false, reason: 'NO_TEXT' };
  const summary = request.kind === 'SUMMARY';
  // Deterministic retrieval before any call: no claim in reach = no vendor, no spend. A summary quotes no claim.
  const retrieved = summary ? [] : retrieve(last.text!, claimsFor(request.audience, request.claims, request.today));
  if (!summary && retrieved.length === 0) return { ok: false, reason: 'NO_MATCH' };
  const thread = cut.map((m) => ({ from: m.from, text: maskNames(m.text!, request.names) }));
  const ask: Ask = deps.ask ?? ((r) => askLlm(db, r));
  const result = await ask({
    purpose: ASSIST_PURPOSE[request.audience],
    system: summary ? SUMMARY_SYSTEM : request.kind === 'REPLY' ? REPLY_SYSTEM : SYSTEM,
    messages: [{ role: 'user', content: summary ? summaryPrompt(thread) : userPrompt(thread, retrieved) }],
    maxOutputTokens: 500,
    temperature: 0.2,
    // The filter cannot see a name, an address or a story: only a vendor approved for personal data takes this.
    personalData: true,
    exactRoute: true,
    numbers: {},
    trail: { legalEntityIds: [request.entityId], actorId: request.actor.id, actorRole: request.actor.role, metricKeys: [] },
  });
  if (!result.ok) return { ok: false, reason: result.reason, ...(result.costMicroIdr === undefined ? {} : { costMicroIdr: result.costMicroIdr }) };
  if (summary) {
    const done = checkSummary(result.text, request.siteHosts ?? []);
    return done.ok ? { ok: true, text: done.text, citedClaimIds: [], model: result.model, costMicroIdr: result.costMicroIdr } : { ok: false, reason: done.reason, costMicroIdr: result.costMicroIdr };
  }
  const checked = postCheck(result.text, retrieved, request.siteHosts ?? []);
  if (!checked.ok) return { ok: false, reason: checked.reason, costMicroIdr: result.costMicroIdr };
  return { ok: true, text: checked.text, citedClaimIds: checked.cited.map((c) => c.id), model: result.model, costMicroIdr: result.costMicroIdr };
}
