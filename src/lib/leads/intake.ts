import type { PrismaClient } from '@/generated/prisma/client';
import { createProspect } from '@/lib/crm/service';
import { oneLine } from '@/lib/events/contract';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import { FORM_CONSENT_SOURCE, FORM_CONSENT_VERSION } from './consent-text';
import { FORM_QUEUE_ACCOUNT } from './queue';
import type { LeadInput } from './schema';

export const LEAD_SUBMITTED = 'ai.lead_submitted';
const DAY_MS = 24 * 3_600_000;
export const REPEAT_NOTE = 'formulir dikirim lagi';

/** The data n8n gets for a new lead: ids and the place only, never a name or a phone number. */
export const submittedData = (prospectId: string, legalEntityId: string, city: string, province: string) => ({
  prospectId,
  legalEntityId,
  city: oneLine(city),
  province: oneLine(province),
});

/** The event row of a new lead. True when written, false when it already existed (the sweep may have raised it). */
export async function raiseSubmitted(
  db: Pick<PrismaClient, 'hdEvent'>,
  prospectId: string,
  legalEntityId: string,
  city: string,
  province: string,
  now: Date,
): Promise<boolean> {
  const { count } = await db.hdEvent.createMany({
    data: [
      {
        eventId: `ai-lead:${prospectId}`,
        event: LEAD_SUBMITTED,
        deliveryId: crypto.randomUUID(),
        occurredAt: now,
        data: submittedData(prospectId, legalEntityId, city, province),
        state: 'PENDING',
      },
    ],
    skipDuplicates: true,
  });
  return count === 1;
}

export type IntakeResult = { status: 'created'; eventId: string } | { status: 'repeat' };

/**
 * One lead from the public form (AI-14): a new calon mitra in the shared queue, or, when the phone
 * is already held, at most one "sent again" history row a day and nothing else. It never edits an
 * existing record, so typing someone's number changes nothing about them. createProspect owns its
 * transaction, so the event is written right after it; the sweep (sla.ts) raises any that a crash
 * between the two left missing.
 */
export async function createIntake(db: PrismaClient, legalEntityId: string, input: LeadInput, now = new Date()): Promise<IntakeResult> {
  const ctx = { db, legalEntityIds: [legalEntityId], actor: FORM_QUEUE_ACCOUNT, now };
  const result = await createProspect(ctx, {
    legalEntityId,
    fullName: input.fullName,
    city: input.city,
    province: input.province,
    capitalRange: input.capitalRange,
    locationOwnership: input.locationOwnership,
    startPlan: input.startPlan,
    source: 'FORM_WARALABA',
    picAccountId: FORM_QUEUE_ACCOUNT,
    phones: [{ number: input.phone, consent: { source: FORM_CONSENT_SOURCE, version: FORM_CONSENT_VERSION } }],
    formConsentVersion: FORM_CONSENT_VERSION,
    formConsentAt: now,
    createNote: `formulir publik${input.src ? `; kode: ${input.src}` : ''}`,
  });
  if (result.ok) {
    await raiseSubmitted(db, result.prospectId, legalEntityId, input.city, input.province, now);
    return { status: 'created', eventId: `ai-lead:${result.prospectId}` };
  }
  if ('duplicateOf' in result) {
    const prospectId = result.duplicateOf;
    await withLegalEntities(db, [legalEntityId], async (tx) => {
      const recent = await tx.prospectHistory.count({
        where: { prospectId, kind: 'DETAILS', note: REPEAT_NOTE, at: { gt: new Date(now.getTime() - DAY_MS) } },
      });
      if (recent === 0) {
        await tx.prospectHistory.create({ data: { prospectId, legalEntityId, kind: 'DETAILS', note: REPEAT_NOTE, byAccountId: null, at: now } });
      }
    });
    return { status: 'repeat' };
  }
  throw new Error(`lead intake: createProspect refused (${result.error})`);
}
