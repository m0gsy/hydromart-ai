/**
 * AI-20b: what a Google Business post must be before it is queued, and the queue itself. The text rules are the
 * unchanged content rules (checked by the caller) plus `gbpChecks` and the fixed call to action at the end.
 */
import type { PrismaClient } from '@/generated/prisma/client';
import { ctaLine } from '@/lib/content/rules';

import { gbpChecks, gbpChecksPass } from './checks';

/** The post carries one of the two fixed call-to-action lines (the lead form's, or the plain one). */
export const hasCta = (body: string): boolean => [true, false].some((open) => body.includes(ctaLine(open)));
/** Length, no phone-like run, no URL in the text, and the fixed call to action. */
export const gbpPostOk = (body: string): boolean => gbpChecksPass(gbpChecks(body, 'post')) && hasCta(body);

/** One QUEUED row per item and location; UNIQUE (item, location) makes a second approval or run a no-op. */
export async function queuePublications(db: Pick<PrismaClient, 'gbpPublication'>, contentItemId: string, locationIds: readonly string[]): Promise<void> {
  await db.gbpPublication.createMany({ data: locationIds.map((locationId) => ({ contentItemId, locationId })), skipDuplicates: true });
}

/** The one call-to-action address of a post: the lead form's page of this web. Null while AI_WEB_URL is not https. */
export function ctaUrl(env: Record<string, string | undefined> = process.env): string | null {
  const base = (env.AI_WEB_URL ?? '').trim().replace(/\/+$/, '');
  return base.startsWith('https://') ? `${base}/daftar-mitra` : null;
}
