'use server';

// AI-AK6a1: the writes of /ringkasan/catatan. The session is checked, and Tim AI access is asked of HYDROMART AGAIN (the
// token's role is up to 15 minutes old); the person is the session's, never a field of the form.
import { redirect } from 'next/navigation';

import { teamAccess } from '@/lib/agents/access';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { addNote, deleteNote, type Result } from '@/lib/ringkasan/notes';

import { myDepots } from './scope';

const PATH = '/ringkasan/catatan';
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};

async function act(run: (who: { sub: string; role: string }, session: Awaited<ReturnType<typeof requireSession>>) => Promise<Result>): Promise<never> {
  const session = await requireSession(PATH);
  const access = await teamAccess(session.token);
  if (access.kind !== 'ok') redirect(`${PATH}?e=NOT_ALLOWED`);
  const result = await run({ sub: session.sub, role: access.role }, session);
  redirect(`${PATH}?${result.ok ? `ok=${result.done}` : `e=${result.error}`}`);
}

export async function addNoteAction(form: FormData) {
  await act(async (who, session) => addNote(prisma, who, { date: text(form, 'tanggal'), depotId: text(form, 'depot') || null, kind: text(form, 'jenis'), text: text(form, 'isi') }, new Set(Object.keys(await myDepots(session)))));
}

export async function deleteNoteAction(form: FormData) {
  await act((who) => deleteNote(prisma, who, text(form, 'id')));
}
