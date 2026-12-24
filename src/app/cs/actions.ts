'use server';

// AI-11: the writes of the CS screens. Every action is a 404 while WA2_ENABLED is blank, checks the session, asks
// hydromart-digital for the person's CS access AGAIN (the token's role is up to 15 minutes old, and a form posted
// after a grant was taken back must not work), and hands the decision to src/lib/wa/cs.ts, which rechecks the holder (a shared row lock inside the send's own transaction), the window and the caps in SQL. The person is the session's, never a field of the form. What happened travels
// back as a code of src/lib/wa/cs-rules.ts in the query string, never as text.
import { notFound, redirect } from 'next/navigation';

import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { csAccess, waOn } from '@/lib/wa/access';
import { waConfig } from '@/lib/wa/config';
import { claim, close, eraseNumber, markTemplate, release, reopen, replyTemplate, replyText, setCap, setPaused, type Res, type Who } from '@/lib/wa/cs';
import type { WaDeps } from '@/lib/wa/send';

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const chatPath = (form: FormData) => {
  const id = text(form, 'id');
  return UUID.test(id) ? `/cs/${id}` : '/cs';
};

async function act(path: string, run: (deps: WaDeps, who: Who, id: string) => Promise<Res>, id = ''): Promise<never> {
  if (!waOn()) notFound();
  const session = await requireSession(path);
  const access = await csAccess(session.token);
  if (access.kind !== 'ok') redirect(`${path}?e=NOT_ALLOWED`);
  const cfg = waConfig();
  if (!cfg.ready) redirect(`${path}?e=NOT_READY`);
  const result = await run({ db: prisma, cfg }, { id: access.accountId, name: access.name, reply: access.reply, manage: access.manage }, id);
  redirect(`${path}?${result.ok ? `ok=${result.done}` : `e=${result.error}`}`);
}

const onChat = (form: FormData, run: (deps: WaDeps, who: Who, id: string) => Promise<Res>) => {
  const id = text(form, 'id');
  // A malformed id is NOT_FOUND, never a database error.
  return act(chatPath(form), UUID.test(id) ? run : async () => ({ ok: false, error: 'NOT_FOUND' }), id);
};

export async function claimAction(form: FormData) {
  await onChat(form, (d, w, id) => claim(d, w, id, 'CLAIM'));
}
export async function takeOverAction(form: FormData) {
  await onChat(form, (d, w, id) => claim(d, w, id, 'TAKE_OVER'));
}
export async function releaseAction(form: FormData) {
  await onChat(form, (d, w, id) => release(d, w, id));
}
export async function closeAction(form: FormData) {
  await onChat(form, (d, w, id) => close(d, w, id, text(form, 'alasan')));
}
export async function reopenAction(form: FormData) {
  await onChat(form, (d, w, id) => reopen(d, w, id));
}
export async function replyAction(form: FormData) {
  await onChat(form, (d, w, id) => replyText(d, w, id, form.get('teks'), text(form, 'requestId')));
}
export async function templateAction(form: FormData) {
  await onChat(form, (d, w, id) => replyTemplate(d, w, id, text(form, 'requestId')));
}

export async function capAction(form: FormData) {
  await act('/cs/setelan', (d, w) => setCap(d, w, text(form, 'kategori'), text(form, 'batas'), text(form, 'tarif'), text(form, 'biaya')));
}
/** The red button (pause, any reader) and its undo (resume, managers). */
export async function pauseAction(form: FormData) {
  await act('/cs/setelan', async (d, w) => {
    if (text(form, 'yakin') !== 'ya') redirect('/cs/setelan?jeda=1');
    return setPaused(d, w, text(form, 'aksi') !== 'lanjut');
  });
}
export async function templateStatusAction(form: FormData) {
  await act('/cs/setelan', (d, w) => markTemplate(d, w, text(form, 'nama'), text(form, 'status')));
}
/** UU PDP: a manager forgets one number on its owner's request (cs.ts eraseNumber); the box must be ticked. */
export async function eraseAction(form: FormData) {
  await act('/cs/setelan', async (d, w) => (text(form, 'yakin') === 'ya' ? eraseNumber(d, w, text(form, 'nomor')) : ({ ok: false, error: 'BAD_INPUT' } as const)));
}
