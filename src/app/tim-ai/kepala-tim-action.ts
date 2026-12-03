'use server';

// AK-9b: asking the Kepala Tim spends money, so it is a POST (a prefetch or a shared link asks nothing). The person is the session's
// (their id is the actor of the answer trail), their access is asked again, and the gate (route, own cap) is checked again here.
import { teamAccess } from '@/lib/agents/access';
import { KT_CHIPS, KT_NOT_ENOUGH, ktFacts, planKepalaTim } from '@/lib/assist/kepala-tim';
import { runKepalaTim } from '@/lib/assist/run';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { dayMonth, wibClock, wibDate } from '@/lib/read/format';
import { readerFor, Run } from '@/lib/read/load';

import { loadBrief, ktInput } from './brief';
import { ktGateNow } from './kt-gate';

export type KtAnswer = { question: string; chip: string; text: string; source?: string } | null;

export async function askKepalaTimAction(_prev: KtAnswer, form: FormData): Promise<KtAnswer> {
  const key = form.get('tanya');
  const chosen = KT_CHIPS.find((c) => c.key === key);
  if (!chosen) return null;
  const session = await requireSession('/briefing');
  const access = await teamAccess(session.token);
  const closed = (text: string): KtAnswer => ({ question: chosen.text, chip: 'Tidak dijawab', text });
  if (access.kind !== 'ok') return closed('Peran Anda tidak boleh melakukan itu.');
  const now = Date.now();
  if ((await ktGateNow(now)) !== 'READY') return closed('Tanya jawab dengan Kepala Tim belum aktif.');
  const plan = planKepalaTim(chosen.text);
  if (plan.kind === 'refuse') return { question: chosen.text, chip: plan.text === KT_NOT_ENOUGH ? 'Data belum cukup' : 'Tidak dijawab', text: plan.text };
  const brief = await loadBrief(session, access, new Run(readerFor(session).reader, now, session.role, '/briefing'));
  const facts = ktFacts(plan.key, ktInput(brief));
  if (!facts || !brief.composedAt) return { question: chosen.text, chip: 'Data belum cukup', text: KT_NOT_ENOUGH };
  const ids = brief.entities?.map((e) => e.id) ?? [];
  const asked = ids.length > 0 ? await runKepalaTim(prisma, { question: chosen.text, facts: facts.lines, slots: facts.slots, entityIds: ids, actor: { id: session.sub, role: session.role }, intent: plan.key }).catch(() => null) : null;
  return {
    question: chosen.text,
    chip: asked?.ok ? 'Dijawab Kepala Tim' : 'Dijawab tanpa AI',
    text: asked?.ok ? asked.text : facts.text,
    source: `Sumber: briefing ${dayMonth(wibDate(brief.composedAt))}. Data per ${wibClock(brief.composedAt)}.`,
  };
}
