import { machineToken } from '@/lib/agents/machine';
import { picCandidates } from '@/lib/crm/pics';
import { makeSuggestions } from '@/lib/crm/suggestion-service';
import { prisma } from '@/lib/db';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

/**
 * AI-AK8a: n8n's 07:00 WIB call. Makes the day's suggestions on calon mitra (who should take a late lead, who is ready for
 * the agreement draft) and withdraws those that no longer hold. Body `{eventId: "ai-crm-suggest:<WIB day>", day}`, the day
 * must be today. PIC names come from hydromart with the AI web's own machine account when it has one (a short id otherwise).
 * Idempotent: a repeat call adds nothing. Answers counts only.
 */
export async function POST(request: Request) {
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  const { eventId, day } = call.body;
  const now = new Date();
  if (typeof day !== 'string' || day !== wibDate(now) || eventId !== `ai-crm-suggest:${day}`) return json(400);
  try {
    const token = await machineToken();
    const people = token ? await picCandidates(token) : [];
    return json(200, { day, ...(await makeSuggestions(prisma, now, new Map(people.map((p) => [p.id, p.fullName])))) });
  } catch (error) {
    console.error(`ai crm suggest: ${(error as Error).name}`);
    return json(503);
  }
}
