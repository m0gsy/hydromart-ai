// AK-9b: whether the Kepala Tim may be asked right now: routed by LLM_ROUTES, and its own cap row with room left (fails closed).
import { type KtGate, kepalaTimRouted, ktGate } from '@/lib/assist/kepala-tim';
import { monthSpendByAssistant } from '@/lib/assistants/spend';
import { prisma } from '@/lib/db';

export async function ktGateNow(now: number): Promise<KtGate> {
  if (!kepalaTimRouted()) return 'OFF';
  const cap = await prisma.assistantSpendCap.findUnique({ where: { assistantId: 'kepala-tim' } });
  const used = cap ? ((await monthSpendByAssistant(prisma, new Date(now))).get('kepala-tim') ?? 0n) >= cap.monthlyCapMicroIdr : false;
  return ktGate(process.env, { exists: cap !== null, used });
}
