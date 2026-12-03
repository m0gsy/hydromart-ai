// AK-9b: "Pertanyaan untuk agen Kepala Tim" in the briefing's "Info lainnya". Closed until LLM_ROUTES routes `assistant:kepala-tim`
// and the assistant has its own cap row (it fails closed, like the role assistants); then four fixed questions, answered from the
// reader's own briefing numbers. Anything the numbers cannot answer is "Data belum cukup". This is the one place in src/app that
// opens the assist door for something other than a conversation (src/lib/assist/isolation.test.ts names it).
import { Link } from '@/components/ui';
import { KT_CHIPS, KT_NOT_ENOUGH, kepalaTimRouted, ktFacts, ktGate, planKepalaTim, type KtInput } from '@/lib/assist/kepala-tim';
import { runKepalaTim } from '@/lib/assist/run';
import { monthSpendByAssistant } from '@/lib/assistants/spend';
import { prisma } from '@/lib/db';
import { dayMonth, wibClock, wibDate } from '@/lib/read/format';

import { TQ } from './questions';
import type { InfoRow } from './views';

export async function KepalaTimInfo(p: { input: KtInput; manage: boolean; composedAt: Date; entityIds: readonly string[]; role: string; now: number; tanya?: string }): Promise<InfoRow> {
  const key = 'kepala-tim';
  const routed = kepalaTimRouted();
  const cap = routed ? await prisma.assistantSpendCap.findUnique({ where: { assistantId: 'kepala-tim' } }) : null;
  const used = routed && cap ? ((await monthSpendByAssistant(prisma, new Date(p.now))).get('kepala-tim') ?? 0n) >= cap.monthlyCapMicroIdr : false;
  const gate = ktGate(process.env, { exists: cap !== null, used });
  if (gate !== 'READY') {
    const why = gate === 'OFF' ? ' Aktif setelah LLM_ROUTES memuat assistant:kepala-tim.' : ' Isi plafon bulanan assistant:kepala-tim lebih dulu; tanpa plafon asisten ini tidak berjalan.';
    return { key, question: TQ.askKt, chip: gate === 'OFF' ? 'Belum aktif' : 'Belum aktif: plafon belum diisi', text: `Tanya jawab dengan Kepala Tim belum aktif. Angka di briefing ini tetap bisa dipakai.${p.manage ? why : ''}` };
  }
  const chips = (
    <ul className="flex flex-wrap gap-2" aria-label="Pertanyaan yang bisa diajukan">
      {KT_CHIPS.map((c) => (
        <li key={c.key}>
          <Link variant="secondary" href={`/briefing?tanya=${c.key}`}>
            {c.text}
          </Link>
        </li>
      ))}
    </ul>
  );
  const chosen = KT_CHIPS.find((c) => c.key === p.tanya);
  if (!chosen) return { key, question: TQ.askKt, chip: 'Aktif', text: 'Pilih satu pertanyaan. Kepala Tim hanya menjawab dari angka briefing ini.', children: chips };
  const plan = planKepalaTim(chosen.text);
  if (plan.kind === 'refuse') return { key, question: chosen.text, chip: plan.text === KT_NOT_ENOUGH ? 'Data belum cukup' : 'Tidak dijawab', text: plan.text, children: chips };
  const facts = ktFacts(plan.key, p.input);
  if (!facts) return { key, question: chosen.text, chip: 'Data belum cukup', text: KT_NOT_ENOUGH, children: chips };
  const asked = p.entityIds.length > 0 ? await runKepalaTim(prisma, { question: chosen.text, facts: facts.lines, slots: facts.slots, entityIds: p.entityIds, actor: { id: p.role, role: p.role }, intent: plan.key }).catch(() => null) : null;
  return {
    key,
    question: chosen.text,
    chip: asked?.ok ? 'Dijawab Kepala Tim' : 'Dijawab tanpa AI',
    text: asked?.ok ? asked.text : facts.text,
    source: `Sumber: briefing ${dayMonth(wibDate(p.composedAt))}. Data per ${wibClock(p.composedAt)}.`,
    children: chips,
  };
}
