'use server';

// AI-20c: the writes of /reputasi. Each goes through act() (session, then the person's access asked again) and
// hands the rule to src/lib/gbp/replies.ts. Nothing runs while GBP_ENABLED is blank.
import { redirect } from 'next/navigation';

import { keyReady } from '@/lib/agents/registry';
import { prisma } from '@/lib/db';
import { createGbpClient } from '@/lib/gbp/client';
import { gbpConfig } from '@/lib/gbp/config';
import { decideReply, editReply, retryReply, submitReply } from '@/lib/gbp/replies';
import { createTokenSource } from '@/lib/gbp/token';
import { draftOnDemand } from '@/lib/gbp/reviews';
import { leadFormEntityId } from '@/lib/leads/config';

import { act, text } from '../klaim/act';

const run = async (go: Parameters<typeof act>[3]) => {
  if (!gbpConfig().enabled) redirect('/reputasi?e=NOT_READY');
  await act('/reputasi', '/reputasi', false, go);
};

export async function editReplyAction(form: FormData) {
  await run((who, a) => editReply(prisma, who, a, text(form, 'id'), text(form, 'isi')));
}
export async function submitReplyAction(form: FormData) {
  await run((who, a) => submitReply(prisma, who, a, text(form, 'id')));
}
export async function approveReplyAction(form: FormData) {
  await run((who, a) => decideReply(prisma, who, a, text(form, 'id'), 'APPROVED', text(form, 'v')));
}
export async function rejectReplyAction(form: FormData) {
  await run((who, a) => decideReply(prisma, who, a, text(form, 'id'), 'REJECTED', ''));
}
export async function retryReplyAction(form: FormData) {
  const cfg = gbpConfig();
  await run((_who, a) => retryReply(prisma, a, text(form, 'id'), text(form, 'sudah') === 'ya', cfg.ready ? createGbpClient({ tokens: createTokenSource(cfg), accountId: cfg.accountId }) : undefined));
}
export async function draftReplyAction(form: FormData) {
  await run(async (_who, a) => draftOnDemand(prisma, a, text(form, 'id'), (await keyReady('reputasi')) ? { entityId: leadFormEntityId() } : null));
}
