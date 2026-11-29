// AI-19b: the live, legal-cleared claims as the assist door wants them (claims are brand data: no entity scope).
import type { ClaimFact } from '@/lib/assist/grounding';
import { liveClaims } from '@/lib/claims/read';
import { prisma } from '@/lib/db';

export async function liveFacts(day: string): Promise<ClaimFact[]> {
  const rows = await liveClaims(prisma, { day, legal: 'CLEARED' });
  return rows.map((c): ClaimFact => ({ id: c.id, text: c.text, category: c.category as ClaimFact['category'], figureKey: c.figureKey, status: 'APPROVED', validFrom: c.validFrom, validTo: c.validTo }));
}
