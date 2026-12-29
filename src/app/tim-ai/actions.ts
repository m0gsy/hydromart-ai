'use server';

// AI-29 / AI-31: the writes of the Tim AI screens. Every action checks the session, asks
// hydromart-digital for the person's access AGAIN (the token's role is up to 15 minutes old, and a
// form posted after a grant was taken back must not work), and hands the decision to
// src/lib/agents/control.ts. The person is the session's, never a field of the form. The result
// travels back as a code in the query string.
import { redirect } from 'next/navigation';

import { teamAccess } from '@/lib/agents/access';
import { composeAndStore } from '@/lib/agents/briefing';
import { decideCapProposal } from '@/lib/agents/proposals';
import { acceptSuggestion, ignoreSuggestion } from '@/lib/agents/suggest';
import {
  actOnFlag,
  actOnOpsFlag,
  approvePlaybook,
  approveTarget,
  draftPlaybook,
  rejectTarget,
  setAgentCap,
  setAssistantCapChecked,
  setAssistantSwitch,
  setFinanceSettings,
  setLlmPrimary,
  startAgent,
  stopAgent,
  stopAll,
  type Result,
  type Who,
} from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};
const AGENT = /^[a-z][a-z0-9-]{1,39}$/;
const agentPath = (id: string) => (AGENT.test(id) ? `/tim-ai/${id}` : '/tim-ai');

async function act(path: string, run: (who: Who, access: TeamAccess) => Promise<Result>): Promise<never> {
  const session = await requireSession(path);
  const access = await teamAccess(session.token);
  if (access.kind !== 'ok') redirect(`${path}?e=NOT_ALLOWED`);
  const result = await run({ sub: session.sub, role: access.role }, access);
  redirect(`${path}?${result.ok ? `ok=${result.done}` : `e=${result.error}`}`);
}

export async function stopAgentAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => stopAgent(prisma, who, a, id, text(form, 'alasan')));
}

export async function startAgentAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => startAgent(prisma, who, a, id, text(form, 'alasan')));
}

/** The second confirmation is a page of its own (/tim-ai?hentikan=semua); this only runs from it, with the box ticked. */
export async function stopAllAction(form: FormData) {
  if (text(form, 'yakin') !== 'ya') redirect('/tim-ai?hentikan=semua');
  await act('/tim-ai', (who, a) => stopAll(prisma, who, a, text(form, 'alasan')));
}

export async function setCapAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => setAgentCap(prisma, who, a, id, text(form, 'plafon')));
}

export async function draftPlaybookAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => draftPlaybook(prisma, who, a, id, text(form, 'isi')));
}

export async function approvePlaybookAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => approvePlaybook(prisma, who, a, id, Number(text(form, 'versi'))));
}

export async function approveTargetAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => approveTarget(prisma, who, a, text(form, 'target')));
}

/** AK-9a: "Tolak" on a proposed target, from the agent's page or the inbox; the answer is shown on the agent's page. */
export async function rejectTargetAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => rejectTarget(prisma, who, a, text(form, 'target'), text(form, 'catatan')));
}

export async function flagAction(form: FormData) {
  const to = text(form, 'to') === 'DISMISSED' ? 'DISMISSED' : 'ACKNOWLEDGED';
  await act('/tim-ai/keuangan', (who, a) => actOnFlag(prisma, who, a, text(form, 'flag'), to));
}

export async function opsFlagAction(form: FormData) {
  const to = text(form, 'to') === 'DISMISSED' ? 'DISMISSED' : 'ACKNOWLEDGED';
  await act(agentPath(text(form, 'agent')), (who, a) => actOnOpsFlag(prisma, who, a, text(form, 'flag'), to));
}

export async function financeSettingsAction(form: FormData) {
  const n = (key: string) => Number(text(form, key));
  await act('/tim-ai/keuangan', (who, a) =>
    setFinanceSettings(prisma, who, a, {
      windowDays: n('windowDays'),
      repeatDays: n('repeatDays'),
      singleShortfallIdr: n('singleShortfallIdr'),
      bucket8LimitIdr: n('bucket8LimitIdr'),
      paceFactorPercent: n('paceFactorPercent'),
    }),
  );
}

/** AI-21: an assistant's own monthly cap. Whoever manages the team may set it; the guard reads it on the next call. */
export async function setAssistantCapAction(form: FormData) {
  const id = text(form, 'assistant');
  await act('/tim-ai', (who, a) => setAssistantCapChecked(prisma, who, a, id, text(form, 'plafon')));
}

/** AI-21: stop or resume one assistant by its own kill switch (a reason is required, as for an agent). */
export async function assistantSwitchAction(form: FormData) {
  const id = text(form, 'assistant');
  await act('/tim-ai', (who, a) => setAssistantSwitch(prisma, who, a, id, text(form, 'aksi') === 'stop', text(form, 'alasan')));
}

export async function llmPrimaryAction(form: FormData) {
  await act('/tim-ai/kunci-llm', (who, a) => setLlmPrimary(prisma, who, a, text(form, 'utama')));
}

/** AK-9b: "Setujui" or "Tolak" on the Kepala Tim's cap proposal, from the agent's page. */
export async function decideCapAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => decideCapProposal(prisma, who, a, text(form, 'usulan'), text(form, 'aksi') === 'setuju'));
}

/** AK-9b: "Terima" on an agent's own suggestion makes the normal playbook draft; "Abaikan" keeps a note. */
export async function acceptSuggestionAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => acceptSuggestion(prisma, who, a, id, text(form, 'aturan')));
}

export async function ignoreSuggestionAction(form: FormData) {
  const id = text(form, 'agent');
  await act(agentPath(id), (who, a) => ignoreSuggestion(prisma, who, a, id, text(form, 'aturan'), text(form, 'catatan')));
}

/** AK-9b: "Muat ulang" on a stale briefing composes it now; only whoever manages the team (aiTeamManage). */
export async function composeBriefingAction() {
  await act('/briefing', async (_who, a): Promise<Result> => {
    if (!a.manage) return { ok: false, error: 'NOT_ALLOWED' };
    await composeAndStore(prisma, new Date());
    return { ok: true, done: 'BRIEFING_COMPOSED' };
  });
}
