'use server';

// AI-29 / AI-31: the writes of the Tim AI screens. Every action checks the session, asks
// hydromart-digital for the person's access AGAIN (the token's role is up to 15 minutes old, and a
// form posted after a grant was taken back must not work), and hands the decision to
// src/lib/agents/control.ts. The person is the session's, never a field of the form. The result
// travels back as a code in the query string.
import { redirect } from 'next/navigation';

import { teamAccess } from '@/lib/agents/access';
import {
  actOnFlag,
  approvePlaybook,
  approveTarget,
  draftPlaybook,
  setAgentCap,
  setFinanceSettings,
  setLlmPrimary,
  startAgent,
  stopAgent,
  stopAll,
  type Result,
  type Who,
} from '@/lib/agents/control';
import { parseIdr, type TeamAccess } from '@/lib/agents/rules';
import { isAssistantId } from '@/lib/assistants/registry';
import { setAssistantCap } from '@/lib/assistants/spend';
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

export async function flagAction(form: FormData) {
  const to = text(form, 'to') === 'DISMISSED' ? 'DISMISSED' : 'ACKNOWLEDGED';
  await act('/tim-ai/keuangan', (who, a) => actOnFlag(prisma, who, a, text(form, 'flag'), to));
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
  await act('/tim-ai', async (who, a): Promise<Result> => {
    if (!a.manage) return { ok: false, error: 'NOT_ALLOWED' };
    const idr = parseIdr(text(form, 'plafon'));
    if (!isAssistantId(id)) return { ok: false, error: 'NO_AGENT' };
    if (idr === null) return { ok: false, error: 'BAD_CAP' };
    await setAssistantCap(prisma, id, idr, who.sub);
    return { ok: true, done: 'CAP_SET' };
  });
}

export async function llmPrimaryAction(form: FormData) {
  await act('/tim-ai/kunci-llm', (who, a) => setLlmPrimary(prisma, who, a, text(form, 'utama')));
}
