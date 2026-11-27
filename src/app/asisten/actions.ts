'use server';

// AI-21: the one write of the assistant pages is a question. The person is the session's, never a
// field of the form, and every read is made with their own token (the same as the pages).
import { ask, defaultDeps, type Reply } from '@/lib/assistants/ask';
import { ASSISTANTS, isAssistantId } from '@/lib/assistants/registry';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { readerFor, Run } from '@/lib/read/load';

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};

export async function askAction(_previous: Reply | null, form: FormData): Promise<Reply> {
  const id = text(form, 'assistant');
  if (!isAssistantId(id)) return { kind: 'refused', text: 'Asisten ini tidak ada.', sources: '', byAi: false, notice: null };
  const here = `/asisten/${id}`;
  const session = await requireSession(here);
  const assistant = ASSISTANTS[id];
  if (!assistant.roles.includes(session.role)) {
    return { kind: 'refused', text: 'Peran Anda belum punya akses ke asisten ini.', sources: '', byAi: false, notice: null };
  }
  const run = new Run(readerFor(session).reader, Date.now(), session.role, here);
  return ask({
    assistant,
    session,
    run,
    input: { chip: text(form, 'chip') || undefined, text: text(form, 'text'), depot: text(form, 'depot') || null },
    deps: defaultDeps(prisma),
  });
}
