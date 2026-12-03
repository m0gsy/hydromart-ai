// AI-19/27: THE one door. Every assist call to an LLM goes through runAssist, which goes through
// askLlm (AI-8: route, personal-data allowlist, kill switches, caps, answer trail). Only this file
// may import src/lib/llm, and only askLlm and its types (isolation.test.ts). It reads no database
// table: the caller hands it the thread, the claims and the names.
import type { PrismaClient } from '@/generated/prisma/client';
import { askLlm, type LlmFailure, type LlmRequest, type LlmResult, type TrailContext } from '@/lib/llm/call';

import { type Audience, type CheckFailure, type ClaimFact, checkSummary, claimsFor, MAX_THREAD, NOT_ENOUGH, postCheck, REPLY_SYSTEM, retrieve, SUMMARY_SYSTEM, summaryPrompt, SYSTEM, userPrompt } from './grounding';
import { KT_PURPOSE, KT_SYSTEM, type KtSlots } from './kepala-tim';
import { maskNames } from './mask';
import { checkProposal, DM_SUFFIX, flowLine, parseQualify, PROPOSAL_SYSTEM, proposalInput, qualifyPrompt, QUALIFY_SYSTEM, type Suggestion } from './sales';
import { type AssistEnv, assistReady } from './switches';

/** The exact LLM_ROUTES names (README "LLM (AI-8)"): the `*` fallback is not honoured for them. */
export const ASSIST_PURPOSE: Record<Audience, 'agent:cs-faq' | 'agent:sales-asisten'> = { CS: 'agent:cs-faq', SALES: 'agent:sales-asisten' };

/** FAQ: a grounded suggestion (CS and Sales). REPLY: the same, carrying the conversation on (Sales). SUMMARY: no claims. */
export type AssistKind = 'FAQ' | 'REPLY' | 'SUMMARY' | 'QUALIFY' | 'DM' | 'PROPOSAL';
/** AI-27: QUALIFY suggests prospect fields (a person accepts each); DM is a REPLY told the Sales flow step; PROPOSAL summarises a SENT quote, every figure a slot. */

export type AssistRequest = {
  audience: Audience;
  /** Default FAQ. */
  kind?: AssistKind;
  /** The conversation as the source read it; the last MAX_THREAD are used. A null text (body purged) refuses. */
  thread: readonly { from: 'CUSTOMER' | 'STAFF'; text: string | null; id?: string }[];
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
  /** DM: the number-3 flow step (a step name, never an answer) and the channel the draft is for. */
  flowStep?: string;
  channel?: 'WA2' | 'WA3' | 'IG' | 'FB';
  /** PROPOSAL: the words of the sent quote's claims (from its frozen snapshot); the figures in them become slots. */
  quoteTexts?: readonly string[];
};

export type AssistFailure = 'DISABLED' | 'NO_TEXT' | 'NO_MATCH' | LlmFailure | CheckFailure;
export type AssistResult =
  | { ok: true; text: string; citedClaimIds: string[]; model: string; costMicroIdr: bigint; suggestions?: Suggestion[] }
  | { ok: false; reason: AssistFailure; costMicroIdr?: bigint };

export type Ask = (request: LlmRequest & { trail: TrailContext }) => Promise<LlmResult>;

export async function runAssist(db: PrismaClient, request: AssistRequest, deps: { env?: AssistEnv; ask?: Ask } = {}): Promise<AssistResult> {
  if (!assistReady(deps.env ?? process.env)) return { ok: false, reason: 'DISABLED' };
  const kind = request.kind ?? 'FAQ';
  const proposal = kind === 'PROPOSAL';
  const cut = proposal ? [] : request.thread.slice(-MAX_THREAD);
  const last = [...cut].reverse().find((m) => m.from === 'CUSTOMER');
  if (proposal ? !request.quoteTexts?.length : !last || cut.some((m) => m.text === null || m.text.trim() === '')) return { ok: false, reason: 'NO_TEXT' };
  const summary = kind === 'SUMMARY';
  const free = summary || kind === 'QUALIFY' || proposal;
  // Deterministic retrieval before any call: no claim in reach = no vendor, no spend. A summary, a qualification and a proposal quote no claim.
  const retrieved = free ? [] : retrieve(last!.text!, claimsFor(request.audience, request.claims, request.today));
  if (!free && retrieved.length === 0) return { ok: false, reason: 'NO_MATCH' };
  const thread = cut.map((m) => ({ from: m.from, text: maskNames(m.text!, request.names) }));
  const figures = proposal ? proposalInput(request.quoteTexts!) : null;
  const system = { FAQ: SYSTEM, REPLY: REPLY_SYSTEM, DM: `${REPLY_SYSTEM}\n${DM_SUFFIX}`, SUMMARY: SUMMARY_SYSTEM, QUALIFY: QUALIFY_SYSTEM, PROPOSAL: PROPOSAL_SYSTEM }[kind];
  const content = proposal ? figures!.prompt : kind === 'QUALIFY' ? qualifyPrompt(thread) : summary ? summaryPrompt(thread) : userPrompt(thread, retrieved, kind === 'DM' && request.flowStep ? flowLine(request.flowStep) : undefined);
  const ask: Ask = deps.ask ?? ((r) => askLlm(db, r));
  const result = await ask({
    purpose: ASSIST_PURPOSE[request.audience],
    system,
    messages: [{ role: 'user', content }],
    maxOutputTokens: 500,
    temperature: 0.2,
    // The filter cannot see a name, an address or a story: only a vendor approved for personal data takes this.
    personalData: true,
    exactRoute: true,
    numbers: figures?.slots ?? {},
    trail: { legalEntityIds: [request.entityId], actorId: request.actor.id, actorRole: request.actor.role, metricKeys: [] },
  });
  if (!result.ok) return { ok: false, reason: result.reason, ...(result.costMicroIdr === undefined ? {} : { costMicroIdr: result.costMicroIdr }) };
  if (proposal) {
    const done = checkProposal(result.text, request.quoteTexts!);
    return done.ok ? { ok: true, text: done.text, citedClaimIds: [], model: result.model, costMicroIdr: result.costMicroIdr } : { ok: false, reason: done.reason, costMicroIdr: result.costMicroIdr };
  }
  if (kind === 'QUALIFY') {
    if (result.text.includes(NOT_ENOUGH)) return { ok: false, reason: 'INSUFFICIENT', costMicroIdr: result.costMicroIdr };
    const suggestions = parseQualify(result.text, cut);
    return suggestions ? { ok: true, text: '', citedClaimIds: [], model: result.model, costMicroIdr: result.costMicroIdr, suggestions } : { ok: false, reason: 'NO_SOURCE', costMicroIdr: result.costMicroIdr };
  }
  if (summary) {
    const done = checkSummary(result.text, request.siteHosts ?? []);
    return done.ok ? { ok: true, text: done.text, citedClaimIds: [], model: result.model, costMicroIdr: result.costMicroIdr } : { ok: false, reason: done.reason, costMicroIdr: result.costMicroIdr };
  }
  const checked = postCheck(result.text, retrieved, request.siteHosts ?? []);
  if (!checked.ok) return { ok: false, reason: checked.reason, costMicroIdr: result.costMicroIdr };
  return { ok: true, text: checked.text, citedClaimIds: checked.cited.map((c) => c.id), model: result.model, costMicroIdr: result.costMicroIdr };
}

/**
 * AK-9b: the Kepala Tim's answer, worded by the model from facts the app counted. `facts` carry placeholders and `slots` the numbers;
 * the guard (route named exactly, the assistant's own cap row, its switch) decides whether the call is made at all. The question
 * is the app's own fixed sentence for the intent, never what the person typed.
 */
export async function runKepalaTim(
  db: PrismaClient,
  req: { question: string; facts: readonly string[]; slots: KtSlots; entityIds: readonly string[]; actor: { id: string; role: string }; intent: string },
  deps: { ask?: Ask } = {},
): Promise<{ ok: true; text: string; costMicroIdr: bigint } | { ok: false; reason: LlmFailure }> {
  const ask: Ask = deps.ask ?? ((r) => askLlm(db, r));
  const result = await ask({
    purpose: KT_PURPOSE,
    system: `${KT_SYSTEM}\n\nFakta untuk menjawab (tulis angkanya hanya lewat penanda):\n${req.facts.map((f) => `- ${f}`).join('\n')}`,
    messages: [{ role: 'user', content: req.question }],
    maxOutputTokens: 300,
    temperature: 0,
    personalData: false,
    exactRoute: true,
    numbers: req.slots,
    trail: { legalEntityIds: [...req.entityIds], actorId: req.actor.id, actorRole: req.actor.role, metricKeys: [], assistant: 'kepala-tim', intent: req.intent },
  });
  return result.ok ? { ok: true, text: result.text, costMicroIdr: result.costMicroIdr } : { ok: false, reason: result.reason };
}
