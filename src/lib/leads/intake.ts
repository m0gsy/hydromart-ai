import type { PrismaClient, ProspectSource } from '@/generated/prisma/client';
import { kabKotaOf, matchLocation } from '@/lib/area/match-location';
import { createProspect } from '@/lib/crm/service';
import { recordAttribution, type Attribution } from '@/lib/attribution/record';
import { attributionOn } from '@/lib/attribution/rules';
import { oneLine } from '@/lib/events/contract';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import { FORM_CONSENT_SOURCE, FORM_CONSENT_VERSION } from './consent-text';
import { FORM_QUEUE_ACCOUNT } from './queue';
import type { RepeatNote } from './repeat-notes';
import type { LeadInput } from './schema';

export const LEAD_SUBMITTED = 'ai.lead_submitted';
const DAY_MS = 24 * 3_600_000;
export const REPEAT_NOTE: RepeatNote = 'formulir dikirim lagi';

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
        // A lead that never gave a province (a chat) reads as its city: the event contract wants a place in both.
        data: submittedData(prospectId, legalEntityId, city, province.trim() || city),
        state: 'PENDING',
      },
    ],
    skipDuplicates: true,
  });
  return count === 1;
}

/** AK-5b: the form's place text to city, province and kecamatan. The kecamatan rows come from the current market dataset (none yet = no kecamatan, the kab/kota still matches). */
async function place(db: PrismaClient, text: string) {
  const kk = kabKotaOf(text);
  const rows = kk
    ? await db.marketRow.findMany({
        where: { dataset: { current: { isNot: null } }, level: 'KECAMATAN', category: 'all', code: { startsWith: kk.code } },
        select: { code: true, name: true },
      })
    : [];
  return matchLocation(text, rows);
}

export type IntakeResult = { status: 'created'; eventId: string; prospectId: string } | { status: 'repeat'; prospectId: string };

/** How a lead arrived: the source, the consent the person gave (null = none for this phone), and the two history words. */
export type IntakeVia = {
  source: ProspectSource;
  consent: { source: string; version: string } | null;
  formConsentVersion: string;
  /** When the person agreed; defaults to now (the form agrees as it sends). */
  formConsentAt?: Date;
  createNote: string;
  /** One of REPEAT_NOTES: crm_purge_expired counts exactly those as contact from the person. */
  repeatNote: RepeatNote;
  /** AI-17: where the person came from, recorded first-touch in the creation transaction; ignored while ATTRIBUTION_ENABLED is blank. */
  attribution?: Attribution;
};
export const formVia = (src: string | null, attribution?: Attribution): IntakeVia => ({
  source: 'FORM_WARALABA',
  consent: { source: FORM_CONSENT_SOURCE, version: FORM_CONSENT_VERSION },
  formConsentVersion: FORM_CONSENT_VERSION,
  createNote: `formulir publik${src ? `; kode: ${src}` : ''}`,
  repeatNote: REPEAT_NOTE,
  ...(attribution ? { attribution } : {}),
});

/**
 * One lead from the public form (AI-14): a new calon mitra in the shared queue, or, when the phone
 * is already held, at most one "sent again" history row a day and nothing else. It never edits an
 * existing record, so typing someone's number changes nothing about them. createProspect owns its
 * transaction, so the event is written right after it; the sweep (sla.ts) raises any that a crash
 * between the two left missing.
 */
export async function createIntake(db: PrismaClient, legalEntityId: string, input: LeadInput, now = new Date(), via: IntakeVia = formVia(input.src)): Promise<IntakeResult> {
  const ctx = { db, legalEntityIds: [legalEntityId], actor: FORM_QUEUE_ACCOUNT, now };
  const where = input.locationText ? await place(db, input.locationText) : null;
  const city = where?.city ?? input.city;
  const province = where ? (where.province ?? '') : input.province;
  const result = await createProspect(ctx, {
    legalEntityId,
    fullName: input.fullName,
    city,
    province,
    ...(where ? { locationText: input.locationText!, ...(where.districtCode ? { districtCode: where.districtCode, districtName: where.districtName! } : {}) } : {}),
    capitalRange: input.capitalRange,
    locationOwnership: input.locationOwnership,
    startPlan: input.startPlan,
    source: via.source,
    picAccountId: FORM_QUEUE_ACCOUNT,
    phones: [{ number: input.phone, ...(via.consent ? { consent: via.consent } : {}) }],
    formConsentVersion: via.formConsentVersion,
    formConsentAt: via.formConsentAt ?? now,
    createNote: via.createNote,
    ...(via.attribution && attributionOn() ? { inTx: (tx, id) => recordAttribution(tx, legalEntityId.toLowerCase(), id, via.attribution!) } : {}),
  });
  if (result.ok) {
    await raiseSubmitted(db, result.prospectId, legalEntityId, city, province, now);
    return { status: 'created', eventId: `ai-lead:${result.prospectId}`, prospectId: result.prospectId };
  }
  if ('duplicateOf' in result) {
    const prospectId = result.duplicateOf;
    await withLegalEntities(db, [legalEntityId], async (tx) => {
      const recent = await tx.prospectHistory.count({
        where: { prospectId, kind: 'DETAILS', note: via.repeatNote, at: { gt: new Date(now.getTime() - DAY_MS) } },
      });
      if (recent === 0) {
        await tx.prospectHistory.create({ data: { prospectId, legalEntityId, kind: 'DETAILS', note: via.repeatNote, byAccountId: null, at: now } });
      }
    });
    return { status: 'repeat', prospectId };
  }
  throw new Error(`lead intake: createProspect refused (${result.error})`);
}
