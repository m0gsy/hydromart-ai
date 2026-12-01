import type { LeadSlaLevel, PrismaClient } from '@/generated/prisma/client';
import { oneLine } from '@/lib/events/contract';
import { reportEntities } from '@/lib/crm/weekly';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';

import { raiseSubmitted } from './intake';
import { isQueue } from './queue';

/**
 * AI-14: how long a public-form lead has waited for a first call, and the reminders it earns.
 * First contact = the lead leaves stage NEW. The limits are working time: Monday to Saturday,
 * 08:00 to 17:00 WIB; a lead that arrives outside it starts counting at the next opening.
 * The owner may change the two numbers below later (no settings screen).
 * ponytail: public holidays are not modelled; a lead before one is reminded a day early.
 */
export const REMIND_MINUTES = 120;
export const ESCALATE_MINUTES = 240;
const OPEN = '08:00:00+07:00';
const CLOSE = '17:00:00+07:00';
/** A lead younger than this is still being written by its own request: the sweep leaves it alone. */
const GRACE_MS = 2 * 60_000;
/** Older leads are not chased: a lead that nobody took in a month is a different problem. */
const HORIZON_DAYS = 30;

/** The doors a lead comes in through that the SLA covers. */
export const SLA_SOURCES = ['FORM_WARALABA', 'LEAD_ADS', 'WA_NUMBER_3'] as const;

/** Whole working minutes between two instants (Monday to Saturday, 08:00 to 17:00 WIB). */
export function workingMinutesBetween(from: Date, to: Date): number {
  if (to <= from) return 0;
  let ms = 0;
  const last = wibDate(to);
  for (let day = wibDate(from), n = 0; day <= last && n < 400; day = addDays(day, 1), n++) {
    if (new Date(`${day}T00:00:00Z`).getUTCDay() === 0) continue; // Sunday
    const start = Math.max(Date.parse(`${day}T${OPEN}`), from.getTime());
    const end = Math.min(Date.parse(`${day}T${CLOSE}`), to.getTime());
    if (end > start) ms += end - start;
  }
  return Math.floor(ms / 60_000);
}

export type SweepResult = { reminded: number; escalated: number; missingEvents: number };

/**
 * Works inside each legal entity that has calon mitra (the entities come from crm_report_entities,
 * the same door the weekly report uses). For each open form lead: raises the `ai.lead_submitted`
 * event if a crash left it out, and marks REMIND / ESCALATE once with its `ai.lead_overdue` event,
 * both in one transaction. Idempotent: a repeat call adds nothing.
 */
export async function sweepLeads(db: PrismaClient, now: Date): Promise<SweepResult> {
  const out: SweepResult = { reminded: 0, escalated: 0, missingEvents: 0 };
  const since = new Date(now.getTime() - HORIZON_DAYS * 86_400_000);
  for (const entity of await reportEntities(db)) {
    await withLegalEntities(db, [entity], async (tx) => {
      const leads = await tx.prospect.findMany({
        where: {
          stage: 'NEW',
          // The form, Meta Lead Ads and a chat on number 3 are three doors into the same queue and the same SLA.
          source: { in: [...SLA_SOURCES] },
          legacyApplicationId: null,
          formConsentAt: { not: null },
          createdAt: { gte: since, lte: new Date(now.getTime() - GRACE_MS) },
        },
        select: { id: true, createdAt: true, picAccountId: true, city: true, province: true, slaMarks: { select: { level: true } } },
        // Oldest first: past 500 open leads the ones nearest their reminder are the ones swept.
        orderBy: { createdAt: 'asc' },
        take: 500,
      });
      if (leads.length === 0) return;
      const have = new Set((await tx.hdEvent.findMany({ where: { eventId: { in: leads.map((l) => `ai-lead:${l.id}`) } }, select: { eventId: true } })).map((e) => e.eventId));
      for (const lead of leads) {
        if (!have.has(`ai-lead:${lead.id}`) && (await raiseSubmitted(tx, lead.id, entity, lead.city, lead.province ?? '', now))) out.missingEvents += 1;
        const waited = workingMinutesBetween(lead.createdAt, now);
        const marked = new Set(lead.slaMarks.map((m) => m.level));
        for (const [level, limit] of [['REMIND', REMIND_MINUTES], ['ESCALATE', ESCALATE_MINUTES]] as [LeadSlaLevel, number][]) {
          if (waited < limit || marked.has(level)) continue;
          const { count } = await tx.leadSlaMark.createMany({ data: [{ prospectId: lead.id, legalEntityId: entity, level }], skipDuplicates: true });
          if (count === 0) continue;
          await tx.hdEvent.createMany({
            data: [
              {
                eventId: `ai-lead-overdue:${lead.id}:${level}`,
                event: 'ai.lead_overdue',
                deliveryId: crypto.randomUUID(),
                occurredAt: now,
                data: {
                  prospectId: lead.id,
                  legalEntityId: entity,
                  level,
                  city: oneLine(lead.city),
                  province: oneLine(lead.province ?? ''),
                  ...(isQueue(lead.picAccountId) ? {} : { picAccountId: lead.picAccountId }),
                },
                state: 'PENDING',
              },
            ],
            skipDuplicates: true,
          });
          if (level === 'REMIND') out.reminded += 1;
          else out.escalated += 1;
        }
      }
    });
  }
  return out;
}
